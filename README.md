# 👃 Cheirador de Vagas — co-piloto de candidaturas

**Ferramenta que descobre vagas boas, pontua, e prepara ~90% da candidatura para você revisar e enviar.** Humano no loop — **não** é um robô que se candidata sozinho.

O fluxo é simples: a ferramenta varre os portais (Gupy, LinkedIn), pontua cada vaga contra o seu perfil, e para as melhores gera o texto de apresentação + as habilidades a marcar. Você revisa no painel, copia, ajusta o que quiser e clica enviar. Tudo no seu Chrome já logado, via CDP.

> **Por que co-piloto e não autonomia total?** O maior problema dessa categoria de bot é o anti-bot (CAPTCHA/Cloudflare). Com você presente e logado na aba, isso deixa de ser um bloqueio — você resolve naturalmente. De quebra, reduz o custo de LLM e o risco de violar os termos de uso dos portais.

---

## ✨ O que ela faz

| Recurso | Descrição |
|---|---|
| **Descoberta multi-plataforma** | Varre Gupy e LinkedIn, extrai as vagas de cada página de busca via LLM |
| **Scoring determinístico** | Pontua cada vaga de 1 a 10 contra o seu perfil — sem gastar LLM (regra fixa, instantâneo) |
| **Fila ranqueada** | As vagas pontuadas viram uma fila no SQLite, ordenada por compatibilidade |
| **Preparação de candidatura (Gupy)** | Para as melhores vagas: lê a descrição e gera o texto "Fale sobre você" (LLM) + os 3 chips de habilidade (match determinístico com a vaga) |
| **Anti-fabricação** | O texto usa **só** o que está no seu perfil — nunca inventa skills ou experiências |
| **Painel de revisão** | Web local com abas por plataforma: vagas prontas para revisar (texto + skills), fila pendente e histórico |
| **Apply tracking** | Você aplica manualmente e marca "✅ já me candidatei" — vira histórico |
| **Anti-duplicata** | O SQLite rastreia vagas já vistas e candidaturas registradas |
| **LLM grátis (Groq) ou pago (Gemini)** | Camada que abstrai o provedor; o padrão é o Groq, grátis e sem cartão |

---

## 🏗️ Arquitetura

```
┌──────────────────────────────────────────────────────────┐
│  FASE A — DESCOBERTA  (descobrir.ts)                      │
│  varre Gupy + LinkedIn → LLM extrai vagas → scoring       │
│  determinístico → fila ranqueada no SQLite                │
└────────────────────────────┬─────────────────────────────┘
                             ▼
┌──────────────────────────────────────────────────────────┐
│  PREPARAÇÃO  (preparar.ts — só Gupy)                      │
│  abre a vaga → lê a descrição → gera texto "Fale sobre    │
│  você" (LLM) + 3 chips de skill (match determinístico)    │
└────────────────────────────┬─────────────────────────────┘
                             ▼
┌──────────────────────────────────────────────────────────┐
│  PAINEL DE REVISÃO  (painel.ts — localhost:3000)          │
│  abas por plataforma · texto pronto pra copiar · skills   │
│  você revisa, aplica no portal e marca "já me candidatei" │
└──────────────────────────────────────────────────────────┘
        Playwright MCP ──> Chrome real (logado) via CDP
```

**Stack:** TypeScript (via `tsx`, sem build step) · LLM abstraído (`llm.ts`) — Groq (API OpenAI-compatible) ou Gemini (`@google/genai`) · `@playwright/mcp` via CDP · `better-sqlite3` · Node.js

---

## 🚀 Início rápido

