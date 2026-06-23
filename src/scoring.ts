import type { Perfil } from './types.js';

/**
 * Scoring determinístico de vaga (sem LLM). Compartilhado entre a descoberta,
 * o re-scoring da fila e o agente. Pontua de 1 a 10 a compatibilidade com o perfil.
 */

export interface VagaScore {
  titulo: string;
  senioridade?: string;
  localizacao?: string;
  modelo_trabalho?: string;
}

// Palavras que indicam vaga de TI/programação no título. Sem nenhuma delas (nem uma tech
// do candidato), provavelmente NÃO é vaga de dev — penaliza para não poluir o topo.
const DEV_KEYWORDS = [
  'desenvolvedor', 'desenvolvimento', 'developer', 'programador', 'programacao',
  'software', 'full stack', 'fullstack', 'full-stack', 'backend', 'back-end', 'back end',
  'frontend', 'front-end', 'front end', 'mobile', 'sistemas', 'dados', 'devops', 'qa',
  'tester', 'engenheiro de software', 'tech lead', 'tecnologia', 'computacao', 'analista de sistemas',
];

const norm = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '');

export function pontuarVaga(perfil: Perfil, v: VagaScore): number {
  const titulo = (v.titulo || '').toLowerCase();
  const senioridade = `${(v.senioridade || '').toLowerCase()} ${titulo}`;
  const localizacao = (v.localizacao || '').toLowerCase();
  const modelo = (v.modelo_trabalho || '').toLowerCase();

  let score = 5;

  // Match de stack (pesa forte)
  for (const tech of perfil.stack_principal.map((s) => s.toLowerCase())) {
    if (titulo.includes(tech)) score += 2;
  }

  // É vaga de TI/programação? Se o título não tem cara de dev, penaliza forte.
  const tituloNorm = norm(titulo);
  const ehDev = DEV_KEYWORDS.some((k) => tituloNorm.includes(k))
    || perfil.stack_principal.some((t) => tituloNorm.includes(norm(t.toLowerCase())));
  if (!ehDev) score -= 5;

  // Senioridade — alvo: estágio / júnior
  if (senioridade.includes('estagi') || senioridade.includes('trainee')) score += 2;
  if (senioridade.includes('junior') || senioridade.includes('júnior') || senioridade.includes('assistente')) score += 2;
  if (senioridade.includes('pleno')) score -= 1;
  if (senioridade.includes('senior') || senioridade.includes('sênior') || senioridade.includes('especialista') || senioridade.includes('lead') || senioridade.includes('coordenador')) score -= 3;

  // Localização (regra: só remoto ou na cidade do candidato)
  const cidade = norm((perfil.cidade || '').split(',')[0].trim().toLowerCase());
  if (cidade && norm(localizacao).includes(cidade)) score += 1;
  else if (modelo.includes('presencial') || norm(modelo).includes('hibrido')) score -= 5;
  if (modelo.includes('remoto')) score += 1;

  return Math.max(1, Math.min(10, score));
}
