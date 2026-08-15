/* OPERATIVE — SPA controller (Part 14/15/16/19)
 * Vanilla JS. No framework, no build step.
 * avatars.js must load first (provides window.avatarSVG). */
'use strict';

/* ============================================================
   STATE (14.2)
   ============================================================ */
const state = {
  operatives: [],
  stations: [],
  status: { mode: 'sim', provider: 'openai', baseUrl: '', model: null, hasKey: false, keyHint: null },
  view: 'dashboard',
  selStation: null,
  streamBuf: {},      // stationId -> accumulated raw text
  streamDone: {},     // stationId -> true once final markdown rendered
  sseOk: false
};

/* ============================================================
   HELPERS (14.3)
   ============================================================ */
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function hexA(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return `rgba(91,141,239,${a})`;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16 & 255}, ${n >> 8 & 255}, ${n & 255}, ${a})`;
}

function shadeHex(hex, amt) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const c = (v) => Math.max(0, Math.min(255, v + amt));
  return '#' + [c(n >> 16 & 255), c(n >> 8 & 255), c(n & 255)]
    .map((v) => v.toString(16).padStart(2, '0')).join('');
}

function timeAgo(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

async function api(path, opts) {
  const r = await fetch(path, opts);
  let j = null;
  try { j = await r.json(); } catch { /* non-json */ }
  if (!r.ok) throw new Error((j && j.error) || `HTTP ${r.status}`);
  return j;
}

function toast(msg, kind) {
  const el = document.createElement('div');
  el.className = 'toast' + (kind === 'err' ? ' err' : kind === 'ok' ? ' ok' : '');
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 320); }, 3600);
}

/* ============================================================
   MARKDOWN RENDERER (Part 19)
   ============================================================ */
function inlineMd(s) {
  s = esc(s);
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  return s;
}

function md(text) {
  const out = [];
  let listType = null;
  const closeList = () => { if (listType) { out.push(`</${listType}>`); listType = null; } };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const t = raw.trim();
    if (!t) { closeList(); continue; }
    const h = /^(#{1,3})\s+(.*)$/.exec(t);
    if (h) { closeList(); out.push(`<h${h[1].length}>${inlineMd(h[2])}</h${h[1].length}>`); continue; }
    if (/^>\s?/.test(t)) { closeList(); out.push(`<blockquote>${inlineMd(t.replace(/^>\s?/, ''))}</blockquote>`); continue; }
    if (/^-{3,}$/.test(t)) { closeList(); out.push('<hr>'); continue; }
    if (/^[-*]\s+/.test(t)) {
      if (listType !== 'ul') { closeList(); out.push('<ul>'); listType = 'ul'; }
      out.push(`<li>${inlineMd(t.replace(/^[-*]\s+/, ''))}</li>`); continue;
    }
    if (/^\d+\.\s+/.test(t)) {
      if (listType !== 'ol') { closeList(); out.push('<ol>'); listType = 'ol'; }
      out.push(`<li>${inlineMd(t.replace(/^\d+\.\s+/, ''))}</li>`); continue;
    }
    closeList();
    out.push(`<p>${inlineMd(t)}</p>`);
  }
  closeList();
  return out.join('\n');
}

/* ============================================================
   COPY (Part 20) — default standing instructions (Appendix B)
   ============================================================ */
const DEFAULT_INSTR = {
  atlas: 'Research this topic thoroughly. Give me key findings with reasoning, a TL;DR, risks, and recommended next steps.',
  nova: 'Analyze this data. Surface the most decision-relevant signal, your numeric reasoning, outliers, and recommended next analyses.',
  orion: 'Draft clean, human content based on this. Match a confident tone, lead with the point, and offer a headline plus a tighter alternative.',
  sage: 'Frame the real problem here, lay out options with trade-offs, stress-test the obvious choice, and recommend the highest-leverage move.',
  cipher: 'Review this code for correctness, security, and clarity. Fix or implement with working code and explain your decisions briefly.',
  scout: 'Map the competitive landscape around this. Recent moves, positioning gaps, and the single most actionable insight.',
  pixel: 'Propose a sharp creative direction: the big idea, tone, visual language, and three concept options with a recommendation.',
  vesper: 'Summarize this. Give me the bottom line, key points, decisions, and a checklist of action items.',
  default: 'Research and act on this as <CODENAME>.'
};
const defaultInstr = (o) => (DEFAULT_INSTR[o.id] || DEFAULT_INSTR.default).replace('<CODENAME>', o.codename);

const STATUS_LABEL = { idle: 'Idle', working: 'Working', done: 'Ready', error: 'Error' };
const KIND_ICON = { deploy: '🛰️', pickup: '📥', done: '✅', error: '⚠️', warn: '⚠️' };

const PROVIDERS = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'llama3.1' },
  lmstudio: { baseUrl: 'http://localhost:1234/v1', model: '' }
};

/* ============================================================
   INIT (14.4)
   ============================================================ */
async function init() {
  try {
    const [ops, stat, sts] = await Promise.all([
      api('/api/operatives'), api('/api/status'), api('/api/stations')
    ]);
    state.operatives = ops;
    state.status = stat;
    state.stations = sts;
  } catch (e) {
    toast('Failed to load: ' + e.message, 'err');
  }
  wireNav();
  renderBrain();
  renderNavCount();
  connectSSE();
  goto('dashboard');
}

function wireNav() {
  $$('#nav button').forEach((b) => b.addEventListener('click', () => goto(b.dataset.view)));
  $('#top-deploy').addEventListener('click', () => openDeploy());
  $('#brain-btn').addEventListener('click', () => goto('settings'));
  $('#modal-x').addEventListener('click', closeDeploy);
  $('#modal').addEventListener('click', (e) => { if (e.target === $('#modal')) closeDeploy(); });
  $('#dc-back').addEventListener('click', () => { showDeployGrid(); });
  $('#dc-confirm').addEventListener('click', doDeploy);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDeploy(); });
}

/* ============================================================
   ROUTER (14.5)
   ============================================================ */
const TITLES = {
  dashboard: ['Command Deck', 'Your deployable AI workforce, at a glance.'],
  roster: ['Operative Roster', () => `${state.operatives.length} specialists ready to deploy.`],
  stations: ['Deployments', 'Active stations — each is a live folder your operative watches.'],
  station: ['Station', ''],
  feed: ['Live Feed', 'Real-time activity across your workforce.'],
  settings: ['Settings', 'Connect a real model and tune your workforce.']
};

function goto(view, id) {
  state.view = view;
  if (view !== 'station') state.selStation = null;
  $$('.view').forEach((v) => v.classList.remove('active'));
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  const [t, s] = TITLES[view] || TITLES.dashboard;
  $('#view-title').textContent = t;
  $('#view-sub').textContent = typeof s === 'function' ? s() : s;
  const el = $('#view-' + view);
  el.classList.add('active');
  if (view === 'dashboard') renderDashboard();
  else if (view === 'roster') renderRoster();
  else if (view === 'stations') renderStations();
  else if (view === 'station') renderStationDetail(id);
  else if (view === 'feed') renderFeedView();
  else if (view === 'settings') renderSettings();
  window.scrollTo(0, 0);
}

/* ============================================================
   BRAIN CARD + NAV (14.6)
   ============================================================ */
function renderBrain() {
  const s = state.status;
  const card = $('#brain-card');
  card.classList.toggle('live', s.mode === 'live');
  card.classList.toggle('sim', s.mode !== 'live');
  $('#brain-mode').textContent = s.mode === 'live' ? 'LIVE MODEL' : 'SIM MODE';
  $('#brain-detail').textContent = s.mode === 'live'
    ? `Connected · ${s.model || 'default'} via ${s.provider} · ${s.keyHint || ''}`
    : 'No API key — running on the built-in simulator.';
}

function renderNavCount() {
  const n = state.stations.length;
  const b = $('#nav-station-badge');
  b.hidden = n === 0;
  b.textContent = n;
}

async function refreshStationsData() {
  try { state.stations = await api('/api/stations'); } catch { /* keep old */ }
}

/* ============================================================
   DASHBOARD (15.1)
   ============================================================ */
function renderDashboard() {
  const ops = state.operatives.length;
  const deps = state.stations.length;
  const processed = state.stations.reduce((a, s) => a + (s.processed || 0), 0);
  const working = state.stations.filter((s) => s.status === 'working').length;

  $('#view-dashboard').innerHTML = `
    <div class="stat-grid">
      <div class="panel stat-card blue"><span class="s-ico">🪪</span><div class="s-glow"></div>
        <div class="s-label">Operatives</div><div class="s-val">${ops}</div></div>
      <div class="panel stat-card purple"><span class="s-ico">📁</span><div class="s-glow"></div>
        <div class="s-label">Deployments</div><div class="s-val">${deps}</div></div>
      <div class="panel stat-card green"><span class="s-ico">📤</span><div class="s-glow"></div>
        <div class="s-label">Files processed</div><div class="s-val">${processed}</div></div>
      <div class="panel stat-card ${working ? 'amber' : 'gray'}"><span class="s-ico">⚙️</span><div class="s-glow"></div>
        <div class="s-label">Now working</div><div class="s-val">${working}</div></div>
    </div>
    <div class="panel">
      <div class="panel-head"><h2><span class="hico">🪪</span> Meet your workforce</h2>
        <button class="btn btn-ghost btn-sm" onclick="goto('roster')">Full roster →</button></div>
      <div class="roster-grid">${state.operatives.slice(0, 4).map(opCard).join('')}</div>
    </div>
    <div class="panel">
      <div class="panel-head"><h2><span class="hico">⚡</span> Recent activity</h2>
        <button class="btn btn-ghost btn-sm" onclick="goto('feed')">Live feed →</button></div>
      <div id="deck-feed"><div class="feed-empty"><span class="fe-ico">⏳</span>Loading activity…</div></div>
    </div>`;
  renderDeckFeed();
}

async function renderDeckFeed() {
  const el = $('#deck-feed');
  if (!el || state.view !== 'dashboard') return;
  try {
    const evs = await api('/api/timeline?limit=6');
    el.innerHTML = evs.length
      ? `<ul class="feed">${evs.map(feedItem).join('')}</ul>`
      : '<div class="feed-empty"><span class="fe-ico">🌱</span>No activity yet — deploy an operative and drop a file.</div>';
  } catch { /* ignore */ }
}

/* ============================================================
   ROSTER (15.2)
   ============================================================ */
function opCard(o) {
  return `
    <div class="panel op-card" style="--op-color:${o.color};--op-glow:${hexA(o.color, .22)}">
      <div class="op-head">
        <span class="op-avatar size-lg bob" style="background:${hexA(o.color, .14)}">${avatarSVG(o.avatar)}</span>
        <div><div class="op-name">${esc(o.codename)}</div><div class="op-role">${esc(o.role)}</div></div>
      </div>
      <div class="op-tagline">${esc(o.tagline)}</div>
      <div class="op-skills">${o.skills.map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>
      <button class="btn btn-block" style="background:linear-gradient(135deg,${o.color},${shadeHex(o.color, -55)});color:#fff;box-shadow:0 6px 22px -6px ${hexA(o.color, .5)}" onclick="openDeploy('${o.id}')">Deploy ${o.codename} →</button>
    </div>`;
}

function renderRoster() {
  $('#view-roster').innerHTML = `
    <div class="roster-grid">${state.operatives.map(opCard).join('')}</div>`;
}

/* ============================================================
   DEPLOYMENTS (15.3)
   ============================================================ */
const capName = (k) => (k === 'lmstudio' ? 'LM Studio' : k.charAt(0).toUpperCase() + k.slice(1));

function renderStations() {
  const sts = state.stations;
  if (!sts.length) {
    $('#view-stations').innerHTML = `
      <div class="panel">
        <div class="empty-state">
          <span class="es-ico">📁</span>
          <h3>No deployments yet</h3>
          <p>Deploy an operative and they get a live folder pair. Anything you drop into <b>inbox/</b> is read, researched, and delivered as a finished report to <b>outbox/</b>.</p>
          <button class="btn btn-primary" onclick="openDeploy()">Deploy your first operative</button>
        </div>
      </div>`;
    return;
  }
  $('#view-stations').innerHTML = sts.map(stationCard).join('');
}

function stationCard(s) {
  const op = s.operative;
  const icon = op ? `<span class="op-avatar size-av bob" style="background:${hexA(op.color, .14)}">${avatarSVG(op.avatar)}</span>`
    : `<span class="op-avatar size-av" style="background:rgba(255,255,255,.05)"><svg viewBox="0 0 100 100"><rect width="100" height="100" fill="#14192a"/><text x="50" y="62" font-size="40" text-anchor="middle">🗂️</text></svg></span>`;
  const wrapped = s.status === 'working' ? `<div class="working-aura">${icon}</div>` : icon;
  return `
    <button class="station-card" onclick="goto('station','${s.id}')">
      ${wrapped}
      <div class="sc-body">
        <div class="sc-name">${esc(s.name || 'Station')}</div>
        <div class="sc-role">${op ? `${op.codename} · ${op.role}` : 'Unknown operative'}</div>
        <div class="sc-meta">
          <span class="chip">📥 ${s.inbox.length} inbox</span>
          <span class="chip">📤 ${s.outbox.length} delivered</span>
          <span class="chip">✅ ${s.processed || 0} processed</span>
        </div>
      </div>
      <div class="sc-right">
        <span class="pill status-${s.status}"><span class="pdot"></span>${STATUS_LABEL[s.status] || s.status}</span>
        <span class="sc-chev">›</span>
      </div>
    </button>`;
}

/* ============================================================
   STATION DETAIL (15.4)
   ============================================================ */
function renderStationDetail(id) {
  const st = state.stations.find((s) => s.id === id);
  if (!st) { $('#view-station').innerHTML = '<div class="panel"><p>Station not found.</p></div>'; return; }
  state.selStation = id;
  const op = st.operative;
  $('#view-title').textContent = st.name || 'Station';
  $('#view-sub').textContent = op ? `${op.codename} · ${op.role}` : '';

  $('#view-station').innerHTML = `
    <button class="back-link" onclick="goto('stations')">← All deployments</button>
    <div class="detail-grid">
      <div class="detail-left">
        <div class="panel op-banner">
          <span class="op-avatar size-lg bob" style="background:${op ? hexA(op.color, .14) : 'rgba(255,255,255,.05)'}">${op ? avatarSVG(op.avatar) : ''}</span>
          <div class="ob-info">
            <div class="ob-name">${esc(st.name || 'Station')}</div>
            <div class="ob-role">${op ? `${op.codename} — ${op.role}` : 'Unknown operative'}</div>
            <div class="ob-pills" id="ob-pills">
              <span class="pill status-${st.status}"><span class="pdot"></span>${STATUS_LABEL[st.status] || st.status}</span>
              <span class="chip">✅ ${st.processed || 0} processed</span>
            </div>
          </div>
        </div>
        ${st.instructions ? `
        <div class="panel">
          <div class="panel-head"><h2><span class="hico">📋</span> Standing instructions</h2></div>
          <div class="instr-box"><span class="i-label">Applied to every file</span>${esc(st.instructions)}</div>
        </div>` : ''}
        <div class="panel">
          <div class="panel-head"><h2><span class="hico">⬆️</span> Feed the station</h2>
            <span class="hint">drop · or type</span></div>
          <div class="dropzone" id="dropzone">
            <span class="dz-ico">⬆️</span>
            <div class="dz-main">Drop a file here or click to choose</div>
            <div class="dz-sub">${op ? esc(op.codename) : 'The operative'} reads it and writes a report to the outbox.</div>
            <input type="file" id="file-input" multiple hidden>
          </div>
          <div class="task-row">
            <input id="task-input" placeholder="e.g. Research the top 3 competitors of… and give me a brief" maxlength="500">
            <button class="btn btn-primary" id="run-btn">Run</button>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2><span class="hico">🖥️</span> Live work stream</h2>
            <span class="hint" id="stream-hint">SIM · ${op ? esc(op.codename) : ''}</span></div>
          <div class="stream waiting" id="stream">Waiting for a task… drop a file or run a task above.</div>
        </div>
      </div>
      <div class="detail-right">
        <div class="panel">
          <div class="panel-head"><h2><span class="hico">📁</span> Folders</h2></div>
          <div class="folder-grid">
            <div class="folder-box">
              <div class="fb-head">📥 Inbox <span class="fb-count" id="fb-in-count"></span></div>
              <ul class="fb-list" id="fb-in"></ul>
              <div class="folder-path">stations/${id}/inbox/</div>
            </div>
            <div class="folder-box">
              <div class="fb-head">📤 Outbox <span class="fb-count" id="fb-out-count"></span></div>
              <ul class="fb-list" id="fb-out"></ul>
              <div class="folder-path">stations/${id}/outbox/</div>
            </div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2><span class="hico">⚡</span> Station activity</h2></div>
          <div id="st-feed"><div class="feed-empty"><span class="fe-ico">⏳</span>Loading…</div></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2><span class="hico">🗑️</span> Danger zone</h2></div>
          <button class="btn btn-danger btn-block" id="decommission-btn">Decommission station</button>
        </div>
      </div>
    </div>`;

  // bind interactions
  const dz = $('#dropzone'), fi = $('#file-input');
  dz.addEventListener('click', () => fi.click());
  fi.addEventListener('change', () => { uploadFiles(id, fi.files); fi.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', (e) => { uploadFiles(id, e.dataTransfer.files); });

  const runBtn = $('#run-btn');
  runBtn.addEventListener('click', () => runTask(id));
  $('#task-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') runTask(id); });

  $('#decommission-btn').addEventListener('click', async () => {
    if (!confirm('Decommission this station and delete its folders?')) return;
    try {
      await api(`/api/stations/${id}`, { method: 'DELETE' });
      toast('Station decommissioned.', 'ok');
      await refreshStationsData();
      goto('stations');
    } catch (e) { toast('Failed: ' + e.message, 'err'); }
  });

  refreshStationChrome(id);
  renderStationFeed(id);
}

async function refreshStationChrome(id) {
  if (state.selStation !== id) return;
  let st = null;
  try { st = await api('/api/stations/' + id); } catch { return; }
  const idx = state.stations.findIndex((s) => s.id === id);
  if (idx >= 0) state.stations[idx] = st;

  const pills = $('#ob-pills');
  if (pills) pills.innerHTML = `
    <span class="pill status-${st.status}"><span class="pdot"></span>${STATUS_LABEL[st.status] || st.status}</span>
    <span class="chip">✅ ${st.processed || 0} processed</span>`;

  // folders
  const inEl = $('#fb-in'), outEl = $('#fb-out');
  if (inEl) {
    $('#fb-in-count').textContent = st.inbox.length;
    inEl.innerHTML = st.inbox.length
      ? st.inbox.map((f) => `<li><span class="fname">📥 ${esc(f)}</span></li>`).join('')
      : '<li class="fb-empty">Empty — drop a file anywhere.</li>';
  }
  if (outEl) {
    $('#fb-out-count').textContent = st.outbox.length;
    outEl.innerHTML = st.outbox.length
      ? st.outbox.map((f) => `<li><span class="fname">📤 ${esc(f)}</span> <a href="/api/stations/${id}/outbox/${encodeURIComponent(f)}" target="_blank" rel="noopener">Open ↗</a></li>`).join('')
      : '<li class="fb-empty">No deliverables yet.</li>';
  }

  // stream lifecycle
  const stream = $('#stream');
  if (stream && stream.classList.contains('waiting') && st.status === 'working') {
    startStream(id);
  }
}

async function renderStationFeed(id) {
  const el = $('#st-feed');
  if (!el || state.selStation !== id) return;
  try {
    const evs = await api('/api/timeline?limit=30');
    const mine = evs.filter((e) => e.stationId === id);
    el.innerHTML = mine.length
      ? `<ul class="feed">${mine.map(feedItem).join('')}</ul>`
      : '<div class="feed-empty"><span class="fe-ico">🌱</span>No activity for this station yet.</div>';
  } catch { /* ignore */ }
}

/* ---------- uploads + direct tasks ---------- */
async function uploadFiles(id, files) {
  for (const f of Array.from(files || [])) {
    const fd = new FormData();
    fd.append('file', f);
    try {
      const r = await api(`/api/stations/${id}/inbox`, { method: 'POST', body: fd });
      toast(`Delivered "${r.file}" to inbox — operative is on it.`, 'ok');
    } catch (e) {
      toast('Upload failed: ' + e.message, 'err');
    }
  }
  refreshStationChrome(id);
}

async function runTask(id) {
  const inp = $('#task-input');
  const task = (inp ? inp.value : '').trim();
  if (!task) { toast('Type a task first.', 'err'); return; }
  const btn = $('#run-btn');
  btn.disabled = true; btn.textContent = 'Working…';
  startStream(id);
  try {
    const r = await api(`/api/stations/${id}/run`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task })
    });
    // SSE should deliver the stream; fall back to the response text if not.
    if (!state.streamDone[id]) finishStream(id, r.text, r.mode);
  } catch (e) {
    toast('Task failed: ' + e.message, 'err');
    if (!state.streamDone[id]) finishStream(id, `> **Task failed** — ${e.message}`, 'sim-error');
  } finally {
    btn.disabled = false; btn.textContent = 'Run';
    if (inp) inp.value = '';
  }
}

/* ---------- stream rendering (14.8) ---------- */
function startStream(id) {
  if (state.selStation !== id) return;
  state.streamBuf[id] = '';
  state.streamDone[id] = false;
  const el = $('#stream');
  if (!el) return;
  el.classList.remove('waiting', 'md-out');
  el.innerHTML = '<span class="caret"></span>';
}

function appendToken(id, tk) {
  if (state.selStation !== id) return;
  state.streamBuf[id] = (state.streamBuf[id] || '') + tk;
  const el = $('#stream');
  if (!el) return;
  el.classList.remove('waiting', 'md-out');
  el.innerHTML = esc(state.streamBuf[id]) + '<span class="caret"></span>';
  el.scrollTop = el.scrollHeight;
}

function finishStream(id, text, mode) {
  if (state.selStation !== id) return;
  state.streamDone[id] = true;
  const el = $('#stream');
  if (!el) return;
  const hint = $('#stream-hint');
  if (hint) hint.textContent = (mode === 'live' ? 'LIVE' : 'SIM') + (mode === 'sim-error' ? '· fell back' : '') + ' · ' + (state.stations.find((s) => s.id === id)?.operative?.codename || '');
  el.classList.remove('waiting');
  el.classList.add('md-out');
  const simTag = (mode === 'sim' || mode === 'sim-error')
    ? `<div class="sim-tag">⚙ ${mode === 'sim-error' ? 'Live model failed — ' : ''}SIM mode · built-in brain
        <button onclick="goto('settings')">Add an API key →</button></div>`
    : '';
  el.innerHTML = md(text) + simTag;
  el.scrollTop = el.scrollHeight;
}

/* ============================================================
   FEED (15.5)
   ============================================================ */
function feedItem(ev) {
  const op = state.operatives.find((o) => o.id === ev.operativeId);
  const icon = op
    ? `<span class="op-avatar size-fic">${avatarSVG(op.avatar)}</span>`
    : `<span class="fi-emoji">${KIND_ICON[ev.kind] || '•'}</span>`;
  return `<li class="feed-item k-${ev.kind}">
    ${icon}
    <div class="fi-body">
      <div class="fi-text">${ev.text || ''}</div>
      <div class="fi-time">${timeAgo(ev.ts)}${ev.mode ? ` · ${esc(ev.mode)}` : ''}</div>
    </div>
  </li>`;
}

async function renderFeedView() {
  const el = $('#view-feed');
  el.innerHTML = '<div class="panel"><div class="panel-head"><h2><span class="hico">⚡</span> Everything, everywhere, in real time</h2></div><div id="full-feed"><div class="feed-empty"><span class="fe-ico">⏳</span>Loading…</div></div></div>';
  try {
    const evs = await api('/api/timeline?limit=60');
    $('#full-feed').innerHTML = evs.length
      ? `<ul class="feed">${evs.map(feedItem).join('')}</ul>`
      : '<div class="feed-empty"><span class="fe-ico">🌱</span>No activity yet — deploy an operative and drop a file.</div>';
  } catch { /* ignore */ }
}

/* ============================================================
   DEPLOY MODAL (Part 16)
   ============================================================ */
function openDeploy(preId) {
  const grid = $('#deploy-grid');
  grid.innerHTML = state.operatives.map((o) => `
    <button class="pick" style="--pick-c:${o.color}" data-op="${o.id}">
      <span class="op-avatar size-md bob" style="background:${hexA(o.color, .14)}">${avatarSVG(o.avatar)}</span>
      <div><div class="pk-name">${o.codename}</div><div class="pk-role">${esc(o.role)}</div></div>
    </button>`).join('');
  $$('.pick', grid).forEach((b) => b.addEventListener('click', () => pickOperative(b.dataset.op)));
  $('#modal').classList.add('open');
  if (preId) pickOperative(preId);
}

function showDeployGrid() {
  $('#deploy-config').classList.add('hidden');
  $('#deploy-grid').classList.remove('hidden');
}

function pickOperative(id) {
  const o = state.operatives.find((x) => x.id === id);
  if (!o) return;
  $('#deploy-grid').classList.add('hidden');
  const cfg = $('#deploy-config');
  cfg.classList.remove('hidden');
  cfg.style.setProperty('--pick-c', o.color);
  $('#dc-codename').textContent = o.codename;
  $('#dc-role').textContent = o.role;
  $('#dc-avatar').innerHTML = `<span class="op-avatar size-lg bob" style="background:${hexA(o.color, .14)}">${avatarSVG(o.avatar)}</span>`;
  $('#dc-name').value = `${o.role} Station`;
  $('#dc-instructions').value = defaultInstr(o);
  const btn = $('#dc-confirm');
  btn.textContent = `Deploy ${o.codename} →`;
  btn.dataset.op = id;
  $('#dc-name').focus();
}

function closeDeploy() {
  $('#modal').classList.remove('open');
}

async function doDeploy() {
  const btn = $('#dc-confirm');
  const operativeId = btn.dataset.op;
  if (!operativeId) return;
  const o = state.operatives.find((x) => x.id === operativeId);
  btn.disabled = true;
  btn.textContent = 'Deploying…';
  try {
    await api('/api/stations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operativeId, name: $('#dc-name').value.trim(), instructions: $('#dc-instructions').value.trim() })
    });
    toast(`${o.codename} deployed successfully`, 'ok');
    closeDeploy();
    await refreshStationsData();
    renderNavCount();
    goto('stations');
  } catch (e) {
    toast('Deploy failed: ' + e.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = `Deploy ${o ? o.codename : ''} →`;
  }
}

/* ============================================================
   SETTINGS (15.6)
   ============================================================ */
function renderSettings() {
  const s = state.status;
  $('#view-settings').innerHTML = `
    <div class="settings-grid">
      <div>
        <div class="panel">
          <div class="panel-head"><h2><span class="hico">🧠</span> Connect a real model</h2></div>
          <div class="brain-status-line">
            <span class="pill ${s.mode === 'live' ? 'status-done' : 'status-idle'}"><span class="pdot"></span>${s.mode === 'live' ? 'LIVE MODEL' : 'SIM MODE'}</span>
            <span class="bsl-text">${s.mode === 'live'
              ? `Connected · <b>${esc(s.model || 'default')}</b> via ${esc(s.provider)} · ${esc(s.keyHint || '')}`
              : 'No API key — running on the built-in simulator. Everything works, right now.'}</span>
          </div>
          <div class="form-field"><label>Provider preset</label>
            <div class="provider-row">
              ${Object.entries(PROVIDERS).map(([k, p]) =>
                `<button class="provider-btn ${s.provider === k ? 'active' : ''}" data-prov="${k}">${capName(k)}</button>`).join('')}
            </div>
          </div>
          <div class="form-field"><label>API key</label>
            <input id="set-key" type="password" placeholder="${s.hasKey ? esc(s.keyHint) + ' (stored — leave blank to keep)' : 'sk-… or any non-empty key for local providers'}" autocomplete="off">
            <div class="hint">Sent only to the base URL below — never anywhere else. Cleared key = back to SIM.</div>
          </div>
          <div class="form-field"><label>Provider</label><input id="set-provider" value="${esc(s.provider)}"></div>
          <div class="form-field"><label>Base URL</label><input id="set-base" value="${esc(s.baseUrl)}" placeholder="https://api.openai.com/v1">
            <div class="hint">Any OpenAI-compatible endpoint works — OpenAI, Groq, OpenRouter, Ollama, LM Studio…</div></div>
          <div class="form-field"><label>Model (global override — leave blank for each operative’s default)</label><input id="set-model" value="${esc(s.model || '')}" placeholder="${esc(s.model || 'gpt-4o-mini / llama3.1 / …')}"></div>
          <div class="form-actions">
            <button class="btn btn-primary" id="save-key">Save & activate</button>
            <button class="btn btn-ghost" id="sim-btn">Use SIM mode</button>
          </div>
        </div>
      </div>
      <div>
        <div class="panel">
          <div class="panel-head"><h2><span class="hico">🛠️</span> How the workforce works</h2></div>
          <ol class="tour">
            <li><span class="t-num">1</span><div><div class="t-title">Deploy an operative</div><div class="t-body">Pick a specialist from the roster — each has a role, a personality, and a folder pair.</div></div></li>
            <li><span class="t-num">2</span><div><div class="t-title">Drop any file into their inbox</div><div class="t-body">Drag it into the station panel, or just copy it into the station’s inbox folder.</div></div></li>
            <li><span class="t-num">3</span><div><div class="t-title">They read, research, and execute</div><div class="t-body">The operative ingests the file and applies your standing instructions. Watch them think, live.</div></div></li>
            <li><span class="t-num">4</span><div><div class="t-title">The report lands in the outbox</div><div class="t-body">A finished Markdown deliverable — named, timestamped, ready to open or copy.</div></div></li>
            <li><span class="t-num">5</span><div><div class="t-title">SIM now, LIVE when you want</div><div class="t-body">Zero keys runs on the built-in simulator. Add an OpenAI-compatible key above for real, cited, streaming output.</div></div></li>
          </ol>
        </div>
        <div class="panel">
          <div class="panel-head"><h2><span class="hico">🔒</span> Privacy</h2></div>
          <div class="t-body" style="color:var(--txt-dim);font-size:12.5px;line-height:1.6">
            Everything runs on this machine. Your key is stored in <code style="font-family:var(--mono);font-size:11.5px;background:rgba(255,255,255,.08);padding:1px 6px;border-radius:6px">config.json</code> and is sent <b>only</b> to the base URL you configure. No telemetry, no analytics, no third-party calls.
          </div>
        </div>
      </div>
    </div>`;

  $$('.provider-btn').forEach((b) => b.addEventListener('click', () => {
    $$('.provider-btn').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    const p = PROVIDERS[b.dataset.prov];
    $('#set-provider').value = b.dataset.prov;
    $('#set-base').value = p.baseUrl;
    $('#set-model').value = p.model;
  }));

  $('#save-key').addEventListener('click', async () => {
    const key = $('#set-key').value.trim();
    const body = {
      provider: $('#set-provider').value.trim() || 'openai',
      baseUrl: $('#set-base').value.trim(),
      model: $('#set-model').value.trim() || null
    };
    // Blank + key already stored → keep it. Blank + no key → stay/return to SIM.
    if (key) body.apiKey = key;
    else if (!state.status.hasKey) body.apiKey = null;
    try {
      const st = await api('/api/key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      state.status = st;
      renderBrain();
      toast(`Brain updated — ${st.mode === 'live' ? 'LIVE' : 'SIM'} mode`, 'ok');
      renderSettings();
    } catch (e) { toast('Failed to save: ' + e.message, 'err'); }
  });

  $('#sim-btn').addEventListener('click', async () => {
    try {
      const st = await api('/api/key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: null }) });
      state.status = st;
      renderBrain();
      toast('Switched to SIM mode', 'ok');
      renderSettings();
    } catch (e) { toast('Failed: ' + e.message, 'err'); }
  });
}

/* ============================================================
   SSE CLIENT (14.7 / Part 11)
   ============================================================ */
function connectSSE() {
  let es = null;
  const open = () => {
    es = new EventSource('/api/events');
    es.onopen = () => { state.sseOk = true; };
    es.onmessage = (ev) => {
      state.sseOk = true;
      let d;
      try { d = JSON.parse(ev.data); } catch { return; }
      handleSSE(d);
    };
    es.onerror = () => {
      // EventSource auto-retries; guard against storms by closing + reopening.
      try { es.close(); } catch { /* noop */ }
      state.sseOk = false;
      setTimeout(open, 2500);
    };
  };
  open();
}

function handleSSE(d) {
  const t = d.type;
  if (t === 'station:token') {
    appendToken(d.stationId, d.token);
  } else if (t === 'station:status') {
    if (state.selStation === d.stationId) refreshStationChrome(d.stationId);
    if (d.status === 'working' && state.selStation === d.stationId) {
      const el = $('#stream');
      if (el && el.classList.contains('waiting')) startStream(d.stationId);
    }
    if ((d.status === 'done' || d.status === 'idle')) refreshStationsData().then(() => {
      renderNavCount();
      if (state.view === 'dashboard') renderDashboard();
      if (state.view === 'stations') renderStations();
    });
  } else if (t === 'station:complete') {
    finishStream(d.stationId, d.text, d.mode);
    refreshStationsData().then(() => {
      renderNavCount();
      if (state.view === 'dashboard') renderDashboard();
      if (state.view === 'stations') renderStations();
    });
  } else if (t === 'activity') {
    if (state.view === 'feed') renderFeedView();
    else if (state.view === 'dashboard') renderDeckFeed();
    if (state.selStation === d.stationId) renderStationFeed(d.stationId);
  }
}

/* expose to inline onclick handlers */
window.goto = goto;
window.openDeploy = openDeploy;

document.addEventListener('DOMContentLoaded', init);
