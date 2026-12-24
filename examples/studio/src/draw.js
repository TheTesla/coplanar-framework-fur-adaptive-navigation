// Document objects -> SVG strings. Used by the editor, the thumbnails, the show and the SVG export.
const W = 1200, H = 675, INK = '#111111', RED = '#e4002b', FONT = 'Archivo, Helvetica, Arial, sans-serif';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const num = (v, u) => { const a = Math.abs(v); if (a < 5e-7) return '0 ' + u; const [f, p] = a >= 1000 ? [1e3, 'k'] : a >= 1 ? [1, ''] : a >= 1e-3 ? [1e-3, 'm'] : [1e-6, 'µ']; return (v / f).toLocaleString('de', {maximumSignificantDigits: 3}) + ' ' + p + u; };

// Body of each symbol, drawn vertically between (0,-30) and (0,30); `s` is its live state.
const SYMBOL = {
  source: () => '<path d="M0-30V-18M0 18V30"/><circle r="18"/><path d="M-5-8H5M0-13V-3M-5 9H5"/>',
  no: s => `<path d="M0-30V-12M0 12V30M0 12L${s.on ? '0-12' : '-12-10'}"/><path d="M${s.on ? -2 : -7} 0H-20M-20-6V6" stroke-dasharray="4 2"/>`,
  nc: s => `<path d="M0-30V-12H10M0 12V30M0 12L${s.on ? '13-9' : '7-16'}"/><path d="M4 0H-18M-18-6V6" stroke-dasharray="4 2"/>`,
  contact: s => `<path d="M0-30V-12M0 12V30M0 12L${s.on ? '0-12' : '-12-10'}"/>`,
  coil: s => `<path d="M0-30V-11M0 11V30"/><rect x="-20" y="-11" width="40" height="22" fill="${s.on ? '#ffc9d1' : '#fff'}"/>`,
  lamp: s => `${s.on ? `<circle r="28" fill="#ffd400" stroke="none" opacity="${.55 * Math.min(1, s.on)}"/>` : ''}<path d="M0-30V-16M0 16V30"/><circle r="16" fill="${s.on ? '#ffe680' : '#fff'}"/><path d="M-11-11L11 11M11-11L-11 11"/>`,
  motor: s => `<path d="M0-30V-18M0 18V30"/><circle r="18" fill="${s.on ? '#ffe9ec' : '#fff'}"/><g class="${s.on ? 'spin' : ''}"><path d="M-7 7V-7L0 2 7-7V7"/></g>`,
  fuse: () => '<path d="M0-30V30"/><rect x="-7" y="-16" width="14" height="32" fill="none"/>',
  terminal: () => '<path d="M0-30V-5M0 5V30"/><circle r="5" fill="#fff"/>',
  res: () => '<path d="M0-30V-18M0 18V30"/><rect x="-8" y="-18" width="16" height="36" fill="#fff"/>',
  cap: () => '<path d="M0-30V-4M0 4V30M-14-4H14M-14 4H14"/>',
  ac: () => '<path d="M0-30V-18M0 18V30"/><circle r="18"/><path d="M-11 0C-7-13-4-13 0 0S7 13 11 0"/>',
  pulse: () => '<path d="M0-30V-18M0 18V30"/><circle r="18"/><path d="M-11 6H-5V-7H4V6H11"/>',
  ind: () => '<path d="M0-30V-20a5 5 0 010 10 5 5 0 010 10 5 5 0 010 10 5 5 0 010 10V30"/>',
  diode: () => '<path d="M0-30V30M-11 9H11"/><path d="M-11-9H11L0 9z" fill="currentColor"/>',
  npn: () => '<circle cx="-2" r="19"/><path d="M-30 0H-10M0-30V-14L-10-5M-10 5L0 14V30"/><path d="M-10-12V12" stroke-width="4"/><path d="M0 14L-8 12L-3 6z" fill="currentColor"/>',
  pot: () => '',
  block: () => '<rect x="-18" y="-20" width="36" height="40"/><path d="M-30-10H-18M-30 10H-18M18-10H30M18 10H30"/>',
};
const voltColor = (sim, net) => { if (!sim) return INK; const v = Math.abs(sim.volt(net)), top = Math.max(...sim.sources.map(sim.rated)); return v > .05 * top ? RED : v > 1e-3 * top ? '#b46a00' : '#2459c9'; };
const partState = (o, c) => {
  if (o.t === 'no' || o.t === 'nc') return {on: !!c.pressed[o.ref]};
  if (!c.sim || o.t === 'block') return {on: 0};
  if (o.t === 'contact' || o.t === 'coil') return {on: !!c.sim.relays[o.ref]};
  const f = Math.abs(c.sim.drop(o)) / c.sim.rated(o); return {on: f > .15 ? f : 0};
};
const txt = (x, y, s, size = 14, more = '') => `<text x="${x}" y="${y}" font-size="${size}" fill="${INK}" stroke="none" ${more}>${esc(s)}</text>`;

