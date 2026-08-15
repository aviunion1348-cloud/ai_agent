'use strict';
/*
 * OPERATIVE — HTTP layer
 * One Express process serves: static SPA assets, the REST API, and the SSE
 * stream. No other runtime dependencies. Binds 0.0.0.0 on PORT (default 3000).
 */
const express = require('express');
const path = require('path');
const fs = require('fs');

const store = require('./src/store');
const station = require('./src/station');
const llm = require('./src/llm');
const { OPERATIVES, publicOperative, operative } = require('./src/operatives');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname, 'public')));

store.ensureDirs();

/* ------------------------------------------------------------------ */
/* REST API (Part 10)                                                  */
/* ------------------------------------------------------------------ */

// 10.1
app.get('/api/operatives', (req, res) => {
  res.json(OPERATIVES.map(publicOperative));
});

// 10.2
app.get('/api/status', (req, res) => {
  res.json(llm.getStatus());
});

// 10.3
app.post('/api/key', (req, res) => {
  const { apiKey, provider, baseUrl, model } = req.body || {};
  if (apiKey === undefined) return res.status(400).json({ error: 'apiKey is required (pass null to clear)' });
  try {
    const status = llm.saveConfig({
      apiKey: apiKey === null ? null : String(apiKey),
      provider: provider || undefined,
      baseUrl: baseUrl || undefined,
      model: model || undefined
    });
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 10.4
app.post('/api/stations', (req, res) => {
  const { operativeId, name, instructions } = req.body || {};
  if (!operativeId) return res.status(400).json({ error: 'operativeId is required' });
  if (!operative(operativeId)) return res.status(404).json({ error: `Unknown operative: ${operativeId}` });
  const st = store.createStation({ operativeId, name: String(name || ''), instructions: String(instructions || '') });
  station.emit('activity', { stationId: st.id, operativeId, kind: 'deploy', text: `${operative(operativeId).codename} deployed to "${st.name || 'Station'}" — inbox & outbox folders are live.` });
  store.addTimelineEvent({ id: 'tl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ts: Date.now(), stationId: st.id, operativeId, kind: 'deploy', text: `${operative(operativeId).codename} deployed to "${st.name || 'Station'}" — inbox & outbox folders are live.` });
  res.json(st);
});

// 10.5
app.get('/api/stations', (req, res) => {
  const list = store.listStations()
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(enrich);
  res.json(list);
});

// 10.6
app.get('/api/stations/:id', (req, res) => {
  const st = store.getStation(req.params.id);
  if (!st) return res.status(404).json({ error: 'Station not found' });
  res.json(enrich(st));
});

// 10.7
app.patch('/api/stations/:id', (req, res) => {
  const st = store.getStation(req.params.id);
  if (!st) return res.status(404).json({ error: 'Station not found' });
  const patch = {};
  if (typeof req.body.name === 'string') patch.name = req.body.name;
  if (typeof req.body.instructions === 'string') patch.instructions = req.body.instructions;
  store.updateStation(st.id, patch);
  res.json(enrich(store.getStation(st.id)));
});

// 10.8
app.delete('/api/stations/:id', (req, res) => {
  const ok = store.deleteStation(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Station not found' });
  station.emit('activity', { stationId: req.params.id, kind: 'deploy', text: 'A station was decommissioned — folders removed.' });
  res.json({ ok: true });
});

// 10.9 — inbox upload (multipart OR json)
app.post('/api/stations/:id/inbox', async (req, res) => {
  const id = req.params.id;
  if (!store.getStation(id)) return res.status(404).json({ error: 'Station not found' });

  const ctype = String(req.headers['content-type'] || '');
  try {
    if (ctype.startsWith('multipart/form-data')) {
      const raw = await readRaw(req);
      const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(ctype);
      if (!boundary) return res.status(400).json({ error: 'Missing multipart boundary' });
      const parts = parseMultipart(raw, boundary[1] || boundary[2]);
      if (!parts || !parts.length) return res.status(400).json({ error: 'Malformed multipart body — expected a "file" part' });
      // S6: basename each filename — never write outside inbox/
      const names = parts.map((p) => {
        const fileName = path.basename(p.filename);
        fs.writeFileSync(path.join(store.inboxDir(id), fileName), p.data);
        return fileName;
      });
      return res.json({ ok: true, file: names[0], files: names, note: 'delivered to inbox — operative will pick it up automatically.' });
    }
    // JSON fallback: {filename?, content}
    const { filename, content } = req.body || {};
    if (typeof content !== 'string') return res.status(400).json({ error: 'content (string) is required' });
    const fileName = path.basename(filename || `note-${Date.now()}.txt`);
    fs.writeFileSync(path.join(store.inboxDir(id), fileName), content);
    res.json({ ok: true, file: fileName, note: 'delivered to inbox — operative will pick it up automatically.' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 10.10 — direct task
app.post('/api/stations/:id/run', async (req, res) => {
  const id = req.params.id;
  if (!store.getStation(id)) return res.status(404).json({ error: 'Station not found' });
  const task = String((req.body || {}).task || '');
  try {
    const r = await station.runOnce(id, task);
    res.json(r.ok ? { ok: true, mode: r.mode, text: r.text } : r);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 10.11 — outbox file (basename guards traversal, S4)
app.get('/api/stations/:id/outbox/:file', (req, res) => {
  const file = path.basename(req.params.file);
  const full = path.join(store.outboxDir(req.params.id), file);
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'File not found' });
  res.type('text/markdown').send(fs.readFileSync(full, 'utf8'));
});

// 10.12
app.get('/api/timeline', (req, res) => {
  res.json(store.getTimeline(req.query.limit));
});

/* ------------------------------------------------------------------ */
/* SSE (Part 11)                                                       */
/* ------------------------------------------------------------------ */

app.get('/api/events', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders();
  res.write(': connected\n\n');
  const unsub = station.subscribe((json) => res.write(`data: ${json}\n\n`));
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  req.on('close', () => { clearInterval(ping); unsub(); try { res.end(); } catch { /* already closed */ } });
});

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function enrich(st) {
  const op = operative(st.operativeId);
  let inbox = [], outbox = [];
  try { inbox = fs.readdirSync(store.inboxDir(st.id)).filter((f) => !f.startsWith('.')); } catch { /* missing dir */ }
  try { outbox = fs.readdirSync(store.outboxDir(st.id)).filter((f) => !f.startsWith('.')); } catch { /* missing dir */ }
  return Object.assign({}, st, {
    operative: op ? publicOperative(op) : null,
    inbox,
    outbox
  });
}

function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Zero-dependency multipart parser (Part 12). Returns [{filename, data}, …] or null. */
function parseMultipart(buffer, boundary) {
  const sep = Buffer.from('--' + boundary);
  const idx = [];
  let i = buffer.indexOf(sep);
  while (i !== -1) { idx.push(i); i = buffer.indexOf(sep, i + sep.length); }
  const parts = [];
  for (let k = 0; k < idx.length - 1; k++) {
    let start = idx[k] + sep.length;
    const end = idx[k + 1];
    if (buffer[start] === 13 && buffer[start + 1] === 10) start += 2;
    const seg = buffer.slice(start, end);
    const hEnd = seg.indexOf('\r\n\r\n');
    if (hEnd === -1) continue;
    const headerStr = seg.slice(0, hEnd).toString('utf8');
    const m = /filename="([^"]+)"/.exec(headerStr);
    if (m) {
      let data = seg.slice(hEnd + 4);
      if (data.length >= 2 && data[data.length - 2] === 13 && data[data.length - 1] === 10) data = data.slice(0, -2);
      parts.push({ filename: m[1], data });
    }
  }
  return parts.length ? parts : null;
}

/* error shape */
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({ error: err.message || 'Internal error' });
});

/* ------------------------------------------------------------------ */
/* boot (Part 10.15)                                                   */
/* ------------------------------------------------------------------ */

const server = app.listen(PORT, HOST, () => {
  const st = llm.getStatus();
  const line = '─'.repeat(37);
  console.log(`\nOPERATIVE — Deployable AI Workforce`);
  console.log(line);
  console.log(`Dashboard: http://localhost:${PORT}`);
  console.log(`Brain mode: ${st.mode === 'live' ? `LIVE (${st.model || 'default'} via ${st.provider})` : 'SIM — add an API key in Settings to go live'}`);
  console.log(`Operatives: ${OPERATIVES.length} on the roster`);
  console.log(`Stations: ${store.listStations().length} deployed`);
  console.log(line + '\n');
  station.startWatcher();
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 800).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
