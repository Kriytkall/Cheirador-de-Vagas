import 'dotenv/config';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { conectarPlaywrightMCP, desconectarMCP } from './mcp-client.js';

/**
 * SMOKE TEST — Fase 0 (Cheirador de Vagas)
 *
 * Testa SOMENTE o controle do navegador: conecta no Chrome (CDP via Playwright MCP),
 * navega ate uma busca do Gupy e le a pagina. NAO usa Gemini, NAO gasta tokens,
 * NAO aplica em nada. Serve so para provar que o encanamento browser funciona.
 *
 * Pre-requisito: Chrome aberto com porta de debug e logado no Gupy.
 *   Windows: "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="%USERPROFILE%\.chrome-debug"
 *
 * Rodar: npm run smoke
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function urlBuscaGupy(): string {
  const padrao = 'https://portal.gupy.io/job-search/term=desenvolvedor';
  try {
    const sites = JSON.parse(
      readFileSync(path.resolve(__dirname, '..', 'config', 'sites.json'), 'utf-8'),
    );
    const gupy = sites.sites?.find((s: { nome: string }) => /gupy/i.test(s.nome));
    return gupy?.urls_busca?.[0] ?? padrao;
  } catch {
    return padrao;
  }
}

async function main(): Promise<void> {
  const cdp = process.env.CDP_ENDPOINT || 'http://localhost:9222';
  const url = urlBuscaGupy();

  console.log('\n=== SMOKE TEST — Cheirador de Vagas (Fase 0) ===');
  console.log(`CDP endpoint: ${cdp}`);
  console.log(`URL alvo:     ${url}\n`);

  let client;
  try {
    client = await conectarPlaywrightMCP(cdp);
  } catch (e) {
    console.error('\n[FALHA] Nao consegui conectar ao Chrome via CDP.');
    console.error('Abra o Chrome com a porta de debug e tente de novo:');
    console.error('  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --remote-debugging-port=9222 --user-data-dir="%USERPROFILE%\\.chrome-debug"');
    console.error(`Detalhe: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }

  try {
    console.log(`[1/2] Navegando ate o Gupy...`);
    await client.callTool({ name: 'browser_navigate', arguments: { url } });

    console.log(`[2/2] Lendo a pagina (snapshot de acessibilidade)...`);
    const snap = await client.callTool({ name: 'browser_snapshot', arguments: {} });
    const content = (snap.content as Array<{ type: string; text?: string }> | undefined) ?? [];
    const texto = content.map((c) => c.text ?? '').join('\n');

    console.log('\n--- Primeiros 1500 caracteres do que o navegador enxergou ---');
    console.log(texto.slice(0, 1500));
    console.log(`\n--- (pagina tem ${texto.length} caracteres no total) ---`);

    const pareceGupy = /gupy|vaga|candidat/i.test(texto);
    if (pareceGupy) {
      console.log('\n[OK] Smoke test PASSOU: conectou, navegou e leu conteudo de vagas do Gupy.');
    } else {
      console.log('\n[ATENCAO] Conectou e leu a pagina, mas nao reconheci conteudo de vagas.');
      console.log('Pode ser tela de login, CAPTCHA ou bloqueio. Confira o Chrome aberto.');
    }
  } catch (e) {
    console.error(`\n[FALHA] Erro ao navegar/ler a pagina: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  } finally {
    await desconectarMCP();
  }
}

main();