function drawSym(o, c) {
  const pins = pinsOf(o), col = p => voltColor(c.sim, c.net.byObj[o.id]?.[p.i]);
  if (o.t === 'pot') {
    const up = ((o.r || 0) % 360) !== 180, zero = /^(0V|GND)$/.test(o.val), k = col(pins[0]);
    return `<g stroke="${k}" fill="${k}"><circle cx="${o.x}" cy="${o.y}" r="4"/></g>${zero && !up ? `<path d="M${o.x} ${o.y}v12M${o.x - 14} ${o.y + 12}h28M${o.x - 8} ${o.y + 18}h16M${o.x - 3} ${o.y + 24}h6" stroke="${k}"/>` : ''}${txt(o.x, up ? o.y - 12 : o.y + 42, o.val, 16, 'text-anchor="middle" font-weight="700"')}`;
  }
  if (o.t === 'block') return drawBlock(o, c, pins);
  const side = o.r % 180 !== 0, name = o.t === 'terminal' ? label(o) : o.ref, val = o.t === 'terminal' ? '' : o.t === 'contact' ? '' : o.val;
  const lx = side ? 0 : o.t === 'terminal' ? 11 : 26, ly = side ? -24 : o.t === 'terminal' ? -7 : -2, a = side ? 'text-anchor="middle"' : '';
  let s = `<g transform="translate(${o.x} ${o.y}) rotate(${o.r || 0})${o.m ? ' scale(1 -1)' : ''}" color="${INK}" stroke="${INK}" fill="none" stroke-width="2.200">${SYMBOL[o.t](partState(o, c))}</g>`;
  s += txt(o.x + lx, o.y + ly, name, 15, a + ' font-weight="700"') + (val ? txt(o.x + lx, o.y + (side ? 36 : 14), val, 13, a) : '');
  if (o.t === 'terminal' && o.cab) s += txt(o.x + lx, o.y + (side ? 24 : 14), `${o.cab} ${o.core || ''}`, 11, a + ' opacity=".75"');
  if (o.t !== 'terminal' && o.t !== 'npn') s += pins.map(p => txt(p.x - (side ? 0 : 6), p.y + (side ? -5 : p.dy < 0 ? 12 : -4), p.name, 10, `text-anchor="${side ? 'middle' : 'end'}" opacity=".7"`)).join('');
  if (c.sim && c.measure && ['source', 'ac', 'pulse', 'res', 'lamp', 'motor', 'coil', 'ind', 'diode'].includes(o.t)) s += txt(o.x + lx, o.y + (side ? 52 : 30), `${num(Math.abs(c.sim.drop(o)), 'V')}, ${num(Math.abs(c.sim.current[o.id]), 'A')}`, 12, a + ` style="fill:#2459c9"`);
  return s;
}

