'use strict';
/*
 * OPERATIVE — Store
 * Persists stations + timeline in state.json; manages the stations/<id>/
 * folder pairs (inbox/ + outbox/). Pure synchronous fs — the whole app is
 * single-process and low-volume, so simplicity wins.
 */
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..', 'stations');
const STATE_FILE = path.join(__dirname, '..', 'state.json');
const TIMELINE_CAP = 200;

let state = null;
function load() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return {
      stations: parsed.stations || {},
      timeline: parsed.timeline || []
    };
  } catch {
    return { stations: {}, timeline: [] };
  }
}
function save() {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function ensureDirs() {
  fs.mkdirSync(ROOT_DIR, { recursive: true });
}
function ensureStationDirs(id) {
  fs.mkdirSync(path.join(ROOT_DIR, id, 'inbox'), { recursive: true });
  fs.mkdirSync(path.join(ROOT_DIR, id, 'outbox'), { recursive: true });
}

const inboxDir = (id) => path.join(ROOT_DIR, id, 'inbox');
const outboxDir = (id) => path.join(ROOT_DIR, id, 'outbox');
const stationRoot = (id) => path.join(ROOT_DIR, id);

function createStation({ operativeId, name, instructions }) {
  if (!state) { state = load(); ensureDirs(); }
  const id = 'st-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  ensureStationDirs(id);
  state.stations[id] = {
    id,
    operativeId,
    name: name || 'Station',
    instructions: instructions || '',
    createdAt: Date.now(),
    status: 'idle',
    lastRun: null,
    lastOutput: null,
    processed: 0
  };
  save();
  return state.stations[id];
}

function getStation(id) {
  return (state && state.stations[id]) || null;
}

function listStations() {
  if (!state) { state = load(); }
  return Object.values(state.stations);
}

/** Whitelisted patch — status/counters are engine-owned, name/instructions are user-owned. */
function updateStation(id, patch) {
  const s = getStation(id);
  if (!s) return null;
  const allowed = ['name', 'instructions', 'status', 'lastRun', 'lastOutput', 'processed'];
  for (const k of allowed) {
    if (k in patch) s[k] = patch[k];
  }
  save();
  return s;
}

function deleteStation(id) {
  if (!getStation(id)) return false;
  try { fs.rmSync(stationRoot(id), { recursive: true, force: true }); } catch { /* best-effort */ }
  delete state.stations[id];
  save();
  return true;
}

/* ---------------- timeline ---------------- */

function addTimelineEvent(ev) {
  if (!state) { state = load(); ensureDirs(); }
  state.timeline.push(ev);
  if (state.timeline.length > TIMELINE_CAP) {
    state.timeline = state.timeline.slice(-TIMELINE_CAP);
  }
  save();
}

/** Newest first. */
function getTimeline(limit) {
  if (!state) { state = load(); }
  const n = Math.min(Number(limit) || 60, state.timeline.length);
  return state.timeline.slice(-n).reverse();
}

module.exports = {
  ensureDirs, ensureStationDirs,
  inboxDir, outboxDir, stationRoot,
  createStation, getStation, listStations, updateStation, deleteStation,
  addTimelineEvent, getTimeline
};
