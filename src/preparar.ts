import 'dotenv/config';
import { readFileSync, mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { conectarPlaywrightMCP, desconectarMCP, verificarChromeConectado } from './mcp-client.js';
import { garantirChrome } from './chrome.js';
import { inicializarBanco, listarFila, salvarPreparacao, fecharBanco } from './database.js';
import { gerarJSON, provedorAtual, validarChave } from './llm.js';
import type { Perfil } from './types.js';

/**
 * PREPARAR CANDIDATURA (Fase 2 — parte estratégica)
 *
 * Para as melhores vagas pendentes: abre a vaga, lê a descrição, e gera:
 *  (1) o texto "Fale sobre você" — via LLM (onde ele brilha);
 *  (2) os 3 chips de habilidade do Gupy — por correspondência DETERMINÍSTICA com a vaga.
 * Salva no banco para o painel. NÃO envia candidatura.
 *
 * Rodar: npm run preparar
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface Preparacao {
  resumo_vaga: string;
  apresentacao: string;
}

function carregarPerfil(): Perfil {
  return JSON.parse(readFileSync(path.resolve(__dirname, '..', 'config', 'perfil.json'), 'utf-8'));
}

function chipsDisponiveis(perfil: Perfil): string[] {
  if (perfil.habilidades_gupy && perfil.habilidades_gupy.length) return perfil.habilidades_gupy;
  return [...(perfil.stack_principal || []), ...(perfil.bancos_de_dados || []), 'Git'];
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Escolhe os 3 chips mais relevantes para a vaga por correspondência de texto.
 * Chips que aparecem na descrição vencem; completa com técnicos fortes se faltar.
 */
function escolherSkillsDaVaga(chips: string[], jobText: string): string[] {
  const txt = norm(jobText);
  const pontuados = chips.map((chip) => {
    const key = norm(chip);
    let count = 0;
    if (key.length <= 2) {
      // chips curtos (ex: "c") — exige cercado por não-letra para evitar falso positivo (c#, css)
      count = (txt.match(new RegExp(`(^|[^a-z0-9+#])${escapar(key)}([^a-z0-9+#]|$)`, 'g')) || []).length;
    } else {
      count = (txt.match(new RegExp(escapar(key), 'g')) || []).length;
    }
    return { chip, count };
  });
  pontuados.sort((a, b) => b.count - a.count);
  const result = pontuados.filter((s) => s.count > 0).map((s) => s.chip);

  // completa com chips técnicos fortes (e transferíveis) se sobrar menos de 3
  const fallback = ['Programação Orientada a Objetos', 'Git', 'JavaScript', 'Node.js', 'PHP', 'Java', 'PostgreSQL'];
  for (const f of fallback) {
    if (result.length >= 3) break;
    if (chips.includes(f) && !result.includes(f)) result.push(f);
  }
  for (const c of chips) {
    if (result.length >= 3) break;
    if (!result.includes(c)) result.push(c);
  }
  return result.slice(0, 3);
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
    projetos: perfil.informacoes_extras?.projetos,
    fundamentos: perfil.informacoes_extras?.fundamentos,
    inteligencia_artificial: perfil.informacoes_extras?.inteligencia_artificial,
    ferramentas: perfil.informacoes_extras?.ferramentas,
  }, null, 2);
}

async function gerarPreparacao(perfil: Perfil, snapshot: string): Promise<Preparacao> {
  const prompt = `Você é o candidato abaixo preenchendo uma candidatura no portal Gupy.

PERFIL DO CANDIDATO (use SOMENTE estas informações — NUNCA invente skills, experiências ou tecnologias):
${resumoPerfil(perfil)}

PÁGINA DA VAGA (snapshot de acessibilidade — contém os requisitos/tecnologias):
${snapshot.slice(0, 8500)}

Gere um objeto JSON com EXATAMENTE estes campos:
- "resumo_vaga": 1-2 frases resumindo a vaga (cargo + principais tecnologias/requisitos).
- "apresentacao": texto em 1ª pessoa para o campo "Fale sobre você e como pode ajudar no desafio da vaga". Escreva como uma PESSOA REAL conversando — fluido e natural, NÃO uma lista de tecnologias jogadas. Entre 800 e 1200 caracteres, em 2 a 3 parágrafos curtos. Escolha 1 ou 2 projetos MAIS relevantes para ESTA vaga e conte o que você construiu, o problema que resolveu e como isso se liga ao que a empresa precisa — não cite todas as suas tecnologias de uma vez, foque no que importa para a vaga. NÃO comece com "Sou [nome], desenvolvedor...". Evite clichês ("apaixonado por tecnologia", "busco desafios", "estou ansioso") e frases genéricas de RH. Tom profissional, humano e específico. NÃO invente nada fora do perfil.

Responda APENAS o JSON, sem texto extra.`;

  const texto = await gerarJSON(prompt);
  const dados = JSON.parse(texto || '{}');
  return {
    resumo_vaga: dados.resumo_vaga || '',
    apresentacao: (dados.apresentacao || '').slice(0, 1450),
  };
}

