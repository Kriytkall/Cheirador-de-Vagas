import { GoogleGenAI } from '@google/genai';

/**
 * Camada de LLM — abstrai o provedor (Groq grátis ou Gemini).
 * Ambos retornam JSON. Troca via LLM_PROVIDER no .env.
 */

interface LLMConfig {
  provider: string; // 'groq' | 'gemini'
  geminiApiKey: string;
  geminiModel: string;
  groqApiKey: string;
  groqModel: string;
}

function lerConfig(): LLMConfig {
  return {
    provider: (process.env.LLM_PROVIDER || 'gemini').toLowerCase(),
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    groqApiKey: process.env.GROQ_API_KEY || '',
    groqModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
  };
}

export function provedorAtual(): string {
  return (process.env.LLM_PROVIDER || 'gemini').toLowerCase();
}

/** Retorna mensagem de erro se a chave do provedor atual não estiver configurada, senão null. */
export function validarChave(): string | null {
  const cfg = lerConfig();
  if (cfg.provider === 'groq' && !cfg.groqApiKey) {
    return 'GROQ_API_KEY não definida no .env (crie grátis em https://console.groq.com/keys).';
  }
  if (cfg.provider === 'gemini' && !cfg.geminiApiKey) {
    return 'GEMINI_API_KEY não definida no .env.';
  }
  return null;
}

function ehRateLimit(msg: string): boolean {
  return /429|503|RESOURCE_EXHAUSTED|rate.?limit|quota|overloaded|high demand|UNAVAILABLE/i.test(msg);
}

async function gerarGemini(cfg: LLMConfig, prompt: string): Promise<string> {
  const ai = new GoogleGenAI({ apiKey: cfg.geminiApiKey });
  const resp = await ai.models.generateContent({
    model: cfg.geminiModel,
    contents: prompt,
    config: { responseMimeType: 'application/json' },
  });
  return resp.text || '';
}

async function gerarGroq(cfg: LLMConfig, prompt: string): Promise<string> {
  const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.groqApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: cfg.groqModel,
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
      temperature: 0.7,
    }),
  });
  if (!resp.ok) {
    const detalhe = await resp.text();
    throw new Error(`Groq HTTP ${resp.status}: ${detalhe}`);
  }
  const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return data.choices?.[0]?.message?.content || '';
}

/** Gera uma resposta JSON usando o provedor configurado. Faz retry em rate-limit. */
export async function gerarJSON(prompt: string, tentativas = 3): Promise<string> {
  const cfg = lerConfig();
  for (let t = 0; t < tentativas; t++) {
    try {
      return cfg.provider === 'groq' ? await gerarGroq(cfg, prompt) : await gerarGemini(cfg, prompt);
    } catch (e) {
      const msg = String(e);
      if (ehRateLimit(msg) && t < tentativas - 1) {
        await new Promise((r) => setTimeout(r, 6000 * (t + 1)));
        continue;
      }
      throw e;
    }
  }
  return '';
}
