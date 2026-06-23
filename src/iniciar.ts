import 'dotenv/config';
import { spawn } from 'child_process';
import { mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { garantirChrome } from './chrome.js';
import { inicializarBanco } from './database.js';
import { iniciarDashboard } from './dashboard.js';

/**
 * ORQUESTRADOR (npm start) — roda o ciclo inteiro numa tacada só:
 *   1. garante o Chrome de debug aberto
 *   2. descobrir  (varre boards, pontua, enche a fila)
 *   3. preparar   (gera texto + skills das melhores vagas do Gupy)
 *   4. painel     (sobe o servidor e abre como aba no próprio Chrome)
 *
 * descobrir/preparar rodam como subprocessos isolados (cada um cuida do próprio
 * Chrome/MCP/banco). Uma falha numa etapa não derruba o ciclo — segue pro painel.
 *
 * O responder e o botão "Preencher no Gupy" são acionados na hora, quando você
 * está com a vaga aberta — por isso não entram nesta cadeia automática.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(__dirname, '..');

/** Roda um script tsx como subprocesso, herdando o terminal. Resolve com o exit code. */
function rodarEtapa(rotulo: string, script: string): Promise<number> {
  return new Promise((resolve) => {
    console.log(`\n${'═'.repeat(60)}\n  ${rotulo}\n${'═'.repeat(60)}`);
    const child = spawn('npx', ['tsx', script], { stdio: 'inherit', shell: true, cwd: raiz });
    child.on('close', (code) => resolve(code ?? 0));
    child.on('error', (e) => {
      console.error(`[falha ao iniciar etapa] ${e instanceof Error ? e.message : String(e)}`);
      resolve(1);
    });
  });
}

/** Abre o painel como uma aba no Chrome de debug; se falhar, cai pro navegador padrão. */
async function abrirPainel(cdp: string, url: string): Promise<void> {
  for (const metodo of ['PUT', 'GET'] as const) {
    try {
      const r = await fetch(`${cdp}/json/new?${url}`, { method: metodo, signal: AbortSignal.timeout(3000) });
      if (r.ok) { console.log(`[PAINEL] Aberto como aba no Chrome de debug.`); return; }
    } catch { /* tenta o próximo método */ }
  }
  try {
    spawn('cmd', ['/c', 'start', '', url], { shell: true, detached: true, stdio: 'ignore' }).unref();
    console.log('[PAINEL] Aberto no navegador padrão.');
  } catch {
    console.log(`[PAINEL] Abra manualmente: ${url}`);
  }
}

async function main(): Promise<void> {
  const cdp = process.env.CDP_ENDPOINT || 'http://localhost:9222';
  const port = parseInt(process.env.DASHBOARD_PORT || '3000', 10);

  console.log('\n🐽  CHEIRADOR DE VAGAS — ciclo completo');
  console.log('    (descobrir → preparar → painel)\n');

  // 0. Chrome de debug de pé (faça login no Gupy/LinkedIn nele na 1ª vez)
  try {
    await garantirChrome(cdp);
  } catch (e) {
    console.warn(`[aviso] ${e instanceof Error ? e.message : String(e)}`);
    console.warn('Sigo mesmo assim — as etapas tentam reabrir o Chrome.');
  }

  // 1 + 2. Descoberta e preparação (isoladas; falha não derruba o ciclo)
  const codDescobrir = await rodarEtapa('1/3  DESCOBRIR vagas (Gupy + LinkedIn)', 'src/descobrir.ts');
  if (codDescobrir !== 0) console.warn('[aviso] "descobrir" terminou com erro — sigo com o que já está na fila.');

  const codPreparar = await rodarEtapa('2/3  PREPARAR candidaturas (Gupy)', 'src/preparar.ts');
  if (codPreparar !== 0) console.warn('[aviso] "preparar" terminou com erro — sigo para o painel.');

  // 3. Painel (no processo principal — mantém tudo vivo)
  console.log(`\n${'═'.repeat(60)}\n  3/3  PAINEL DE REVISÃO\n${'═'.repeat(60)}`);
  mkdirSync(path.resolve(raiz, 'data'), { recursive: true });
  inicializarBanco();
  iniciarDashboard(port);
  await abrirPainel(cdp, `http://localhost:${port}`);

  console.log('\n✅ Ciclo pronto. Revise no painel, abra a vaga ("Ver vaga"),');
  console.log('   e use "Preencher no Gupy" nas perguntas. Ctrl+C para encerrar.\n');
}

main();
