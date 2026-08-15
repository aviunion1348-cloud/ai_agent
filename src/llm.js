'use strict';
/*
 * OPERATIVE — The Brain Engine
 * Two modes:
 *   LIVE — calls any OpenAI-compatible /chat/completions endpoint, streams tokens.
 *   SIM  — built-in offline brain. Content-aware: extracts keywords from the
 *          attached file/task and weaves them into an in-character report.
 * run() NEVER rejects. Live failures degrade to SIM with mode 'sim-error'.
 */
const fs = require('fs');
const path = require('path');
const { OPERATIVES, operative } = require('./operatives');

const CONFIG_PATH = path.join(__dirname, '..', 'config.json');
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

/* ------------------------------------------------------------------ */
/* Config / status                                                     */
/* ------------------------------------------------------------------ */

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveConfig(partial) {
  const cfg = loadConfig();
  const next = Object.assign({}, cfg, partial);
  if (partial.apiKey === null || partial.apiKey === '') delete next.apiKey;
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2));
  return getStatus();
}

function maskKey(k) {
  if (!k) return null;
  const s = String(k);
  if (s.length <= 8) return s.slice(0, 2) + '••••••••';
  return s.slice(0, 4) + '••••••••' + s.slice(-4);
}

function getStatus() {
  const cfg = loadConfig();
  const hasKey = !!(cfg.apiKey && String(cfg.apiKey).length > 8);
  return {
    mode: hasKey ? 'live' : 'sim',
    provider: cfg.provider || 'openai',
    baseUrl: cfg.baseUrl || DEFAULT_BASE_URL,
    model: cfg.model || null,
    hasKey,
    keyHint: maskKey(cfg.apiKey)
  };
}

/* ------------------------------------------------------------------ */
/* SIM keyword extraction (Part 8.8)                                   */
/* ------------------------------------------------------------------ */

const STOP = new Set((
  'the a an and or of to in for is are was were be been being am i you he she it we they ' +
  'this that these those there here my your his her its our their me him us them ' +
  'with without from by as at on into onto over under about against between through during ' +
  'before after above below up down out off again further then once ' +
  'too very so if but not no nor do does did done has have had having can could should would ' +
  'will shall may might must shall what which who whom whose when where why how all any both ' +
  'each few more most other some such only own same than s t just also because until while ' +
  'like dont cant wont lets isnt arent wasnt werent doesnt didnt couldnt wouldnt shouldnt ' +
  'its youre theyre weve youve theyve id wed youd theyd well hell shell theres heres ' +
  'please thank yes no ok okay now ever never always often sometimes maybe perhaps ' +
  'becoming opening rising network standard brands across along among within every another ' +
  'first last next much many still even though things thing something anything nothing ' +
  'everything going getting make made take taken want need know think say said new old ' +
  'good great big small high low long short day days time times year years way ways work ' +
  'works working back right left two three four five per also already going really ' +
  'however therefore although since unless while whether whatever whoever plenty quite ' +
  'file files content contents note notes attached received cannot parse directly instead ' +
  'summarizing operating research action task tasks instruction instructions text input ' +
  'material materials document documents report reports information source sources read reading '
).split(/\s+/));

function keywords(text, n) {
  const clean = String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const freq = new Map();
  for (const w of clean.split(/\s+/)) {
    if (w.length > 3 && !STOP.has(w) && !/^\d+$/.test(w)) freq.set(w, (freq.get(w) || 0) + 1);
  }
  // tie-break: count desc → length desc (distinctive terms surface first) → alpha
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || (a[0] < b[0] ? -1 : 1))
    .slice(0, n)
    .map((e) => e[0]);
}

function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const FALLBACK_LEXICON = ['the key signals', 'the underlying pattern', 'the most material finding', 'the remaining unknowns', 'the likely trajectory'];

function lexFor(op) {
  return (op && op.simLexicon) || FALLBACK_LEXICON;
}

/* ------------------------------------------------------------------ */
/* SIM report builder (Part 8.7)                                       */
/* ------------------------------------------------------------------ */

function truncate(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
}

