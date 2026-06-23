import 'dotenv/config';
import { mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { inicializarBanco, resetarPreparadas, fecharBanco } from './database.js';

/**
 * Devolve todas as candidaturas 'preparada' para 'pendente' (limpa o texto/skills gerados).
 * Use depois de melhorar o perfil ou o prompt, para refazer com `npm run preparar`.
 *
 * Rodar: npm run repreparar
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));

mkdirSync(path.resolve(__dirname, '..', 'data'), { recursive: true });
inicializarBanco();
const n = resetarPreparadas();
fecharBanco();

console.log(`${n} candidatura(s) voltaram para a fila (pendente). Rode "npm run preparar" para refazer com a config atual.`);
