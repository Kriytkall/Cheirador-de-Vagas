import 'dotenv/config';
import { readFileSync, mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { conectarPlaywrightMCP, desconectarMCP } from './mcp-client.js';
import { garantirChrome } from './chrome.js';
import { escolherAba } from './gupy-fill.js';
import { inicializarBanco, acharFilaPorUrl, salvarPerguntas, fecharBanco } from './database.js';
import { gerarJSON, provedorAtual, validarChave } from './llm.js';
import type { Perfil } from './types.js';

/**
 * RESPONDER PERGUNTAS DA VAGA (Fase 3 — opção A)
 *
 * Lê o formulário de candidatura que está ABERTO no Chrome de debug (sem navegar),
 * detecta as perguntas específicas daquela vaga e rascunha respostas usando SÓ o
 * perfil real (anti-fabricação). Salva na fila para o painel mostrar.
 *
 * Fluxo: no painel clique "Ver vaga" → preencha até aparecerem as perguntas →
 *        rode `npm run responder` → volte ao painel e copie as respostas.
 *
 * Rodar: npm run responder
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface PerguntaResposta {
  pergunta: string;
  tipo?: string;
  resposta: string;
}

function carregarPerfil(): Perfil {
  return JSON.parse(readFileSync(path.resolve(__dirname, '..', 'config', 'perfil.json'), 'utf-8'));
}

function resumoPerfil(perfil: Perfil): string {
  return JSON.stringify({
    nome: perfil.nome,
    titulo: perfil.titulo_profissional,
    resumo: perfil.resumo_profissional,
    stack: perfil.stack_principal,
    bancos: perfil.bancos_de_dados,
    metodologias: perfil.metodologias,
    experiencias: perfil.experiencias,
    formacao: perfil.informacoes_extras?.formacao,
    fundamentos: perfil.informacoes_extras?.fundamentos,
    inteligencia_artificial: perfil.informacoes_extras?.inteligencia_artificial,
    ferramentas: perfil.informacoes_extras?.ferramentas,
    projetos: perfil.informacoes_extras?.projetos,
    pretensao_salarial: perfil.pretensao_salarial,
    disponibilidade: perfil.disponibilidade,
    cidade: perfil.cidade,
    regra_localizacao: perfil.regra_localizacao,
    idiomas: perfil.informacoes_extras?.idiomas,
  }, null, 2);
}

async function extrairPerguntas(perfil: Perfil, snapshot: string): Promise<PerguntaResposta[]> {
  const prompt = `Você é o candidato abaixo preenchendo um formulário de candidatura. Abaixo está o SNAPSHOT de acessibilidade da página de candidatura que está aberta agora.

PERFIL DO CANDIDATO (use SOMENTE estas informações — NUNCA invente skills, experiências, números, empresas ou tecnologias que não estejam aqui):
${resumoPerfil(perfil)}

SNAPSHOT DA PÁGINA (formulário de candidatura):
${snapshot.slice(0, 9000)}

Identifique as PERGUNTAS ESPECÍFICAS DA VAGA que exigem uma resposta escrita ou uma escolha pensada — por exemplo: "Por que quer trabalhar conosco?", "Você tem experiência com X?", "Descreva um projeto que...", "Possui conhecimento em Y?", perguntas de pré-triagem/knockout, pretensão salarial, disponibilidade.

IGNORE e NÃO inclua: nome, e-mail, telefone, CPF, endereço, data de nascimento, gênero/etnia, upload de currículo, links (LinkedIn/GitHub), aceite de termos/LGPD/consentimento, e o campo padrão "Apresente-se / Fale sobre você" (esse já é tratado em outro lugar).

Para cada pergunta encontrada, escreva uma resposta em 1ª pessoa, curta, direta e honesta, baseada APENAS no perfil. Se o perfil não cobre o que foi perguntado, responda com sinceridade (ex.: "Ainda não trabalhei com essa tecnologia, mas tenho base em [algo real do perfil] e aprendo rápido") — NUNCA afirme ter experiência, certificação ou tempo de uso que não esteja no perfil. Para perguntas de sim/não, responda conforme a verdade do perfil.

Responda APENAS um JSON neste formato (sem texto extra):
{ "perguntas": [ { "pergunta": "texto exato da pergunta", "tipo": "texto" | "opcao", "resposta": "resposta sugerida" } ] }
Se não houver nenhuma pergunta específica na página, retorne { "perguntas": [] }.`;

  const texto = await gerarJSON(prompt);
  const dados = JSON.parse(texto || '{}');
  const lista = Array.isArray(dados.perguntas) ? dados.perguntas : [];
  return lista
    .filter((q: PerguntaResposta) => q && q.pergunta && q.resposta)
    .map((q: PerguntaResposta) => ({
      pergunta: String(q.pergunta).slice(0, 500),
      tipo: q.tipo === 'opcao' ? 'opcao' : 'texto',
      resposta: String(q.resposta).slice(0, 1500),
    }));
}

async function main(): Promise<void> {
  const cdp = process.env.CDP_ENDPOINT || 'http://localhost:9222';
  const erroChave = validarChave();
  if (erroChave) {
    console.error(erroChave);
    process.exit(1);
  }

  const perfil = carregarPerfil();
  mkdirSync(path.resolve(__dirname, '..', 'data'), { recursive: true });
  inicializarBanco();

  console.log('\n=== RESPONDER PERGUNTAS DA VAGA (Fase 3) ===');
  console.log(`LLM: ${provedorAtual()} | Candidato: ${perfil.nome}`);
  console.log('Lendo o formulário que está ABERTO no Chrome (não vou navegar)...\n');

  let client;
  try {
    await garantirChrome(cdp);
    client = await conectarPlaywrightMCP(cdp);
  } catch (e) {
    console.error(`\n[FALHA] ${e instanceof Error ? e.message : String(e)}`);
    console.error('Abra o Chrome com --remote-debugging-port=9222 e deixe a página da vaga aberta.');
    fecharBanco();
    process.exit(1);
  }

  try {
    // Com várias abas abertas, foca explicitamente a aba das perguntas antes de ler.
    const aba = await escolherAba(client);
    if (aba) {
      await client.callTool({ name: 'browser_tabs', arguments: { action: 'select', index: aba.index } });
      await new Promise((r) => setTimeout(r, 800));
    }
    const urlAtual = aba?.url || '';
    console.log(`Página lida: ${urlAtual || '(URL não identificada)'}\n`);

    const snap = await client.callTool({ name: 'browser_snapshot', arguments: {} });
    const content = (snap.content as Array<{ type: string; text?: string }> | undefined) ?? [];
    const snapshot = content.map((c) => c.text ?? '').join('\n');

    if (snapshot.length < 400 || /ECONNREFUSED|initializeServer/i.test(snapshot)) {
      console.error('[FALHA] Não consegui ler a página (o Chrome de debug desconectou?). Reabra e tente de novo.');
      return;
    }

    const perguntas = await extrairPerguntas(perfil, snapshot);

    if (perguntas.length === 0) {
      console.log('Nenhuma pergunta específica detectada nesta página.');
      console.log('Dica: abra a etapa do formulário onde aparecem as perguntas da vaga e rode de novo.');
      return;
    }

    console.log(`${perguntas.length} pergunta(s) detectada(s):\n`);
    for (const q of perguntas) {
      console.log(`▸ ${q.pergunta}`);
      console.log(`  → ${q.resposta}\n`);
    }

    const vaga = urlAtual ? acharFilaPorUrl(urlAtual) : null;
    if (vaga) {
      salvarPerguntas(vaga.url, perguntas);
      console.log(`✓ Vinculado à vaga "${vaga.titulo_vaga}" — ${vaga.empresa}.`);
      console.log('Abra o painel para revisar e copiar: npm run painel → http://localhost:3000');
    } else {
      console.log('[aviso] Não encontrei esta vaga na fila — as respostas acima ficaram só no console.');
      console.log('(Para vê-las no painel, abra a vaga a partir do botão "Ver vaga" do painel, que usa o mesmo link da fila.)');
    }
  } catch (e) {
    console.error(`[erro] ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    await desconectarMCP();
    fecharBanco();
  }
}

main();
