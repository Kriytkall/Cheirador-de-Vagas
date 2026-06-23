import 'dotenv/config';
import { readFileSync, mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { inicializarBanco, listarFila, atualizarScoreFila, fecharBanco } from './database.js';
import { pontuarVaga } from './scoring.js';
import type { Perfil } from './types.js';

/**
 * Re-pontua TODA a fila pendente com a regra de scoring atual (sem LLM, sem navegador).
 * Use depois de mexer no perfil ou no scoring, para corrigir scores antigos na hora.
 *
 * Rodar: npm run repontuar
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
mkdirSync(path.resolve(__dirname, '..', 'data'), { recursive: true });

const perfil: Perfil = JSON.parse(
  readFileSync(path.resolve(__dirname, '..', 'config', 'perfil.json'), 'utf-8'),
);

inicializarBanco();
const pendentes = listarFila('pendente', 5000);
let mudou = 0;
for (const f of pendentes) {
  const novo = pontuarVaga(perfil, {
    titulo: f.titulo_vaga,
    senioridade: f.senioridade,
    localizacao: f.localizacao,
    modelo_trabalho: f.modelo_trabalho,
  });
  if (novo !== f.score) {
    atualizarScoreFila(f.url, novo);
    mudou++;
  }
}
fecharBanco();

console.log(`Re-pontuadas ${pendentes.length} vaga(s) da fila; ${mudou} tiveram o score ajustado.`);