// A part known only by its connections: a box with a lead to every pin.
function blockBox(o) {
  const p = pinsOf(o); if (!p.length) return [o.x - 30, o.y - 20, 60, 40];
  const side = k => { const v = p.map(q => q[k]), a = Math.min(...v) + 10, b = Math.max(...v) - 10; return b - a < 20 ? [(a + b) / 2 - 14, 28] : [a, b - a]; }, [x, w] = side('x'), [y, h] = side('y');
  const pad = o.pins.some(q => q[1] === BLOCK_X) ? 8 : 0; return [x, y - pad, w, h + 2 * pad];
}
function drawBlock(o, c, pins) {
  const [x, y, w, h] = blockBox(o), near = (v, a, l) => Math.max(a, Math.min(a + l, v));
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="${INK}" stroke-width="2.200"/>` + pins.map(p => { const a = near(p.x, x, w), b = near(p.y, y, h), hor = p.x < x || p.x > x + w; return `<path d="M${p.x} ${p.y}L${a} ${b}" stroke="${INK}" stroke-width="2.200"/>` + (hor && w > 50 ? txt(a + (p.x < x ? 5 : -5), b + 4, p.name, 11, p.x < x ? '' : 'text-anchor="end"') : ''); }).join('')
    + txt(x + w / 2, y - 8, [o.ref, o.val].filter(Boolean).join(' '), 14, 'text-anchor="middle" font-weight="700"');
}

/* The device as seen in the cabinet. Its pads are collected from all symbols with the same designation. */
function layoutOf(o, doc) {
  const all = symbols(doc).filter(q => q.t !== 'pot' && q.ref === o.ref), t = (all.find(q => q.t !== 'contact') || all[0] || {}).t;
  const strip = t === 'terminal'; if (strip) all.sort((a, b) => a.val.localeCompare(b.val, 'de', {numeric: true}));
  if (!strip) all.sort((a, b) => (a.t === 'contact') - (b.t === 'contact'));
  const half = q => Math.max(1, Math.ceil(pinNames(q).length / 2)), cells = all.reduce((n, q) => n + half(q), 0), cell = strip ? 34 : 30, w = Math.max(strip ? 0 : 62, cells * cell), h = strip ? 84 : 76; let col = 0;
  const pads = all.flatMap(q => { const n = half(q), at = col; col += n; return pinNames(q).map((name, e) => { const low = (e >= n) !== strip; return {o: q, e, name: strip ? q.val : name, x: o.x + (at + e % n - (cells - 1) / 2) * cell, side: low ? 1 : -1, y: o.y + (low ? h / 2 : -h / 2)}; }); });
  return {all, t, w, h, pads, cell, main: all.find(q => q.t === t)};
}
function drawLay(o, c) {
  const L = layoutOf(o, c.doc), {x, y} = o, {w, h} = L;
  if (!L.t) return `<rect x="${x - 40}" y="${y - 30}" width="80" height="60" fill="#fff" stroke="${RED}" stroke-dasharray="5 4"/>` + txt(x, y + 5, `${o.ref} fehlt`, 13, 'text-anchor="middle"');
  const st = partState(L.main, c), box = (f, r = 4) => `<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${r}" fill="${f}" stroke="#444" stroke-width="1.500"/>`;
  let s;
  if (L.t === 'terminal') s = L.all.map((q, i) => { const a = x + (i - L.all.length / 2) * L.cell; return `<rect x="${a}" y="${y - h / 2}" width="${L.cell}" height="${h}" fill="#d9d2c3" stroke="#6b6455"/><rect x="${a + 9}" y="${y - 14}" width="16" height="28" fill="#fff" stroke="#6b6455"/>${txt(a + 17, y + 5, q.val, 13, 'text-anchor="middle" font-weight="700"')}`; }).join('') + bridgePairs(c.doc).filter(([a]) => a.ref === o.ref).map(([a]) => { const i = L.all.indexOf(a), q = x + (i + .5 - L.all.length / 2) * L.cell; return `<path d="M${q} ${y + 22}h${L.cell}" stroke="${RED}" stroke-width="6" stroke-linecap="round"/>`; }).join('');
  else if (isSwitch(L.t)) s = `<circle cx="${x}" cy="${y}" r="34" fill="#8f8f8f"/><circle cx="${x}" cy="${y}" r="${st.on ? 23 : 27}" fill="${L.t === 'nc' ? '#d3001f' : '#1a8f4d'}" stroke="#333" stroke-width="${st.on ? 5 : 2}"/>`;
  else if (L.t === 'lamp') s = `${st.on ? `<circle cx="${x}" cy="${y}" r="46" fill="#ffd400" opacity=".45"/>` : ''}<circle cx="${x}" cy="${y}" r="33" fill="#8f8f8f"/><circle cx="${x}" cy="${y}" r="26" fill="${st.on ? '#ffe040' : '#c9b458'}" stroke="#333"/>`;
  else if (L.t === 'motor') s = `<circle cx="${x}" cy="${y}" r="38" fill="#7d8894" stroke="#333"/><circle cx="${x}" cy="${y}" r="24" fill="#c5ccd3"/><g transform="translate(${x} ${y})"><g class="${st.on ? 'spin' : ''}"><path d="M-20 0H20M0-20V20" stroke="#333" stroke-width="5"/></g></g>`;
  else s = box({source: '#cfd5da', coil: st.on ? '#ffb3bf' : '#dfe3e6', fuse: '#efefef'}[L.t] || '#e6dcc8') + `<rect x="${x - w / 2 + 7}" y="${y - 12}" width="${w - 14}" height="24" fill="#fff" stroke="#999"/>`;
  const plain = isSwitch(L.t) || L.t === 'lamp' || L.t === 'motor' || L.t === 'terminal';
  s += plain ? txt(x + (L.t === 'terminal' ? -w / 2 - 8 : 40), y + (L.t === 'terminal' ? 5 : 5), o.ref, 15, `font-weight="700"${L.t === 'terminal' ? ' text-anchor="end"' : ''}`) : txt(x, y + 6, o.ref, 15, 'font-weight="700" text-anchor="middle"');
  return s + L.pads.map(p => `<circle cx="${p.x}" cy="${p.y}" r="4" fill="#fff" stroke="${voltColor(c.sim, c.net.byObj[p.o.id][p.e])}" stroke-width="2.500"/>` + (L.t === 'terminal' ? '' : txt(p.x + (plain ? 7 : 0), p.y + (plain ? (p.e ? 10 : -3) : p.e ? -8 : 17), p.name, 9, plain ? '' : 'text-anchor="middle"'))).join('');
}
const tableOf = (o, doc, net) => o.what === 'cables'
  ? {cols: [['Kabel', .1], ['Typ', .15], ['mm²', .09], ['Länge', .09], ['Ader', .09], ['Von', .14], ['Nach', .22], ['Netz', .12]], none: 'Noch keine Kabel zugeordnet', rows: cablePlan(doc, net).map(r => [r.cable, r.type, r.q, r.len && r.len + ' m', r.core, r.from, r.to || 'offen', r.nets])}
  : {cols: [['Klemme', .11], ['', .05], ['Ziel außen', .19], ['Kabel', .09], ['Ader', .08], ['Ziel innen', .28], ['Netz', .2]], none: 'Noch keine Klemmen im Schaltplan', rows: terminalPlan(doc, net).map(r => [`${r.strip}:${r.no}`, r.bridge, r.outside || 'offen', r.cable, r.core, r.inside || 'offen', r.nets])};
