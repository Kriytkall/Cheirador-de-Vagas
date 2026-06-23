import 'dotenv/config';
import { readFileSync, mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { conectarPlaywrightMCP, desconectarMCP, verificarChromeConectado } from './mcp-client.js';
import { garantirChrome } from './chrome.js';
import { inicializarBanco, salvarVagaFila, listarFila, atualizarScoreFila, contarFila, fecharBanco } from './database.js';
import { gerarJSON, provedorAtual, validarChave } from './llm.js';
import { pontuarVaga } from './scoring.js';
import type { Perfil, SitesConfig } from './types.js';

/**
 * DESCOBERTA DE VAGAS — Cheirador de Vagas
 *
 * Para CADA plataforma ativa em sites.json: navega nas URLs de busca (sessão logada
 * do usuário), usa o LLM só para EXTRAIR as vagas, e pontua com scoring determinístico.
 * Persiste na fila do banco (cada vaga marcada com sua plataforma). NÃO aplica em nada.
 *
 * Rodar: npm run descobrir
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface VagaExtraida {
  titulo: string;
  empresa: string;
  localizacao: string;
  modelo_trabalho: string;
  senioridade: string;
  link: string;
}

function carregar<T>(arquivo: string): T {
  return JSON.parse(readFileSync(path.resolve(__dirname, '..', 'config', arquivo), 'utf-8'));
}

function termoDaURL(url: string): string {
  const m = url.match(/(?:keywords|term|q)=([^&]+)/i);
  return m ? decodeURIComponent(m[1]).replace(/\+/g, ' ') : url.slice(0, 60);
}

async function extrairVagas(snapshot: string, plataforma: string): Promise<VagaExtraida[]> {
  const prompt = `Você recebe um snapshot de acessibilidade de uma página de busca de vagas (plataforma: ${plataforma}).
Extraia TODAS as vagas listadas na página. Para cada vaga retorne um objeto com:
- titulo (string)
- empresa (string)
- localizacao (cidade/estado, senão "")
- modelo_trabalho ("remoto", "hibrido", "presencial" ou "")
- senioridade ("estagio", "junior", "pleno", "senior" se inferível do título, senão "")
- link (URL da vaga se aparecer, senão "")
Responda um objeto JSON no formato {"vagas": [...]}. Se não houver vagas, responda {"vagas": []}.

SNAPSHOT:
${snapshot.slice(0, 12000)}`;
  const texto = await gerarJSON(prompt);
  try {
    const dados = JSON.parse(texto || '{}');
    const arr = Array.isArray(dados) ? dados : dados.vagas;
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const cdp = process.env.CDP_ENDPOINT || 'http://localhost:9222';
  const scoreMin = parseInt(process.env.SCORE_MINIMO || '6', 10);
  const erroChave = validarChave();
  if (erroChave) {
    console.error(erroChave);
    process.exit(1);
  }

  const perfil = carregar<Perfil>('perfil.json');
  const sites = carregar<SitesConfig>('sites.json');
  const sitesAtivos = sites.sites.filter((s) => s.ativo);
  if (sitesAtivos.length === 0) {
    console.error('Nenhuma plataforma ativa em sites.json (marque "ativo": true).');
    process.exit(1);
  }

  console.log('\n=== DESCOBERTA DE VAGAS ===');
  console.log(`LLM: ${provedorAtual()} | Candidato: ${perfil.nome}`);
  console.log(`Plataformas ativas: ${sitesAtivos.map((s) => s.nome).join(', ')}`);
  console.log(`Score minimo: ${scoreMin}\n`);

  let client;
  try {
    await garantirChrome(cdp);
    client = await conectarPlaywrightMCP(cdp);
    await verificarChromeConectado(client);
  } catch (e) {
    console.error(`\n[FALHA] ${e instanceof Error ? e.message : String(e)}`);
    console.error('Abra o Chrome com --remote-debugging-port=9222 e logue nas plataformas, depois rode de novo.');
    process.exit(1);
  }

  const todas: Array<VagaExtraida & { score: number; plataforma: string }> = [];
  const vistos = new Set<string>();

  try {
    for (const site of sitesAtivos) {
      console.log(`\n## ${site.nome}`);
      for (const url of site.urls_busca) {
        console.log(`→ ${termoDaURL(url)}`);
        try {
          await client.callTool({ name: 'browser_navigate', arguments: { url } });
          await new Promise((r) => setTimeout(r, 2500));
          const snap = await client.callTool({ name: 'browser_snapshot', arguments: {} });
          const content = (snap.content as Array<{ type: string; text?: string }> | undefined) ?? [];
          const texto = content.map((c) => c.text ?? '').join('\n');
          if (/ECONNREFUSED/i.test(texto)) {
            throw new Error('Chrome de debug caiu (porta 9222).');
          }
          const vagas = await extrairVagas(texto, site.nome);
          console.log(`   ${vagas.length} vaga(s) lida(s).`);
          for (const v of vagas) {
            const chave = `${site.nome}|${(v.titulo || '').toLowerCase()}|${(v.empresa || '').toLowerCase()}`;
            if (!v.titulo || vistos.has(chave)) continue;
            vistos.add(chave);
            todas.push({ ...v, score: pontuarVaga(perfil, v), plataforma: site.nome });
          }
        } catch (e) {
          console.log(`   [erro nesta busca] ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
  } finally {
    await desconectarMCP();
  }

  todas.sort((a, b) => b.score - a.score);
  console.log(`\n\n===== RANKING — ${todas.length} vagas únicas =====`);
  console.log('     SCORE | PLATAFORMA | TÍTULO — EMPRESA — LOCAL/MODELO');
  console.log('-'.repeat(80));
  for (const v of todas) {
    const flag = v.score >= scoreMin ? '✅' : '  ';
    const local = [v.localizacao, v.modelo_trabalho].filter(Boolean).join(' / ') || '—';
    console.log(`${flag}  ${String(v.score).padStart(2)}   | ${v.plataforma.padEnd(9)} | ${v.titulo} — ${v.empresa} — ${local}`);
  }
  console.log('-'.repeat(80));
  const passa = todas.filter((v) => v.score >= scoreMin).length;
  console.log(`\n${passa} vaga(s) passaram do score minimo (${scoreMin}).`);

  // Persistir na fila (banco SQLite), cada vaga com sua plataforma
  mkdirSync(path.resolve(__dirname, '..', 'data'), { recursive: true });
  inicializarBanco();
  let salvas = 0;
  for (const v of todas) {
    const url = v.link && v.link.startsWith('http')
      ? v.link
      : `vaga://${`${v.plataforma}-${v.titulo}-${v.empresa}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 90)}`;
    if (salvarVagaFila({
      url,
      titulo_vaga: v.titulo,
      empresa: v.empresa,
      plataforma: v.plataforma,
      localizacao: v.localizacao,
      modelo_trabalho: v.modelo_trabalho,
      senioridade: v.senioridade,
      score: v.score,
      link: v.link || '',
    })) salvas++;
  }
  // Re-pontua TODA a fila pendente com a regra atual (corrige scores de vagas antigas
  // que não reapareceram nesta busca).
  for (const f of listarFila('pendente', 5000)) {
    const novo = pontuarVaga(perfil, {
      titulo: f.titulo_vaga,
      senioridade: f.senioridade,
      localizacao: f.localizacao,
      modelo_trabalho: f.modelo_trabalho,
    });
    if (novo !== f.score) atualizarScoreFila(f.url, novo);
  }

  const totalPendente = contarFila('pendente');
  fecharBanco();

  console.log(`${salvas} vaga(s) novas adicionadas à fila (total pendente: ${totalPendente}).`);
  console.log('\nAbra o painel de revisão:  npm run painel  →  http://localhost:3000');
  console.log('(Nenhuma candidatura foi feita — isto é só descoberta + scoring.)');
}

main();
