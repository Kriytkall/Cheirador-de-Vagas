import 'dotenv/config';
import { mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { inicializarBanco } from './database.js';
import { iniciarDashboard } from './dashboard.js';

/**
 * Painel de revisão standalone (co-piloto).
 * Mostra a fila de vagas descobertas + candidaturas. Roda sozinho, sem o agente.
 *
 * Rodar: npm run painel  →  http://localhost:3000
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));

mkdirSync(path.resolve(__dirname, '..', 'data'), { recursive: true });
inicializarBanco();

const port = parseInt(process.env.DASHBOARD_PORT || '3000', 10);
iniciarDashboard(port);

console.log('Painel de revisão ativo. Pressione Ctrl+C para parar.');