function drawTable(o, c) {
  const {cols, rows, none} = tableOf(o, c.doc, c.net), h = 40, all = [cols.map(a => a[0]), ...rows]; let x = o.x;
  let s = `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${h * Math.max(2, all.length)}" fill="#fff"/><rect x="${o.x}" y="${o.y}" width="${o.w}" height="${h}" fill="${INK}"/>`;
  s += all.map((_, n) => `<path d="M${o.x} ${o.y + (n + 1) * h}h${o.w}" stroke="#bbb"/>`).join('');
  cols.forEach(([, f], i) => {
    const fit = Math.max(2, Math.floor(f * o.w / 9.2)), mid = x + f * o.w / 2;
    s += all.map((r, n) => { const v = String(r[i] ?? ''), y = o.y + n * h;
      if (n && /^[┬┴┼]$/.test(v)) return `<path d="M${mid} ${y + (v === '┬' ? 20 : 0)}V${y + (v === '┴' ? 20 : 40)}" stroke="${RED}" stroke-width="4"/><circle cx="${mid}" cy="${y + 20}" r="6" fill="${RED}"/>`;
      return `<text x="${x + 10}" y="${y + 26}" font-size="17" stroke="none" fill="${n ? INK : '#fff'}" font-weight="${n && i ? 400 : 700}">${esc(v.length > fit ? v.slice(0, fit - 1) + '…' : v)}</text>`; }).join(''); x += f * o.w; });
  return rows.length ? s : s + txt(o.x + 10, o.y + h + 26, none, 17);
}

