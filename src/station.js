'use strict';
/*
 * OPERATIVE — The Station Engine
 * - Polling watcher (1.5s) that detects new inbox files → processFile (400ms debounce)
 * - In-memory event bus → SSE fan-out
 * - The Core Loop: pickup → brain streams → deliverable written to outbox/
 */
const fs = require('fs');
const path = require('path');
const store = require('./store');
const llm = require('./llm');
const { operative } = require('./operatives');

/* ---------------- event bus (Part 9.1) ---------------- */

const listeners = new Set();

function emit(type, payload) {
  const json = JSON.stringify(Object.assign({ type, ts: Date.now() }, payload));
  for (const fn of listeners) {
    try { fn(json); } catch { /* a dead listener must never break the loop */ }
  }
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/* ---------------- state ---------------- */

const seen = new Map();      // stationId -> Set<filename>  (dedup, seeded at boot)
const inflight = new Map();  // stationId -> count of active runs (status guard)
let timer = null;

/* ---------------- file helpers (Part 9.3/9.4) ---------------- */

const TEXT_EXT = new Set([
  '.txt', '.md', '.markdown', '.csv', '.json', '.js', '.ts', '.tsx', '.jsx',
  '.py', '.html', '.htm', '.css', '.scss', '.xml', '.log', '.yaml', '.yml', '.rst',
  '.java', '.c', '.cc', '.cpp', '.h', '.hpp', '.go', '.rs', '.rb', '.php', '.sh', '.sql',
  '.env', '.toml', '.ini', '.vue', '.svelte'
]);

function listInboxFiles(stationId) {
  const dir = store.inboxDir(stationId);
  try {
    return fs.readdirSync(dir).filter((f) => !f.startsWith('.'));
  } catch {
    return [];
  }
}

function readText(filePath, codename) {
  const ext = path.extname(filePath).toLowerCase();
  if (TEXT_EXT.has(ext)) {
    try {
      return fs.readFileSync(filePath, 'utf8').slice(0, 12000);
    } catch (err) {
      return `[Could not read file: ${err.message}]`;
    }
  }
  return `[Binary or non-text file: ${path.basename(filePath)}. ${codename} notes it was received but cannot parse contents directly — summarizing the task/instructions instead.]`;
}

/* ---------------- verbs (Part 9.6) ---------------- */

const VERBS = {
  atlas: 'researching', nova: 'analyzing', orion: 'drafting', sage: 'strategizing',
  cipher: 'reviewing', scout: 'investigating', pixel: 'conceiving', vesper: 'summarizing'
};
const verbFor = (id) => VERBS[id] || 'working';

/* ---------------- the core loop (Part 9.5) ---------------- */

function isoStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

async function processFile(stationId, fileName) {
  const station = store.getStation(stationId);
  const op = station ? operative(station.operativeId) : null;
  if (!station || !op) return;

  const context = readText(path.join(store.inboxDir(stationId), fileName), op.codename);
  const task = station.instructions.trim()
    ? station.instructions
    : `Research and act on the contents of "${fileName}" as ${op.codename} (${op.role}).`;

  // mark working
  inflight.set(stationId, (inflight.get(stationId) || 0) + 1);
  store.updateStation(stationId, { status: 'working', lastRun: Date.now() });
  emit('station:status', { stationId, status: 'working', file: fileName });
  emit('activity', { stationId, operativeId: op.id, kind: 'pickup', text: `${op.codename} picked up "${fileName}" and started ${verbFor(op.id)} it.` });
  store.addTimelineEvent({ id: 'tl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ts: Date.now(), stationId, operativeId: op.id, kind: 'pickup', text: `${op.codename} picked up "${fileName}" and started ${verbFor(op.id)} it.` });

  // brain
  let buffer = '';
  const result = await llm.run(op.id, task, context, {
    onToken: (tk) => { buffer += tk; emit('station:token', { stationId, token: tk }); }
  });

  // write deliverable
  const stamp = isoStamp();
  const base = path.basename(fileName, path.extname(fileName));
  const outName = `${base}__by_${op.codename}_${stamp}.md`;
  const header = `<!-- OPERATIVE | ${op.codename} (${op.role}) | mode: ${result.mode} -->\n<!-- source: ${fileName} | generated: ${new Date().toISOString()} -->\n\n`;
  try {
    fs.writeFileSync(path.join(store.outboxDir(stationId), outName), header + result.text);
  } catch (err) {
    return finishRun(stationId, 'error', op, fileName, `Failed to write deliverable: ${err.message}`);
  }

  const n = (inflight.get(stationId) || 1) - 1;
  if (n <= 0) {
    inflight.delete(stationId);
    store.updateStation(stationId, { status: 'done', lastRun: Date.now(), lastOutput: outName, processed: (station.processed || 0) + 1 });
  } else {
    inflight.set(stationId, n);
    store.updateStation(stationId, { lastRun: Date.now(), lastOutput: outName, processed: (station.processed || 0) + 1 });
  }

  emit('station:status', { stationId, status: n <= 0 ? 'done' : 'working', file: fileName, output: outName, mode: result.mode });
  emit('station:complete', { stationId, output: outName, text: result.text, mode: result.mode });
  emit('activity', { stationId, operativeId: op.id, kind: 'done', text: `${op.codename} delivered "${outName}" to the outbox.`, mode: result.mode });
  store.addTimelineEvent({ id: 'tl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ts: Date.now(), stationId, operativeId: op.id, kind: 'done', text: `${op.codename} delivered "${outName}" to the outbox.`, mode: result.mode });

  if (result.error) {
    emit('activity', { stationId, operativeId: op.id, kind: 'warn', text: `⚠ Live model failed (${result.error}); fell back to SIM.` });
    store.addTimelineEvent({ id: 'tl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ts: Date.now(), stationId, operativeId: op.id, kind: 'warn', text: `⚠ Live model failed (${result.error}); fell back to SIM.` });
  }
}

function finishRun(stationId, status, op, fileLabel, errText) {
  const n = (inflight.get(stationId) || 1) - 1;
  if (n <= 0) inflight.delete(stationId); else inflight.set(stationId, n);
  store.updateStation(stationId, { status });
  emit('station:status', { stationId, status, file: fileLabel, error: errText });
  emit('activity', { stationId, operativeId: op ? op.id : undefined, kind: 'error', text: `${op ? op.codename : 'Operative'} hit an error: ${errText}` });
  store.addTimelineEvent({ id: 'tl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ts: Date.now(), stationId, operativeId: op ? op.id : undefined, kind: 'error', text: `${op ? op.codename : 'Operative'} hit an error: ${errText}` });
}

/* ---------------- direct task (Part 9.7) ---------------- */

async function runOnce(stationId, task) {
  const station = store.getStation(stationId);
  const op = station ? operative(station.operativeId) : null;
  if (!station || !op) return { ok: false, error: 'Station not found' };

  inflight.set(stationId, (inflight.get(stationId) || 0) + 1);
  store.updateStation(stationId, { status: 'working', lastRun: Date.now() });
  emit('station:status', { stationId, status: 'working', task: true });
  emit('activity', { stationId, operativeId: op.id, kind: 'pickup', text: `${op.codename} started a direct task.` });
  store.addTimelineEvent({ id: 'tl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ts: Date.now(), stationId, operativeId: op.id, kind: 'pickup', text: `${op.codename} started a direct task.` });

  let buffer = '';
  const result = await llm.run(op.id, task, '', {
    onToken: (tk) => { buffer += tk; emit('station:token', { stationId, token: tk }); }
  });

  const n = (inflight.get(stationId) || 1) - 1;
  if (n <= 0) {
    inflight.delete(stationId);
    store.updateStation(stationId, { status: 'done', lastRun: Date.now(), processed: (station.processed || 0) + 1 });
  } else {
    inflight.set(stationId, n);
    store.updateStation(stationId, { lastRun: Date.now(), processed: (station.processed || 0) + 1 });
  }

  // Direct tasks stream into the UI only — no outbox file.
  emit('station:status', { stationId, status: n <= 0 ? 'done' : 'working', task: true, mode: result.mode });
  emit('station:complete', { stationId, text: result.text, mode: result.mode });
  emit('activity', { stationId, operativeId: op.id, kind: 'done', text: `${op.codename} finished the direct task.`, mode: result.mode });
  store.addTimelineEvent({ id: 'tl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ts: Date.now(), stationId, operativeId: op.id, kind: 'done', text: `${op.codename} finished the direct task.`, mode: result.mode });

  if (result.error) {
    emit('activity', { stationId, operativeId: op.id, kind: 'warn', text: `⚠ Live model failed (${result.error}); fell back to SIM.` });
    store.addTimelineEvent({ id: 'tl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ts: Date.now(), stationId, operativeId: op.id, kind: 'warn', text: `⚠ Live model failed (${result.error}); fell back to SIM.` });
  }

  return { ok: true, mode: result.mode, text: result.text };
}

/* ---------------- watcher (Part 9.8) ---------------- */

function startWatcher(intervalMs = 1500) {
  if (timer) return; // idempotent
  for (const s of store.listStations()) {
    seen.set(s.id, new Set(listInboxFiles(s.id)));
  }
  timer = setInterval(() => {
    for (const s of store.listStations()) {
      const known = seen.get(s.id) || new Set();
      for (const f of listInboxFiles(s.id)) {
        if (!known.has(f)) {
          known.add(f);
          setTimeout(() => processFile(s.id, f), 400);
        }
      }
      seen.set(s.id, known);
    }
  }, intervalMs);
  if (timer.unref) timer.unref(); // don't keep the process alive on its own
}

module.exports = {
  startWatcher, subscribe, emit, processFile, runOnce, listInboxFiles, readText
};
