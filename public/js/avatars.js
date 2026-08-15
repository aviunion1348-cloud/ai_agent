/* OPERATIVE — Procedural cartoon avatar generator (Part 13)
 * window.avatarSVG(cfg:AvatarConfig) -> inline <svg> string, 100x100 viewBox.
 * Zero images, zero dependencies. Every operative renders a distinct,
 * premium-flat character. Eyes get class="eye" so CSS can blink them alive. */
(function () {
  'use strict';
  let _aid = 0;

  /* ---------- helpers ---------- */
  function shade(hex, amt) {
    let h = String(hex || '#888').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16);
    const r = Math.max(0, Math.min(255, (n >> 16 & 255) + amt));
    const g = Math.max(0, Math.min(255, (n >> 8 & 255) + amt));
    const b = Math.max(0, Math.min(255, (n & 255) + amt));
    return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  function parseBg(bg) {
    const m = String(bg || '').match(/#[0-9a-fA-F]{6}/g);
    return m && m.length >= 2 ? [m[0], m[1]] : ['#5b8def', '#2f4a8f'];
  }
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /* ---------- eyes (Part 13.4) — all carry class="eye" for blinking ---------- */
  const EYES = {
    focused: `<circle class="eye" cx="38" cy="44" r="4.4" fill="#1b1d2b"/><circle class="eye" cx="62" cy="44" r="4.4" fill="#1b1d2b"/>`,
    smart: `<circle class="eye" cx="38" cy="44" r="4.2" fill="#1b1d2b"/><circle class="eye" cx="62" cy="44" r="4.2" fill="#1b1d2b"/><circle cx="36.4" cy="42.4" r="1.3" fill="#fff"/><circle cx="60.4" cy="42.4" r="1.3" fill="#fff"/>`,
    warm: `<path class="eye" d="M33.4 45 Q38 40 42.6 45" stroke="#1b1d2b" stroke-width="3.2" fill="none" stroke-linecap="round"/><path class="eye" d="M57.4 45 Q62 40 66.6 45" stroke="#1b1d2b" stroke-width="3.2" fill="none" stroke-linecap="round"/>`,
    wise: `<path class="eye" d="M33.4 42 Q38 46.5 42.6 42" stroke="#1b1d2b" stroke-width="3.4" fill="none" stroke-linecap="round"/><path class="eye" d="M57.4 42 Q62 46.5 66.6 42" stroke="#1b1d2b" stroke-width="3.4" fill="none" stroke-linecap="round"/>`,
    alert: `<circle class="eye" cx="38" cy="44" r="5" fill="#fff"/><circle class="eye" cx="38.8" cy="44" r="2.8" fill="#1b1d2b"/><circle class="eye" cx="62" cy="44" r="5" fill="#fff"/><circle class="eye" cx="62.8" cy="44" r="2.8" fill="#1b1d2b"/>`,
    playful: `<path class="eye" d="M33.4 45 Q38 39.5 42.6 45" stroke="#1b1d2b" stroke-width="3.2" fill="none" stroke-linecap="round"/><path class="eye" d="M57.4 44 Q62 48 66.6 44" stroke="#1b1d2b" stroke-width="3.2" fill="none" stroke-linecap="round"/>`,
    calm: `<ellipse class="eye" cx="38" cy="44" rx="3.4" ry="4.2" fill="#1b1d2b"/><ellipse class="eye" cx="62" cy="44" rx="3.4" ry="4.2" fill="#1b1d2b"/>`
  };

  /* ---------- mouths (Part 13.5) ---------- */
  const MOUTHS = {
    warm: `<path d="M40 58 Q50 66 60 58" stroke="#7a4a36" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    playful: `<path d="M39 58 Q50 67 61 58" stroke="#7a4a36" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    wise: `<path d="M43 58 Q50 61.5 57 58" stroke="#7a4a36" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    calm: `<path d="M44 59 Q50 62 56 59" stroke="#7a4a36" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    alert: `<ellipse cx="50" cy="60" rx="4" ry="3.2" fill="#9a4a3a"/>`,
    focused: `<line x1="44" y1="59" x2="56" y2="59" stroke="#7a4a36" stroke-width="3" stroke-linecap="round"/>`,
    smart: `<path d="M43 59 Q50 63.5 57 59" stroke="#7a4a36" stroke-width="3" fill="none" stroke-linecap="round"/>`
  };

  /* ---------- hair / headwear (Part 13.3) ---------- */
  function hairPart(style, hair) {
    const dk = shade(hair, -24);
    switch (style) {
      case 'bob':
        return `<g fill="${hair}"><path d="M26 44 C23 18 77 18 74 44 C74 60 69 67 62 70 C66 61 66 53 66 50 C60 58 56 64 52 66 L48 66 C44 64 40 58 34 50 C34 53 34 61 38 70 C31 67 26 60 26 44 Z"/></g>`;
      case 'curly':
        return `<g fill="${hair}"><circle cx="38" cy="22" r="7.5"/><circle cx="50" cy="17.5" r="8.5"/><circle cx="62" cy="22" r="7.5"/><circle cx="31" cy="29" r="6"/><circle cx="69" cy="29" r="6"/><circle cx="50" cy="26" r="7"/><circle cx="42" cy="27" r="5"/><circle cx="58" cy="27" r="5"/></g>`;
      case 'bald-beard':
        return `<g fill="${hair}"><path d="M38 52 Q35 64 42 69 L50 72 L58 69 Q65 64 62 52 L60 55 Q58 60 50 62.5 Q42 60 40 55 Z"/><path d="M30 36 Q34 31 40 33 M70 36 Q66 31 60 33" stroke="${hair}" stroke-width="3.4" fill="none" stroke-linecap="round"/></g>`;
      case 'hood':
        return `<path fill="${hair}" d="M26 30 Q26 14 50 12 Q74 14 74 30 L74 72 Q74 84 64 84 L64 66 Q64 52 50 52 Q36 52 36 66 L36 84 Q26 84 26 72 Z"/>`;
      case 'cap':
        return `<g fill="${hair}"><path d="M24 35 Q24 21 50 19.5 Q76 21 76 35 L76 39 Q76 43 68 43 L68 36 Q64 31.5 50 31.5 Q36 31.5 32 36 L32 43 Q24 43 24 39 Z"/><rect x="21" y="38" width="58" height="6.5" rx="3.2" fill="${dk}"/></g>`;
      case 'mohawk':
        return `<g fill="${hair}"><path d="M42 32 C42 12 46 5 50 4.5 C54 5 58 12 58 32 C54 26 46 26 42 32 Z"/><path d="M26 40 Q27 25 38 26 L38 30 Q30 31 28 42 Z"/><path d="M74 40 Q73 25 62 26 L62 30 Q70 31 72 42 Z"/></g>`;
      case 'bun':
        return `<g fill="${hair}"><circle cx="50" cy="17" r="8"/><path d="M26 42 Q26 19 50 19 Q74 19 74 42 Q74 33 66 31.5 Q60 44 50 44 Q40 44 34 31.5 Q26 33 26 42 Z"/></g>`;
      case 'short':
      default:
        return `<g fill="${hair}"><path d="M26 42 Q26 19 50 18 Q74 19 74 42 Q74 31 66 27.5 Q60 36 50 36 Q40 36 34 27.5 Q26 31 26 42 Z"/><path d="M26 42 Q24.5 47 26 50 L30 46 Z"/><path d="M74 42 Q75.5 47 74 50 L70 46 Z"/></g>`;
    }
  }

  /* ---------- accessories (Part 13.6) ---------- */
  function accessoryPart(acc, color) {
    switch (acc) {
      case 'glasses-round':
        return `<g stroke="#1b1d2b" stroke-width="2.4" fill="rgba(255,255,255,.14)"><circle cx="38" cy="44" r="8"/><circle cx="62" cy="44" r="8"/><line x1="46" y1="44" x2="54" y2="44"/><line x1="30" y1="43" x2="25.5" y2="42"/><line x1="70" y1="43" x2="74.5" y2="42"/></g>`;
      case 'glasses-square':
        return `<g fill="rgba(255,255,255,.12)" stroke="#1b1d2b" stroke-width="2.4"><rect x="29.5" y="38" width="17" height="12" rx="3"/><rect x="53.5" y="38" width="17" height="12" rx="3"/><line x1="46.5" y1="44" x2="53.5" y2="44"/></g>`;
      case 'monocle':
        return `<g><circle cx="62" cy="44" r="9" fill="rgba(255,255,255,.16)" stroke="#d4a017" stroke-width="2.6"/><path d="M66 52 Q62 62 58 68" stroke="#d4a017" stroke-width="1.8" fill="none"/></g>`;
      case 'headset':
        return `<g stroke="#1b1d2b" stroke-width="5" fill="none" stroke-linecap="round"><path d="M26 40 A24 26 0 0 1 74 40"/></g><rect x="21" y="38" width="8" height="15" rx="4" fill="#1b1d2b"/><path d="M29 48 L44 60" stroke="#1b1d2b" stroke-width="3" stroke-linecap="round"/><circle cx="45.5" cy="61.5" r="3.4" fill="#1b1d2b"/>`;
      case 'visor':
        return `<g><rect x="26" y="30" width="48" height="13" rx="6.5" fill="rgba(8,10,22,.92)"/><rect x="30" y="33.5" width="40" height="4" rx="2" fill="${esc(color)}"/></g>`;
      case 'earpiece':
        return `<g fill="#1b1d2b"><rect x="70" y="40" width="9" height="14" rx="4"/><path d="M75 50 Q81 60 72 68" stroke="#1b1d2b" stroke-width="2.2" fill="none"/></g>`;
      default:
        return '';
    }
  }

  /* ---------- main ---------- */
  window.avatarSVG = function (cfg) {
    cfg = cfg || {};
    const skin = cfg.skin || '#f3c9a0';
    const hair = cfg.hair || '#2b2d42';
    const style = cfg.hairStyle || 'short';
    const acc = cfg.accessory || 'none';
    const expr = EYES[cfg.expression] ? cfg.expression : 'focused';
    const [b0, b1] = parseBg(cfg.bg);
    const gid = 'av' + (++_aid);
    const neck = shade(skin, -14);
    const parts = [
      `<rect width="100" height="100" fill="url(#${gid})"/>`,
      `<circle cx="50" cy="92" r="34" fill="rgba(255,255,255,.06)"/>`,
      `<rect x="44" y="64" width="12" height="14" rx="5" fill="${neck}"/>`,
      `<path d="M22 100 Q24 74 50 74 Q76 74 78 100 Z" fill="rgba(0,0,0,.22)"/>`,
      `<ellipse cx="50" cy="44" rx="24" ry="25" fill="${skin}"/>`,
      `<circle cx="26.5" cy="46" r="4" fill="${skin}"/>`,
      `<circle cx="73.5" cy="46" r="4" fill="${skin}"/>`,
      `<ellipse cx="36" cy="53" rx="4.5" ry="2.6" fill="rgba(239,120,120,.35)"/>`,
      `<ellipse cx="64" cy="53" rx="4.5" ry="2.6" fill="rgba(239,120,120,.35)"/>`,
      hairPart(style, hair),
      EYES[expr],
      MOUTHS[expr] || MOUTHS.focused,
      accessoryPart(acc, cfg.color || '#5b8def')
    ].join('\n');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><radialGradient id="${gid}" cx="32%" cy="24%" r="85%"><stop offset="0%" stop-color="${esc(b0)}"/><stop offset="100%" stop-color="${esc(b1)}"/></radialGradient></defs>\n${parts}\n</svg>`;
  };
})();
