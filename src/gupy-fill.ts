import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { conectarPlaywrightMCP, desconectarMCP } from './mcp-client.js';
import { garantirChrome } from './chrome.js';

/**
 * Controle do navegador para as perguntas da vaga (Fase 3):
 *  - escolher a aba certa (formulário de candidatura aberto);
 *  - preencher as respostas nas caixas VAZIAS, sem nunca sobrescrever o que o
 *    usuário já escreveu e SEM enviar (para antes de "Finalizar").
 */

export interface Aba {
  index: number;
  current: boolean;
  url: string;
}

export function hostDe(u: string): string {
  try { return new URL(u).host.toLowerCase(); } catch { return ''; }
}

/**
 * Lista as abas e escolhe a que tem as perguntas: prioriza uma aplicação do Gupy
 * em andamento (/candidates/applications/), depois qualquer página de vaga, e por
 * fim a aba atual. Com várias abas abertas o Playwright não foca a certa sozinho.
 */
export async function escolherAba(client: Client): Promise<Aba | null> {
  const r = await client.callTool({ name: 'browser_tabs', arguments: { action: 'list' } });
  const content = (r.content as Array<{ text?: string }> | undefined) ?? [];
  const txt = content.map((c) => c.text ?? '').join('\n');
  const abas: Aba[] = [...txt.matchAll(/^- (\d+):\s*(\(current\)\s*)?\[[^\]]*\]\((https?:\/\/[^)]+)\)/gim)]
    .map((m) => ({ index: parseInt(m[1], 10), current: !!m[2], url: m[3] }));
  if (abas.length === 0) return null;
  return (
    abas.find((a) => /\/candidates\/applications\//i.test(a.url)) ||
    abas.find((a) => /gupy\.io\/job\//i.test(a.url)) ||
    abas.find((a) => a.current) ||
    abas[0]
  );
}

interface Caixa {
  ref: string;
  preenchida: boolean;
  questao: string; // enunciado da pergunta que precede a caixa no snapshot
  usada?: boolean;
}

const normalizar = (s: string) =>
  (s || '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Extrai as caixas de resposta do snapshot, cada uma ancorada ao enunciado da
 * pergunta que a precede (heading/texto "N. ..."). Marca como preenchida a caixa
 * que já tem conteúdo (`[ref=eN]: "..."`). Ancorar à pergunta evita casar resposta
 * na caixa errada quando a contagem de caixas e perguntas diverge.
 */
function parsearCaixas(snapshot: string): Caixa[] {
  const out: Caixa[] = [];
  let questaoAtual = '';
  for (const l of snapshot.split('\n')) {
    const h = l.match(/heading\s+"([^"]+)"/i) || l.match(/-\s*text:\s*(\d+\s*[.)].+)$/i);
    if (h) questaoAtual = h[1].trim();
    if (/textbox\b/.test(l) && /\[ref=e\d+\]/.test(l)) {
      const ref = (l.match(/\[ref=(e\d+)\]/) || [])[1];
      if (!ref) continue;
      const preenchida = /\[ref=e\d+\][^:]*:\s*"\s*\S/.test(l);
      out.push({ ref, preenchida, questao: questaoAtual });
    }
  }
  return out;
}

/** Acha a caixa cujo enunciado casa com o texto da pergunta salva (por normalização). */
function casarCaixa(caixas: Caixa[], pergunta: string): Caixa | undefined {
  const nq = normalizar(pergunta);
  if (!nq) return undefined;
  const chave = nq.slice(0, 50);
  return caixas.find((c) => {
    if (c.usada) return false;
    const nc = normalizar(c.questao);
    return !!nc && (nc.includes(chave) || nq.includes(nc.slice(0, 50)));
  });
}

export interface ResultadoPreenchimento {
  ok: boolean;
  preenchidas: number;
  puladas: number;
  total: number;
  msg: string;
}

/**
 * Preenche as respostas nas caixas vazias da página de perguntas que está aberta.
 * `hostEsperado` é o subdomínio da vaga do card clicado — se a vaga aberta no
 * Chrome for outra, aborta (evita digitar resposta de uma vaga em outra). Nunca envia.
 */
export async function preencherRespostas(
  perguntas: Array<{ pergunta: string; resposta: string }>,
  hostEsperado: string,
  cdp: string = process.env.CDP_ENDPOINT || 'http://localhost:9222',
): Promise<ResultadoPreenchimento> {
  const total = perguntas.length;
  const base = { ok: false, preenchidas: 0, puladas: 0, total };
  if (!total) return { ...base, msg: 'Nenhuma pergunta salva para esta vaga. Rode "responder" primeiro.' };

  let client: Client;
  try {
    await garantirChrome(cdp);
    client = await conectarPlaywrightMCP(cdp);
  } catch {
    return { ...base, msg: 'Chrome de debug não conectou. Abra a vaga no Chrome (porta 9222) e tente de novo.' };
  }

  try {
    const aba = await escolherAba(client);
    if (!aba || !/\/candidates\/applications\//i.test(aba.url)) {
      return { ...base, msg: 'Abra a etapa de PERGUNTAS da vaga no Chrome (página de candidatura) antes de preencher.' };
    }
    if (hostEsperado && hostDe(aba.url) !== hostEsperado) {
      return { ...base, msg: `A vaga aberta no Chrome (${hostDe(aba.url)}) não é a desta candidatura (${hostEsperado}). Abra a vaga certa.` };
    }

    await client.callTool({ name: 'browser_tabs', arguments: { action: 'select', index: aba.index } });
    await new Promise((r) => setTimeout(r, 800));
    const snap = await client.callTool({ name: 'browser_snapshot', arguments: {} });
    const content = (snap.content as Array<{ text?: string }> | undefined) ?? [];
    const caixas = parsearCaixas(content.map((c) => c.text ?? '').join('\n'));

    if (caixas.length === 0) {
      return { ...base, msg: 'Não encontrei caixas de resposta nesta página. Abra a etapa das perguntas e tente de novo.' };
    }

    let preenchidas = 0;
    let puladas = 0;
    let semCaixa = 0;
    for (let i = 0; i < perguntas.length; i++) {
      const caixa = casarCaixa(caixas, perguntas[i].pergunta);
      if (!caixa) { semCaixa++; continue; }
      caixa.usada = true;
      if (caixa.preenchida) { puladas++; continue; }
      await client.callTool({
        name: 'browser_type',
        arguments: {
          element: `Caixa de resposta: ${perguntas[i].pergunta.slice(0, 60)}`,
          target: caixa.ref,
          text: perguntas[i].resposta,
        },
      });
      preenchidas++;
      await new Promise((r) => setTimeout(r, 350));
    }

    let msg = `Preenchi ${preenchidas} de ${total} pergunta(s)`;
    if (puladas) msg += ` (${puladas} já estava(m) preenchida(s) — não toquei)`;
    if (semCaixa) msg += ` (${semCaixa} sem caixa correspondente na tela — confira a etapa)`;
    msg += '. Revise na tela e clique em "Finalizar" você mesmo.';
    return { ok: true, preenchidas, puladas, total, msg };
  } catch (e) {
    return { ...base, msg: `Erro ao preencher: ${e instanceof Error ? e.message : String(e)}` };
  } finally {
    await desconectarMCP();
  }
}
