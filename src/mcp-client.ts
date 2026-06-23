import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

let mcpClient: Client | null = null;

export async function conectarPlaywrightMCP(cdpEndpoint: string): Promise<Client> {
  console.log(`[MCP] Conectando ao Playwright MCP via CDP: ${cdpEndpoint}`);

  const transport = new StdioClientTransport({
    command: 'npx',
    args: [
      '@playwright/mcp@latest',
      '--cdp-endpoint',
      cdpEndpoint,
    ],
  });

  mcpClient = new Client({
    name: 'job-bot',
    version: '1.0.0',
  });

  await mcpClient.connect(transport);

  console.log('[MCP] Conectado com sucesso ao Playwright MCP!');

  const { tools } = await mcpClient.listTools();
  console.log(`[MCP] ${tools.length} tools disponiveis: ${tools.map(t => t.name).join(', ')}`);

  return mcpClient;
}

export async function desconectarMCP(): Promise<void> {
  if (mcpClient) {
    await mcpClient.close();
    mcpClient = null;
    console.log('[MCP] Desconectado.');
  }
}

/** Confirma que o Chrome (CDP) está realmente conectado — não só o servidor MCP. */
export async function verificarChromeConectado(client: Client): Promise<void> {
  const snap = await client.callTool({ name: 'browser_snapshot', arguments: {} });
  const content = (snap.content as Array<{ text?: string }> | undefined) ?? [];
  const texto = content.map((c) => c.text ?? '').join('\n');
  if (/ECONNREFUSED|initializeServer/i.test(texto)) {
    throw new Error('Chrome de debug não está conectado na porta 9222 (a janela fechou?).');
  }
}

export function getMCPClient(): Client {
  if (!mcpClient) {
    throw new Error('MCP Client nao inicializado. Chame conectarPlaywrightMCP() primeiro.');
  }
  return mcpClient;
}