### 1. Pré-requisitos
- **Node.js** 18+ (testado no 22)
- **Google Chrome**
- Uma chave de LLM: **Groq** (grátis, [console.groq.com/keys](https://console.groq.com/keys)) ou Gemini

### 2. Instalação
```bash
npm install
```

### 3. Configuração
```bash
cp .env.example .env
cp config/perfil.example.json config/perfil.json
cp config/curriculos.example.json config/curriculos.json

# edite com os seus dados:
#   .env                  → provedor de LLM + chave + score mínimo
#   config/perfil.json    → seus dados, stack, habilidades do Gupy, regra de localização
#   config/sites.json     → plataformas ativas e URLs de busca
#   config/respostas.json → respostas-base para perguntas comuns
```

### 4. Chrome de debug
A ferramenta abre o Chrome sozinho na porta 9222 (`src/chrome.ts`) com um perfil separado (`.chrome-debug`) onde seus logins ficam salvos. Na primeira vez, **faça login manualmente** no Gupy (e no LinkedIn, se for usar) dentro desse Chrome. Para abrir na mão:
```bash
"C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="%USERPROFILE%\.chrome-debug"
```

### 5. O ciclo

**Tudo de uma vez (recomendado):**
```bash
npm start
```
Faz a cadeia inteira sozinho: abre o Chrome de debug → `descobrir` → `preparar` → sobe o painel e **abre o painel como aba no próprio Chrome**. Fica de pé até você apertar Ctrl+C. Se uma etapa falhar, ele avisa e segue para o painel com o que já tem.

**Ou passo a passo, se preferir controlar cada fase:**
```bash
npm run descobrir   # varre Gupy + LinkedIn, pontua, enche a fila
npm run preparar    # prepara texto + skills das melhores vagas do Gupy
npm run painel      # abre o painel de revisão em http://localhost:3000
```
No painel: copie o texto, marque os skills no Gupy, revise, **envie você mesmo** e clique "já me candidatei". Nas perguntas da empresa, rode `npm run responder` (ou use o botão "Preencher no Gupy").

---

## 🔧 Comandos

| Comando | O que faz |
|---|---|
| `npm start` | **Ciclo completo:** Chrome → descobrir → preparar → painel (abre a aba sozinho) |
| `npm run descobrir` | Varre as plataformas ativas, pontua e enche a fila (Gupy + LinkedIn) |
| `npm run preparar` | Gera texto de apresentação + skills das melhores vagas (**só Gupy**) |
| `npm run responder` | Lê o formulário **aberto** no Chrome e rascunha as perguntas específicas da vaga no painel (depois use o botão "Preencher no Gupy" no painel para digitar nas caixas vazias) |
| `npm run repreparar` | Reseta as preparadas para "pendente" (refazer após ajustar prompt/perfil) |
| `npm run repontuar` | Re-pontua a fila inteira sem LLM/navegador (instantâneo, após mexer no perfil/scoring) |
| `npm run painel` | Sobe o painel de revisão (localhost:3000) |
| `npm run smoke` | Smoke test: só conecta no Chrome e navega (sem LLM, diagnóstico) |

---

## ⚙️ `.env`

| Variável | Descrição | Padrão |
|---|---|---|
| `LLM_PROVIDER` | `groq` (grátis) ou `gemini` (pago) | `groq` |
| `GROQ_API_KEY` | Chave do Groq | *obrigatório se groq* |
| `GROQ_MODEL` | Modelo do Groq | `llama-3.3-70b-versatile` |
| `GEMINI_API_KEY` | Chave do Gemini | *obrigatório se gemini* |
| `GEMINI_MODEL` | Modelo do Gemini | `gemini-2.5-flash` |
| `CDP_ENDPOINT` | Endpoint CDP do Chrome | `http://localhost:9222` |
| `SCORE_MINIMO` | Score mínimo (1-10) para entrar na fila / ser preparada | `6` |
| `PREPARAR_MAX` | Quantas vagas o `preparar` processa por vez | `3` |
| `DASHBOARD_PORT` | Porta do painel | `3000` |

---

## 🔢 Sistema de scoring

Determinístico, sem LLM, definido em `src/scoring.ts`. Começa em **5** e ajusta:

| Critério | Impacto |
|---|---|
| Cada tech do seu perfil no título | +2 |
| Título sem cara de vaga de dev (nem tech sua) | −5 |
| Estágio / trainee | +2 |
| Júnior / assistente | +2 |
| Pleno | −1 |
| Sênior / especialista / lead / coordenador | −3 |
| Vaga na sua cidade | +1 |
| Presencial/híbrido **fora** da sua cidade | −5 |
| Remoto | +1 |

Resultado final entre 1 e 10. Só entra na fila / é preparada se `score >= SCORE_MINIMO`. A regra de localização é firme: **só remoto ou na sua cidade.**

---

## 📁 Configuração

| Arquivo | Conteúdo |
|---|---|
| `config/perfil.json` | Seus dados, stack, `habilidades_gupy` (os chips reais do seu Gupy), regra de localização, projetos |
| `config/sites.json` | Plataformas e URLs de busca; `ativo: true/false` por plataforma |
| `config/respostas.json` | Respostas-base para perguntas comuns |
| `config/curriculos.json` | Currículos por tipo de vaga |

Os `*.example.json` são templates versionados; os reais ficam fora do Git (`.gitignore`).

---

## 🔌 LLM: Groq ou Gemini

`src/llm.ts` abstrai o provedor. O padrão é **Groq** (grátis, sem cartão, rápido) via API OpenAI-compatible. Para usar Gemini, basta `LLM_PROVIDER=gemini` + a chave. O tier grátis do Groq tem limite de tokens/minuto — o `preparar` espaça as chamadas para respeitá-lo.

---

## 🔵 LinkedIn

O LinkedIn está habilitado **apenas para descoberta** (ver + pontuar). **Não** há auto-preenchimento: o LinkedIn proíbe automação nos termos de uso e bane contas reais de forma agressiva. Você aplica manualmente via "Ver vaga". Pré-requisito: estar logado no LinkedIn dentro do Chrome de debug.

---

## 🛣️ Roadmap

- [x] Descoberta + scoring + fila (Gupy e LinkedIn)
- [x] Preparação de candidatura no Gupy (texto + skills)
- [x] Painel de revisão com abas e apply tracking
- [x] **Responder perguntas específicas da vaga** — lê o formulário aberto e rascunha respostas no painel (`npm run responder`)
- [x] **Auto-preencher pelo painel** — botão "Preencher no Gupy" digita nas caixas vazias e para antes de "Finalizar" (não sobrescreve o que você já escreveu)
- [ ] Rastreamento de email (ligar respostas de empresas às candidaturas)
- [ ] Aplicação assistida no LinkedIn (Fase 5, com cautela)

---

## ⚖️ Limite ético

A ferramenta **assiste a candidatura** — descobre, pontua, prepara texto. Ela **não frauda avaliações** que medem o candidato (testes psicométricos/cognitivos como o Mindsight): isso viola o termo de honestidade dessas plataformas e prejudica o próprio candidato. Para esses testes, o caminho é estudar, não colar.

---

## 📄 Licença & atribuição

MIT. Construído sobre o `auto-apply-bot` de **Luis Miguel Furlanetto Sousa** (MIT) — a base de arquitetura (banco SQLite, scoring, encanamento MCP↔CDP, multi-LLM) foi reaproveitada e o projeto foi pivotado de autonomia total para co-piloto. Manter a atribuição.