async function main(): Promise<void> {
  const cdp = process.env.CDP_ENDPOINT || 'http://localhost:9222';
  const scoreMin = parseInt(process.env.SCORE_MINIMO || '6', 10);
  const maxPreparar = parseInt(process.env.PREPARAR_MAX || '3', 10);
  const erroChave = validarChave();
  if (erroChave) {
    console.error(erroChave);
    process.exit(1);
  }

  const perfil = carregarPerfil();
  const chips = chipsDisponiveis(perfil);
  mkdirSync(path.resolve(__dirname, '..', 'data'), { recursive: true });
  inicializarBanco();

  // O "preparar" gera o texto/chips do formulário do Gupy — só faz sentido para vagas do Gupy.
  const candidatas = listarFila('pendente', 300)
    .filter((v) => /gupy/i.test(v.plataforma) && v.score >= scoreMin && (v.link || '').startsWith('http'))
    .slice(0, maxPreparar);

  console.log('\n=== PREPARAR CANDIDATURAS (Fase 2) ===');
  console.log(`LLM: ${provedorAtual()} | Candidato: ${perfil.nome}`);
  console.log(`Vagas a preparar (score >= ${scoreMin}, com link): ${candidatas.length}\n`);

  if (candidatas.length === 0) {
    console.log('Nenhuma vaga pendente elegível. Rode "npm run descobrir" primeiro.');
    fecharBanco();
    return;
  }

  let client;
  try {
    await garantirChrome(cdp);
    client = await conectarPlaywrightMCP(cdp);
    await verificarChromeConectado(client);
  } catch (e) {
    console.error(`\n[FALHA] ${e instanceof Error ? e.message : String(e)}`);
    console.error('Abra o Chrome com --remote-debugging-port=9222 e logue no Gupy, depois rode de novo.');
    fecharBanco();
    process.exit(1);
  }

  let preparadas = 0;
  try {
    for (const v of candidatas) {
      console.log(`→ Preparando: ${v.titulo_vaga} — ${v.empresa} (score ${v.score})`);
      try {
        await client.callTool({ name: 'browser_navigate', arguments: { url: v.link } });
        await new Promise((r) => setTimeout(r, 2500));
        const snap = await client.callTool({ name: 'browser_snapshot', arguments: {} });
        const content = (snap.content as Array<{ type: string; text?: string }> | undefined) ?? [];
        const texto = content.map((c) => c.text ?? '').join('\n');

        if (texto.length < 400 || /ECONNREFUSED/i.test(texto)) {
          console.log('   [pulei] a página da vaga não carregou (Chrome desconectou?).');
          continue;
        }

        const skills = escolherSkillsDaVaga(chips, texto);
        const prep = await gerarPreparacao(perfil, texto);
        salvarPreparacao(v.url, prep.apresentacao, skills, prep.resumo_vaga);
        preparadas++;
        console.log(`   ✓ Skills (match com a vaga): ${skills.join(', ')}`);
        console.log(`   ✓ Apresentação: ${prep.apresentacao.length} chars gerados.`);
      } catch (e) {
        console.log(`   [erro] ${e instanceof Error ? e.message : String(e)}`);
      }
      // Espaça as chamadas para respeitar o limite de tokens/minuto do tier grátis do Groq
      await new Promise((r) => setTimeout(r, 9000));
    }
  } finally {
    await desconectarMCP();
    fecharBanco();
  }

  console.log(`\n${preparadas} candidatura(s) preparada(s). Abra o painel: npm run painel → http://localhost:3000`);
  console.log('(Nada foi enviado — apenas texto e skills gerados para você revisar e colar.)');
}

main();