function buildSimReport(op, task, contextText) {
  const lex = lexFor(op);
  const hasCtx = !!(contextText && contextText.trim());
  // G9: surface the ATTACHED CONTENT's own terms — extract from context only,
  // never from the generic task boilerplate / filenames.
  const kws = keywords(hasCtx ? contextText : task, 5);
  const kwTop = kws.length ? kws.slice(0, 3).map(cap).join(' · ') : 'the material provided';
  const kw = [0, 1, 2, 3, 4].map((i) => (kws[i] ? cap(kws[i]) : kws[0] ? cap(kws[0]) : 'the material provided'));
  const kw4 = kws[3] || kws[0] || 'the material provided';
  const subject = truncate((task || contextText || 'No task provided').trim(), 130);
  const wordCount = hasCtx ? contextText.trim().split(/\s+/).length : 0;
  const ctxNote = hasCtx
    ? `Synthesized from ${wordCount} words of attached input. Key terms surfaced: ${kwTop}.`
    : 'No usable text in the attached input — operating on the task prompt directly.';
  const q = (s) => `“${s}”`; // quoted frame keeps every lexicon phrase grammar-safe

  const lines = [];
  lines.push(`# ${op.codename} — ${op.role} · Field Report`);
  lines.push('');
  lines.push(`> **Mission:** ${subject}`);
  lines.push(`> ${ctxNote}`);
  lines.push('');
  lines.push('## TL;DR');
  lines.push(
    `Across **${kwTop}**, the strongest signal runs through ${q(lex[0])}, while ${q(lex[2])} deserves a second look before any decision. ` +
    `The material supports a focused set of next moves: **${kw[0]}** is the headline, **${kw[1]}** carries the most follow-on weight, and **${kw[2]}** is where the upside (or exposure) is hiding.`
  );
  lines.push('');
  lines.push('## Findings');
  lines.push(`1. **${kw[0]}** — The material leans on ${q(lex[0])} here; treat this as the anchor of the file, but verify it before it becomes a headline.`);
  lines.push(`2. **${kw[1]}** — ${q(lex[1])} appears around this thread; it is worth isolating from the noise because it changes how the rest should be read.`);
  lines.push(`3. **${kw[2]}** — The least foregrounded item, yet ${q(lex[2])} suggests it is a sleeper: low current emphasis, high potential impact.`);
  lines.push('');
  lines.push('## Analysis');
  lines.push(
    `The tension runs between **${kw[0]}** and ${q(lex[4])}: what the material states plainly today may not hold under a different lens. ` +
    `The main risk is ${q(lex[3])} — ignored, it quietly invalidates the straightforward reading. ` +
    `${q(lex[1])} keeps the conclusion honest: confident-but-provisional, not certainty. A secondary thread worth tracking: **${kw4}**.`
  );
  lines.push('');
  lines.push('## Risk & Caveats');
  lines.push(
    `- ${cap(lex[3])} is the flag to watch; mitigate by cross-checking **${kw[1]}** against fresh sources.\n` +
    `- Confidence: moderate-to-high within the bounds of what was attached; anything beyond it is inference, not evidence.\n` +
    `- This run used the built-in SIM brain — output reflects the attached material only, with no live web access.`
  );
  lines.push('');
  lines.push('## Recommended Next Step');
  lines.push(
    `Pursue **${kw[2]}** first: the highest-leverage thread relative to its current coverage. ` +
    `Validate the decision against ${q(lex[4])} before committing, then re-run this station with fresh input to tighten the picture.`
  );
  lines.push('');
  lines.push('---');
  lines.push(`Generated by ${op.codename} (${op.role}) · OPERATIVE Workforce Platform · SIM mode`);
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* LIVE completion (Part 8.3)                                          */
/* ------------------------------------------------------------------ */

function buildUserPrompt(op, task, contextText) {
  let p = `TASK:\n${task}\n`;
  if (contextText && contextText.trim()) {
    p += `\nATTACHED CONTEXT (from file(s) in the inbox):\n"""\n${String(contextText).slice(0, 12000)}\n"""\n`;
  }
  p += `\nOperate as ${op.codename} (${op.role}). Deliver your best work in Markdown now.`;
  return p;
}

async function liveComplete(op, task, contextText, opts) {
  const cfg = loadConfig();
  const baseUrl = (cfg.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const model = cfg.model || op.baseModel || 'gpt-4o-mini';
  const url = `${baseUrl}/chat/completions`;
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` };
  if (cfg.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://operative.local';
    headers['X-Title'] = 'OPERATIVE — Deployable AI Workforce';
  }
  const body = {
    model,
    messages: [
      { role: 'system', content: op.systemPrompt + "\n\nYou are operating inside OPERATIVE, a deployable AI workforce platform. Respond in clean Markdown." },
      { role: 'user', content: buildUserPrompt(op, task, contextText) }
    ],
    temperature: 0.6,
    stream: !!opts.onToken
  };
  const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`API error ${resp.status}: ${String(text).slice(0, 200)}`);
  }
  if (!opts.onToken) {
    const j = await resp.json();
    return j.choices[0].message.content;
  }
  // Streaming: read SSE lines, emit delta content tokens.
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let full = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      let line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.startsWith('data:')) line = line.slice(5).trim();
      if (!line) continue;
      if (line === '[DONE]') { buf = ''; break; }
      try {
        const j = JSON.parse(line);
        const delta = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
        if (delta) { full += delta; opts.onToken(delta); }
      } catch { /* keep-alive or partial line */ }
    }
  }
  return full;
}

/* ------------------------------------------------------------------ */
/* SIM completion (Part 8.7) — streams word-by-word                    */
/* ------------------------------------------------------------------ */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function simComplete(op, task, contextText, opts) {
  const onToken = opts && opts.onToken;
  const text = buildSimReport(op, task, contextText);
  if (onToken) {
    // Split on whitespace boundaries, keep the separators as their own tokens.
    const tokens = text.split(/(\s+)/);
    for (const tk of tokens) {
      if (!tk) continue;
      onToken(tk);
      await sleep(8 + Math.random() * 22); // 8–30ms randomized
    }
  }
  return text;
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/**
 * run(opId, task, contextText, opts) -> Promise<{text, mode, op, error?}>
 * mode ∈ {live, sim, sim-error}. Never rejects.
 */
async function run(opId, task, contextText, opts) {
  const op = operative(opId) || OPERATIVES[0];
  const cfg = loadConfig();
  const live = !!(cfg.apiKey && String(cfg.apiKey).length > 8);
  if (live) {
    try {
      const text = await liveComplete(op, task, contextText, opts || {});
      return { text, mode: 'live', op };
    } catch (err) {
      try {
        const text = await simComplete(op, task, contextText, opts || {});
        return { text, mode: 'sim-error', op, error: err.message };
      } catch (err2) {
        return { text: '', mode: 'sim-error', op, error: err2.message };
      }
    }
  }
  const text = await simComplete(op, task, contextText, opts || {});
  return { text, mode: 'sim', op };
}

module.exports = { run, getStatus, saveConfig, maskKey, keywords, buildUserPrompt, DEFAULT_BASE_URL };