// ---- diagrams: voltages and currents each get their own field below a common time cursor ----------------
const TRACE = ['#2459c9', '#e4002b', '#7a3fc0', '#c77700', '#0f8a5f', '#a3307a'];   // this order keeps neighbours apart for colour-blind readers
const ticks = (lo, hi, n) => { const raw = (hi - lo) / n, e = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 5, 10].find(m => m * e >= raw) * e, out = []; for (let v = Math.ceil(lo / st - 1e-9) * st; v <= hi + st * 1e-6; v += st) out.push(Math.abs(v) < st * 1e-6 ? 0 : v); return out; };
const scale_ = m => m >= 1000 ? [1e3, 'k'] : m >= 1 ? [1, ''] : m >= 1e-3 ? [1e-3, 'm'] : m >= 1e-6 ? [1e-6, 'µ'] : [1e-9, 'n'];
const plainNum = v => (+v.toPrecision(4)).toLocaleString('de', {maximumFractionDigits: 6});
const PLOT = {l: 62, r: 16, t: 42, b: 30};
function drawScope(o, c) {
  const d = c.scope ? c.scope(o) : null, {x, y, w, h} = o, box = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#9a9a9a"/>`, say = s => box + txt(x + w / 2, y + h / 2 + 6, s, 16, 'text-anchor="middle"');
  if (!d) return say('Diagramm'); if (d.message) return say(d.message);
  const good = d.curves.filter(q => !q.missing), units = ['V', 'A'].filter(u => good.some(q => q.unit === u)), X0 = x + PLOT.l, pw = Math.max(20, w - PLOT.l - PLOT.r), ph = (h - PLOT.t - PLOT.b - (units.length - 1) * 16) / Math.max(1, units.length);
  let s = box, lx = x + 14; const last = d.n - 1, at = d.at, color = q => TRACE[d.curves.indexOf(q) % TRACE.length];
  for (const q of d.curves) { const t = q.missing ? `${q.name} gibt es nicht` : q.name + (at === null ? '' : ' ' + num(q.y[at], q.unit)), len = 30 + Math.max(q.missing ? 0 : at === null ? 0 : q.name.length * 8 + 62, t.length * 8); if (lx + len > x + w && lx > x + 14) break; s += `<path d="M${lx} ${y + 22}h16" stroke="${q.missing ? '#9a9a9a' : color(q)}" stroke-width="4"/>` + txt(lx + 21, y + 27, t, 14, 'font-weight="600"'); lx += len; }
  if (!good.length) return s + txt(x + w / 2, y + h / 2 + 10, 'Kurven wählen, zum Beispiel Ua oder R1.I', 15, 'text-anchor="middle"');
  const [tf, tp] = scale_(d.T); const tt = ticks(0, d.T, Math.max(2, Math.floor(pw / 90)));
  units.forEach((u, n) => {
    const list = good.filter(q => q.unit === u), top = y + PLOT.t + n * (ph + 16); let lo = 0, hi = 0; for (const q of list) for (const v of q.y) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (hi - lo < 1e-12) hi = lo + 1; const pad = (hi - lo) * .06; if (hi > 0) hi += pad; if (lo < -pad / 10) lo -= pad; const [f, p] = scale_(Math.max(hi, -lo)), Y = v => top + (hi - v) / (hi - lo) * ph, r1 = v => Math.round(v * 10) / 10;
    for (const v of ticks(lo, hi, Math.max(2, Math.floor(ph / 42)))) s += `<path d="M${X0} ${r1(Y(v))}h${pw}" stroke="${v === 0 ? '#777' : '#e4e4e4'}"/>` + txt(X0 - 7, r1(Y(v)) + 4, plainNum(v / f), 12, 'text-anchor="end"');
    s += txt(x + 8, top + 2, p + u, 12, 'font-weight="700"') + tt.map(v => `<path d="M${r1(X0 + v / d.T * pw)} ${top}v${ph}" stroke="#eee"/>`).join('');
    for (const q of list) s += `<path class="w" pathLength="1" d="M${Array.from(q.y, (v, i) => `${r1(X0 + i / last * pw)} ${r1(Y(v))}`).join('L')}" fill="none" stroke="${color(q)}" stroke-width="2" stroke-linejoin="round"/>` + (at === null ? '' : `<circle cx="${r1(X0 + at / last * pw)}" cy="${r1(Y(q.y[at]))}" r="5" fill="${color(q)}" stroke="#fff" stroke-width="2"/>`);
  });
  s += tt.map((v, i) => txt(X0 + v / d.T * pw, y + h - 10, plainNum(v / tf) + (i === tt.length - 1 ? ` ${tp}s` : ''), 12, `text-anchor="${v > d.T * .97 ? 'end' : 'middle'}"`)).join('');
  if (at !== null) s += `<path d="M${X0 + at / last * pw} ${y + PLOT.t}V${y + h - PLOT.b}" stroke="${INK}" stroke-width="1.500"/>`;
  return s + (d.ok ? '' : txt(x + w - 14, y + h - 10, 'ungenau', 12, 'text-anchor="end"'));
}
const drawObj = (o, c) => {
  switch (o.k) {
    case 'sym': return drawSym(o, c);
    case 'lay': return drawLay(o, c);
    case 'table': return drawTable(o, c);
    case 'scope': return drawScope(o, c);
    case 'img': { const u = c.image && c.image(o.src); return u ? `<image href="${esc(u)}" x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" preserveAspectRatio="none"/>` : `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="#eee" stroke="#9a9a9a"/>`; }
    case 'text': return `<text x="${o.x}" y="${o.y}" font-size="${o.size}" fill="${esc(o.color)}" stroke="none" font-weight="${o.size >= 28 ? 800 : 500}"${o.al && o.al !== 'start' ? ` text-anchor="${o.al}"` : ''}>${String(o.s).split('\n').map((l, i) => `<tspan x="${o.x}" dy="${i ? o.size * 1.2 : 0}">${esc(l) || ' '}</tspan>`).join('')}</text>`;
    case 'rect': return `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="${esc(o.fill)}" stroke="${esc(o.color)}" stroke-width="2"/>`;
    case 'ellipse': return `<ellipse cx="${o.x + o.w / 2}" cy="${o.y + o.h / 2}" rx="${o.w / 2}" ry="${o.h / 2}" fill="${esc(o.fill)}" stroke="${esc(o.color)}" stroke-width="2"/>`;
    case 'arrow': { const a = Math.atan2(o.h, o.w), X = o.x + o.w, Y = o.y + o.h, q = d => `${X - 22 * Math.cos(a + d)} ${Y - 22 * Math.sin(a + d)}`; return `<path d="M${o.x} ${o.y}L${X} ${Y}${o.plain ? '' : `M${q(.45)}L${X} ${Y}L${q(-.45)}`}" fill="none" stroke="${esc(o.color)}" stroke-width="${o.plain ? 3 : 5}" stroke-linecap="round" stroke-linejoin="round"/>`; }
    case 'wire': return `<path class="w" pathLength="1" d="M${o.pts.map(p => p.join(' ')).join('L')}" fill="none" stroke="${voltColor(c.sim, c.net.wire(o.id))}" stroke-width="${c.sim ? 3 : 2.2}" stroke-linejoin="round"/>`;
  }
  return '';
};
function bounds(o, doc) {
  switch (o.k) {
    case 'sym': if (o.t === 'block' || o.t === 'npn') { const p = pinsOf(o), b = o.t === 'block' ? blockBox(o) : [o.x - 22, o.y - 20, 44, 40], X = [b[0], b[0] + b[2], ...p.map(q => q.x)], Y = [b[1], b[1] + b[3], ...p.map(q => q.y)]; return [Math.min(...X), Math.min(...Y), Math.max(...X) - Math.min(...X), Math.max(...Y) - Math.min(...Y)]; }
      return o.t === 'pot' ? [o.x - 22, o.y - 28, 44, 40] : o.r % 180 ? [o.x - 32, o.y - 22, 64, 44] : [o.x - 22, o.y - 32, 44, 64];
    case 'lay': { const L = layoutOf(o, doc), w = Math.max(L.w, 80); return [o.x - w / 2, o.y - L.h / 2, w, L.h]; }
    case 'text': { const l = String(o.s).split('\n'); const w = Math.max(o.size, ...l.map(q => q.length * o.size * .56)); return [o.x - 4 - (o.al === 'middle' ? w / 2 : o.al === 'end' ? w : 0), o.y - o.size, w + 8, l.length * o.size * 1.2 + 6]; }
    case 'table': return [o.x, o.y, o.w, 40 * Math.max(2, tableOf(o, doc).rows.length + 1)];
    case 'wire': { const x = o.pts.map(p => p[0]), y = o.pts.map(p => p[1]); return [Math.min(...x) - 5, Math.min(...y) - 5, Math.max(...x) - Math.min(...x) + 10, Math.max(...y) - Math.min(...y) + 10]; }
    default: return [Math.min(o.x, o.x + o.w), Math.min(o.y, o.y + o.h), Math.abs(o.w), Math.abs(o.h)];
  }
}
// Dots where three or more conductors meet, and the air wires of the layout view.
function drawExtras(page, c) {
  const wires = page.objs.filter(o => o.k === 'wire' && c.shown(o)), ends = new Map();
  for (const w of wires) for (const p of [w.pts[0], w.pts[w.pts.length - 1]]) ends.set(p.join(), p);
  let s = '';
  for (const p of ends.values()) {
    let n = 0; for (const w of wires) if (onWire(p, w)) n += [w.pts[0], w.pts[w.pts.length - 1]].some(q => q[0] === p[0] && q[1] === p[1]) ? 1 : 2;
    for (const o of page.objs) if (o.k === 'sym' && o.t !== 'pot') for (const q of pinsOf(o)) if (q.x === p[0] && q.y === p[1]) n++;
    if (n > 2) s += `<circle cx="${p[0]}" cy="${p[1]}" r="4.500" fill="${voltColor(c.sim, c.net.wire(wires.find(w => onWire(p, w)).id))}"/>`;
  }
  const here = page.objs.filter(o => o.k === 'sym' && o.t === 'terminal' && c.shown(o));
  if (here.length) for (const [a, b] of bridgePairs(c.doc)) if (here.includes(a) && here.includes(b)) { const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 + (a.y === b.y ? 0 : -20); s += `<path d="M${a.x} ${a.y}Q${mx} ${my} ${b.x} ${b.y}" fill="none" stroke="${RED}" stroke-width="2.500" stroke-dasharray="7 4"/>`; }
  const lays = page.objs.filter(o => o.k === 'lay' && c.shown(o)); if (!lays.length) return s;
  const raw = bridgePairs(c.doc).length ? findNets(c.doc, false) : c.net, pads = lays.flatMap(o => layoutOf(o, c.doc).pads.map(p => ({...p, net: raw.byObj[p.o.id][p.e]})));
  for (const {net, a, b} of airWires(pads)) { const m = Math.min(46, 14 + Math.abs(a.x - b.x) * .12), k = p => p.y + p.side * m; const t = [a, b].find(p => p.o.t === 'terminal' && p.e === 0 && p.o.core), core = t && CORE_COLOR[t.o.core], d = `M${a.x} ${a.y}C${a.x} ${k(a)} ${b.x} ${k(b)} ${b.x} ${b.y}`, live = c.sim && voltColor(c.sim, c.net.byObj[a.o.id][a.e]);
    // A core of a cable has its real colour, a missing wire is dashed.
    s += core && !live ? `<path d="${d}" fill="none" stroke="#444" stroke-width="4.500"/><path d="${d}" fill="none" stroke="${core}" stroke-width="3"/>` : `<path d="${d}" fill="none" stroke="${live || '#666'}" stroke-width="${live ? 2.2 : 1.6}" ${live ? '' : 'stroke-dasharray="5 4"'}/>`; }
  for (const o of lays) { const L = layoutOf(o, c.doc); if (L.t === 'terminal') for (const k of new Set(L.all.map(q => q.cab).filter(Boolean))) {     // cable labels lie on top of the cores
    const p = L.pads.filter(q => q.o.cab === k && q.e === 0), x = p.reduce((n, q) => n + q.x, 0) / p.length, y = o.y + L.h / 2 + 20, w = k.length * 9 + 10; s += `<rect x="${x - w / 2}" y="${y - 10}" width="${w}" height="20" rx="3" fill="#ffd400" stroke="${INK}"/>` + txt(x, y + 5, k, 13, 'text-anchor="middle" font-weight="700"'); } }
  return s;
}
/* c: {doc, net, sim, pressed, measure, shown(o), cls(o), scope(o), image(id)} */
const CORE_COLOR = {WH: '#fff', BN: '#7a4a21', GN: '#1a8f4d', YE: '#ffd400', GY: '#9a9a9a', PK: '#f59ab5', BU: '#2459c9', RD: '#e4002b', BK: '#111', VT: '#7a3fc0'};
const sizeOf = p => [p.w || W, p.h || H];
const drawPage = (page, c) => `<rect width="${sizeOf(page)[0]}" height="${sizeOf(page)[1]}" fill="#fff"/>` + page.objs.map(o => c.shown(o) ? `<g data-id="${esc(o.id)}" class="${c.cls ? c.cls(o) : ''}">${drawObj(o, c)}</g>` : '').join('') + `<g pointer-events="none">${drawExtras(page, c)}</g>`;
