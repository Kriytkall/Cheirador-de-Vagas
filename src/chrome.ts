import { spawn } from 'child_process';
import { existsSync } from 'fs';
import path from 'path';

/**
 * Garante que o Chrome está aberto com a porta de debug (CDP).
 * Se estiver fechado, abre automaticamente usando o perfil persistente
 * (.chrome-debug) — onde o login do Gupy fica salvo.
 */

function portaDoCDP(cdp: string): number {
  try {
    return parseInt(new URL(cdp).port || '9222', 10);
  } catch {
    return 9222;
  }
}

export async function chromeEstaVivo(cdp: string): Promise<boolean> {
  try {
    const r = await fetch(`${cdp}/json/version`, { signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch {
    return false;
  }
}

function acharChrome(): string | null {
  const candidatos = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
  ].filter(Boolean) as string[];
  for (const c of candidatos) if (existsSync(c)) return c;
  return null;
}

export async function garantirChrome(cdp: string): Promise<void> {
  if (await chromeEstaVivo(cdp)) return;

  const exe = acharChrome();
  if (!exe) {
    throw new Error(
      'Chrome não encontrado nos caminhos padrão. Abra manualmente com --remote-debugging-port=9222.',
    );
  }

  const porta = portaDoCDP(cdp);
  const userDataDir = path.join(process.env.USERPROFILE || process.env.HOME || '.', '.chrome-debug');
  console.log(`[CHROME] Chrome fechado — abrindo automaticamente (porta ${porta})...`);

  const child = spawn(
    exe,
    [
      `--remote-debugging-port=${porta}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
    { detached: true, stdio: 'ignore' },
  );
  child.unref();

  // Aguarda o CDP responder (até ~25s)
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await chromeEstaVivo(cdp)) {
      console.log('[CHROME] Chrome pronto.');
      await new Promise((r) => setTimeout(r, 1500)); // tempinho extra p/ sessão carregar
      return;
    }
  }
  throw new Error('Chrome foi aberto mas não respondeu na porta de debug a tempo. Verifique se já não havia um Chrome aberto sem a porta de debug.');
}
