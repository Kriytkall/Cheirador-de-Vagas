import http from 'http';
import {
  listarCandidaturas,
  obterEstatisticas,
  listarFila,
  listarRevisaveis,
  atualizarStatusFila,
  marcarFilaComoAplicada,
  obterVagaFila,
  type VagaFila,
} from './database.js';
import { preencherRespostas, hostDe } from './gupy-fill.js';

function classeScore(score: number): string {
  return score >= 7 ? 'high' : score >= 6 ? 'mid' : 'low';
}

function esc(s: string): string {
  return (s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function linkVaga(link: string, url: string): string {
  const href = link && link.startsWith('http') ? link : url && url.startsWith('http') ? url : '';
  return href ? `<a href="${esc(href)}" target="_blank">VER VAGA ↗</a>` : '<span class="muted">SEM LINK</span>';
}

const confDesc = "onclick=\"return confirm('Descartar esta vaga? Ela sai da fila de revisão.')\"";
const confApl = "onclick=\"return confirm('Marcar como candidatura feita? Vai para o histórico e sai da fila.')\"";

function cardPreparada(v: VagaFila, i: number): string {
  const local = [v.localizacao, v.modelo_trabalho].filter(Boolean).join(' / ') || '—';
  const u = encodeURIComponent(v.url);

  let skills: string[] = [];
  try { skills = JSON.parse(v.skills_sugeridas || '[]'); } catch { /* ignore */ }
  const tags = skills.map((s) => `<span class="tag">${esc(s)}</span>`).join(' ');
  const blocoSkills = skills.length
    ? `<div class="skills-line"><span class="muted">SKILLS // MARCAR NO GUPY:</span> ${tags}</div>`
    : '';

  const id = `apx${i}`;
  const temApx = !!(v.apresentacao && v.apresentacao.trim());
  const blocoApx = temApx ? `
    <label class="lbl">&gt; APRESENTAÇÃO // "FALE SOBRE VOCÊ"</label>
    <textarea id="${id}" readonly rows="6">${esc(v.apresentacao || '')}</textarea>
    <div class="copy-row">
      <button onclick="copiar('${id}')">📋 COPIAR TEXTO</button>
      <span class="muted">${(v.apresentacao || '').length} CARACTERES</span>
    </div>` : '';

  let perguntas: Array<{ pergunta: string; resposta: string }> = [];
  try { perguntas = JSON.parse(v.perguntas || '[]'); } catch { /* ignore */ }
  const confPreencher = "onclick=\"return confirm('Preencher as caixas VAZIAS das perguntas com as respostas geradas? Não envia nada — você revisa e clica Finalizar. (A vaga precisa estar aberta no Chrome de debug.)')\"";
  const blocoPerguntas = perguntas.length ? `
    <label class="lbl">&gt; PERGUNTAS DA VAGA [${perguntas.length}] // REVISE ANTES DE COLAR</label>
    <div class="copy-row"><a class="btn-preencher" href="/preencher?u=${u}" ${confPreencher}>⌨ PREENCHER NO GUPY</a> <span class="muted">preenche só caixas vazias e para antes de enviar</span></div>
    ${perguntas.map((q, j) => {
      const qid = `q${i}_${j}`;
      return `<div class="qa">
        <div class="q">▸ ${esc(q.pergunta)}</div>
        <textarea id="${qid}" readonly rows="3">${esc(q.resposta)}</textarea>
        <div class="copy-row"><button onclick="copiar('${qid}')">📋 COPIAR</button><span class="muted">${(q.resposta || '').length} CHARS</span></div>
      </div>`;
    }).join('')}` : '';

  return `
  <div class="card">
    <div class="card-head">
      <span class="score ${classeScore(v.score)}">${v.score}</span>
      <b>${esc(v.titulo_vaga || '—')}</b>
      <span class="comp">// ${esc(v.empresa || '—')} :: ${esc(local)}</span>
      <span class="acoes">${linkVaga(v.link, v.url)} <a class="btn-aplicar" href="/candidatei?u=${u}" ${confApl}>✅ CANDIDATEI</a> <a class="btn-descartar" href="/descartar?u=${u}" ${confDesc}>DESCARTAR</a></span>
    </div>
    ${blocoSkills}
    ${blocoApx}
    ${blocoPerguntas}
  </div>`;
}

function gerarHTML(abaSel: string, msg: string = ''): string {
  const stats = obterEstatisticas();
  const todasPrep = listarRevisaveis(200);
  const urlsRevisaveis = new Set(todasPrep.map((v) => v.url));
  // Vaga que já está em "prontas para revisar" (preparada ou com perguntas) não repete na fila
  const todasPend = listarFila('pendente', 500).filter((v) => !urlsRevisaveis.has(v.url));

  const plataformas = Array.from(
    new Set([...todasPrep, ...todasPend].map((v) => v.plataforma || 'Outros')),
  ).sort();
  const aba = plataformas.includes(abaSel) ? abaSel : (plataformas[0] || 'Gupy');
  const ehGupy = /gupy/i.test(aba);

  const preparadas = todasPrep.filter((v) => (v.plataforma || 'Outros') === aba);
  const pendentes = todasPend.filter((v) => (v.plataforma || 'Outros') === aba);
  const candidaturas = listarCandidaturas(200).filter((c) => (c.plataforma || '') === aba);

  const tabs = plataformas.map((p) => {
    const n = [...todasPrep, ...todasPend].filter((v) => (v.plataforma || 'Outros') === p).length;
    return `<a class="tab ${p === aba ? 'ativa' : ''}" href="/?aba=${encodeURIComponent(p)}">${esc(p)} <span class="tab-n">${n}</span></a>`;
  }).join('');

  const cardsPrep = preparadas.map((v, i) => cardPreparada(v, i)).join('');

  const linhasPend = pendentes.map((v) => {
    const local = [v.localizacao, v.modelo_trabalho].filter(Boolean).join(' / ') || '—';
    const u = encodeURIComponent(v.url);
    return `
    <tr>
      <td><span class="score ${classeScore(v.score)}">${v.score}</span></td>
      <td class="t-vaga">${esc(v.titulo_vaga || '—')}</td>
      <td>${esc(v.empresa || '—')}</td>
      <td class="muted">${esc(local)}</td>
      <td class="acoes">${linkVaga(v.link, v.url)} <a class="btn-aplicar" href="/candidatei?u=${u}" ${confApl}>✅</a> <a class="btn-descartar" href="/descartar?u=${u}" ${confDesc}>✕</a></td>
    </tr>`;
  }).join('');

  const linhasCand = candidaturas.map((c) => `
    <tr>
      <td class="muted">${c.data_aplicacao}</td>
      <td>${esc(c.empresa)}</td>
      <td class="t-vaga">${esc(c.titulo_vaga)}</td>
      <td><span class="score ${classeScore(c.score || 0)}">${c.score || '-'}</span></td>
      <td><span class="badge dev">${esc((c.status || '').toUpperCase())}</span></td>
    </tr>`).join('');

  const prepVazio = ehGupy
    ? 'NENHUMA CANDIDATURA PREPARADA. EXECUTE <b>npm run preparar</b>.'
    : `PREPARAÇÃO AUTOMÁTICA (TEXTO + CHIPS) É EXCLUSIVA DO GUPY. NESTA PLATAFORMA, USE <b>"VER VAGA"</b> E REGISTRE COM <b>"CANDIDATEI"</b>.`;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>CHEIRADOR DE VAGAS // WAR ROOM</title>
<style>
  :root {
    --bg:#060a10; --panel:#0b121b; --panel2:#0f1825; --border:#1d2c3b;
    --cyan:#22d3ee; --green:#34d399; --amber:#fbbf24; --red:#f87171;
    --txt:#c4d0dc; --muted:#566b7d; --mono:'Cascadia Code','JetBrains Mono','Consolas','SF Mono',ui-monospace,monospace;
  }
  * { margin:0; padding:0; box-sizing:border-box; }
  body {
    background:var(--bg);
    background-image:
      linear-gradient(rgba(34,211,238,.035) 1px, transparent 1px),
      linear-gradient(90deg, rgba(34,211,238,.035) 1px, transparent 1px);
    background-size:42px 42px;
    color:var(--txt); font-family:var(--mono); font-size:14px; padding-bottom:60px;
  }
  .wrap { max-width:1200px; margin:0 auto; padding:0 26px; }
  a { color:var(--cyan); text-decoration:none; }
  a:hover { text-shadow:0 0 8px var(--cyan); }
  .muted { color:#566b7d; }
  /* topbar */
  .topbar { display:flex; justify-content:space-between; align-items:center; padding:9px 26px; border-bottom:1px solid var(--border); font-size:11px; letter-spacing:1.5px; color:#566b7d; background:rgba(6,10,16,.6); }
  .dot { display:inline-block; width:7px; height:7px; border-radius:50%; background:var(--green); box-shadow:0 0 8px var(--green); margin-right:7px; animation:pulse 2s infinite; }
  @keyframes pulse { 50% { opacity:.4; } }
  .on { color:var(--green); }
  /* header */
  .hdr { display:flex; justify-content:space-between; align-items:center; padding:26px 0 6px; }
  .brand { display:flex; gap:14px; align-items:center; }
  .logo { width:48px; height:48px; border:1px solid var(--cyan); color:var(--cyan); display:flex; align-items:center; justify-content:center; font-size:24px;
          clip-path:polygon(0 0,100% 0,100% 72%,82% 100%,0 100%); box-shadow:0 0 18px rgba(34,211,238,.25) inset; }
  .brand h1 { font-size:22px; color:#fff; letter-spacing:2px; }
  .brand .tag { color:var(--cyan); font-size:11px; letter-spacing:3px; margin-top:3px; }
  .hdr .right { font-size:11px; letter-spacing:2px; color:#566b7d; text-align:right; }
  .seclabel { color:var(--cyan); font-size:11px; letter-spacing:4px; margin:22px 0 10px; display:flex; align-items:center; gap:12px; }
  .seclabel::after { content:''; height:1px; background:var(--border); flex:1; }
  /* tabs */
  .tabs { display:flex; gap:5px; margin:18px 0; flex-wrap:wrap; }
  .tab { padding:11px 24px; background:var(--panel); color:#56707d; font-size:13px; letter-spacing:2px; text-transform:uppercase; border:1px solid var(--border);
         clip-path:polygon(0 0,100% 0,100% 64%,90% 100%,0 100%); }
  .tab:hover { color:var(--cyan); text-shadow:none; }
  .tab.ativa { background:var(--cyan); color:#04131a; border-color:var(--cyan); font-weight:700; box-shadow:0 0 22px rgba(34,211,238,.3); }
  .tab-n { font-size:11px; opacity:.7; margin-left:4px; }
  /* stats HUD */
  .stats { display:flex; gap:14px; flex-wrap:wrap; margin-bottom:6px; }
  .stat { background:var(--panel); border:1px solid var(--border); padding:15px 22px; min-width:150px;
          clip-path:polygon(0 0,100% 0,100% 100%,13px 100%,0 calc(100% - 13px)); }
  .stat .v { font-size:30px; color:var(--cyan); font-weight:700; text-shadow:0 0 14px rgba(34,211,238,.4); }
  .stat .l { font-size:10px; color:#566b7d; letter-spacing:2.5px; text-transform:uppercase; margin-top:3px; }
  /* score HUD */
  .score { display:inline-flex; align-items:center; justify-content:center; width:34px; height:34px; font-weight:700; font-size:13px; border:1px solid;
           clip-path:polygon(22% 0,100% 0,100% 78%,78% 100%,0 100%,0 22%); }
  .score.high { color:var(--green); border-color:var(--green); box-shadow:0 0 12px rgba(52,211,153,.25); }
  .score.mid { color:var(--amber); border-color:var(--amber); }
  .score.low { color:var(--red); border-color:var(--red); }
  /* cards */
  h2 { font-size:13px; color:var(--cyan); letter-spacing:3px; margin:26px 0 12px; text-transform:uppercase; }
  h2 .n { color:#566b7d; }
  .card { position:relative; background:var(--panel); border:1px solid var(--border); padding:20px; margin-bottom:16px; }
  .card::before, .card::after { content:''; position:absolute; width:13px; height:13px; }
  .card::before { top:-1px; left:-1px; border-top:2px solid var(--cyan); border-left:2px solid var(--cyan); }
  .card::after { bottom:-1px; right:-1px; border-bottom:2px solid var(--cyan); border-right:2px solid var(--cyan); }
  .card-head b { color:#fff; font-size:15px; margin-left:8px; }
  .card-head .comp { color:#566b7d; font-size:12px; margin-left:8px; }
  .card-head .acoes { float:right; }
  .acoes { white-space:nowrap; }
  .acoes a { margin-left:14px; font-size:12px; letter-spacing:1px; }
  .btn-descartar { color:var(--red); }
  .btn-aplicar { color:var(--green); }
  .btn-preencher { display:inline-block; border:1px solid var(--cyan); color:var(--cyan); padding:6px 14px; font-size:12px; letter-spacing:1px; }
  .btn-preencher:hover { background:var(--cyan); color:#04131a; text-shadow:none; }
  .banner { margin:18px 0; padding:13px 18px; border:1px solid var(--green); background:rgba(52,211,153,.08); color:var(--green); font-size:13px; letter-spacing:.5px; }
  .skills-line { margin:14px 0; font-size:13px; }
  .tag { display:inline-block; border:1px solid var(--cyan); color:var(--cyan); padding:3px 11px; font-size:11px; letter-spacing:1px; margin-right:5px; text-transform:uppercase; }
  .lbl { display:block; font-size:11px; color:var(--green); letter-spacing:1px; margin:18px 0 5px; }
  .qa { margin-bottom:14px; padding-left:10px; border-left:2px solid var(--border); }
  .qa .q { color:var(--amber); font-size:13px; margin-bottom:6px; }
  textarea { width:100%; background:#05090e; color:var(--green); border:1px solid var(--border); padding:12px; font-family:var(--mono); font-size:13px; line-height:1.5; resize:vertical; }
  textarea:focus { outline:none; border-color:var(--cyan); }
  .copy-row { display:flex; align-items:center; gap:14px; margin-top:10px; }
  button { background:var(--cyan); color:#04131a; border:none; padding:9px 18px; font-family:var(--mono); font-weight:700; font-size:12px; letter-spacing:1.5px; cursor:pointer;
           clip-path:polygon(0 0,100% 0,100% 70%,93% 100%,0 100%); }
  button:hover { box-shadow:0 0 16px rgba(34,211,238,.5); }
  /* tables */
  table { width:100%; border-collapse:collapse; background:var(--panel); border:1px solid var(--border); }
  th { background:var(--panel2); color:#566b7d; font-size:10px; letter-spacing:2.5px; text-transform:uppercase; padding:12px 16px; text-align:left; }
  td { padding:11px 16px; border-top:1px solid var(--border); font-size:13px; vertical-align:middle; }
  td.t-vaga { color:#e2e8f0; }
  tr:hover td { background:rgba(34,211,238,.04); }
  .badge { font-size:10px; letter-spacing:2px; padding:3px 9px; border:1px solid; }
  .badge.dev { color:var(--green); border-color:var(--green); }
  .empty { padding:30px; color:#566b7d; background:var(--panel); border:1px dashed var(--border); font-size:13px; letter-spacing:1px; }
  .empty b { color:var(--cyan); }
  .nodata { padding:14px 0; color:#566b7d; letter-spacing:2px; }
</style>
</head>
<body>
  <div class="topbar">
    <span><span class="dot"></span><span class="on">SYS.STATUS // ONLINE</span></span>
    <span id="clk">--</span>
  </div>
  <div class="wrap">
    <div class="hdr">
      <div class="brand">
        <div class="logo">🐽</div>
        <div>
          <h1>CHEIRADOR DE VAGAS</h1>
          <div class="tag">CO-PILOTO DE CANDIDATURAS // v1.0</div>
        </div>
      </div>
      <div class="right">PLATAFORMA ATIVA<br><span class="on">${esc(aba).toUpperCase()}</span></div>
    </div>

    ${msg ? `<div class="banner">▸ ${esc(msg)}</div>` : ''}

    <div class="seclabel">// CANAIS</div>
    <div class="tabs">${tabs || '<span class="nodata">SEM VAGAS — EXECUTE npm run descobrir</span>'}</div>

    <div class="stats">
      <div class="stat"><div class="v">${preparadas.length}</div><div class="l">Prontas // ${esc(aba)}</div></div>
      <div class="stat"><div class="v">${pendentes.length}</div><div class="l">Na fila // ${esc(aba)}</div></div>
      <div class="stat"><div class="v">${stats.total}</div><div class="l">Candidaturas // geral</div></div>
    </div>

    <h2>✦ PRONTAS PARA REVISAR <span class="n">[${preparadas.length}]</span></h2>
    ${cardsPrep || `<div class="empty">${prepVazio}</div>`}

    <h2>▤ FILA :: ${esc(aba).toUpperCase()} <span class="n">[${pendentes.length}]</span></h2>
    ${pendentes.length > 0 ? `
    <table>
      <thead><tr><th>SCORE</th><th>VAGA</th><th>EMPRESA</th><th>LOCAL / MODELO</th><th>AÇÕES</th></tr></thead>
      <tbody>${linhasPend}</tbody>
    </table>` : '<div class="empty">FILA VAZIA NESTA PLATAFORMA. EXECUTE <b>npm run descobrir</b>.</div>'}

    <h2>✓ CANDIDATURAS :: ${esc(aba).toUpperCase()} <span class="n">[${candidaturas.length}]</span></h2>
    ${linhasCand ? `
    <table>
      <thead><tr><th>DATA</th><th>EMPRESA</th><th>VAGA</th><th>SCORE</th><th>STATUS</th></tr></thead>
      <tbody>${linhasCand}</tbody>
    </table>` : '<div class="empty">NENHUMA CANDIDATURA REGISTRADA NESTA PLATAFORMA.</div>'}
  </div>

<script>
  function tick(){ var d=new Date(); var p=function(n){return String(n).padStart(2,'0');};
    document.getElementById('clk').textContent =
      p(d.getDate())+'/'+p(d.getMonth()+1)+'/'+d.getFullYear()+' '+p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds()); }
  tick(); setInterval(tick,1000);
  function copiar(id){ var el=document.getElementById(id); el.select();
    navigator.clipboard.writeText(el.value).then(function(){ var b=event.target,t=b.textContent; b.textContent='✓ COPIADO'; setTimeout(function(){b.textContent=t;},1500); }); }
</script>
</body>
</html>`;
}

export function iniciarDashboard(port: number): void {
  let preenchendo = false;

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url || '/', `http://localhost:${port}`);
    const aba = u.searchParams.get('aba') || '';

    if (u.pathname === '/descartar') {
      const url = u.searchParams.get('u');
      if (url) atualizarStatusFila(url, 'descartada');
      res.writeHead(302, { Location: '/' });
      res.end();
      return;
    }

    if (u.pathname === '/candidatei') {
      const url = u.searchParams.get('u');
      if (url) marcarFilaComoAplicada(url);
      res.writeHead(302, { Location: '/' });
      res.end();
      return;
    }

    if (u.pathname === '/preencher') {
      const url = u.searchParams.get('u');
      let msg = 'Vaga não informada.';
      if (preenchendo) {
        msg = 'Já estou preenchendo outra vaga — aguarde terminar e tente de novo.';
      } else if (url) {
        preenchendo = true;
        try {
          const vaga = obterVagaFila(url);
          let perguntas: Array<{ pergunta: string; resposta: string }> = [];
          try { perguntas = JSON.parse(vaga?.perguntas || '[]'); } catch { /* ignore */ }
          const host = hostDe(vaga?.link || vaga?.url || '');
          const r = await preencherRespostas(perguntas, host);
          msg = r.msg;
        } catch (e) {
          msg = `Erro: ${e instanceof Error ? e.message : String(e)}`;
        } finally {
          preenchendo = false;
        }
      }
      res.writeHead(302, { Location: `/?aba=${encodeURIComponent(aba || 'Gupy')}&msg=${encodeURIComponent(msg)}` });
      res.end();
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(gerarHTML(aba, u.searchParams.get('msg') || ''));
  });

  server.listen(port, () => {
    console.log(`[PAINEL] Rodando em http://localhost:${port}`);
  });
}
