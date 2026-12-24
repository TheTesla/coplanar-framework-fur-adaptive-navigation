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
  pot: () => '',
};
const voltColor = (sim, net) => { if (!sim) return INK; const v = Math.abs(sim.volt(net)), top = Math.max(...sim.sources.map(sim.rated)); return v > .05 * top ? RED : v > 1e-3 * top ? '#b46a00' : '#2459c9'; };
const partState = (o, c) => {
  if (o.t === 'no' || o.t === 'nc') return {on: !!c.pressed[o.ref]};
  if (!c.sim) return {on: 0};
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
  const side = o.r % 180 !== 0, name = o.t === 'terminal' ? label(o) : o.ref, val = o.t === 'terminal' ? '' : o.t === 'contact' ? '' : o.val;
  const lx = side ? 0 : o.t === 'terminal' ? 11 : 26, ly = side ? -24 : -2, a = side ? 'text-anchor="middle"' : '';
  let s = `<g transform="translate(${o.x} ${o.y}) rotate(${o.r || 0})" stroke="${INK}" fill="none" stroke-width="2.200">${SYMBOL[o.t](partState(o, c))}</g>`;
  s += txt(o.x + lx, o.y + ly, name, 15, a + ' font-weight="700"') + (val ? txt(o.x + lx, o.y + (side ? 36 : 14), val, 13, a) : '');
  if (o.t !== 'terminal') s += pins.map(p => txt(p.x - (side ? 0 : 6), p.y + (side ? -5 : p.dy < 0 ? 12 : -4), p.name, 10, `text-anchor="${side ? 'middle' : 'end'}" opacity=".7"`)).join('');
  if (c.sim && c.measure && ['source', 'res', 'lamp', 'motor', 'coil'].includes(o.t)) s += txt(o.x + lx, o.y + (side ? 52 : 30), `${num(Math.abs(c.sim.drop(o)), 'V')}, ${num(Math.abs(c.sim.current[o.id]), 'A')}`, 12, a + ` style="fill:#2459c9"`);
  return s;
}

/* The device as seen in the cabinet. Its pads are collected from all symbols with the same designation. */
function layoutOf(o, doc) {
  const all = symbols(doc).filter(q => q.t !== 'pot' && q.ref === o.ref), t = (all.find(q => q.t !== 'contact') || all[0] || {}).t;
  const strip = t === 'terminal'; if (strip) all.sort((a, b) => a.val.localeCompare(b.val, 'de', {numeric: true}));
  if (!strip) all.sort((a, b) => (a.t === 'contact') - (b.t === 'contact'));
  const cell = strip ? 34 : 30, w = Math.max(strip ? 0 : 62, all.length * cell), h = strip ? 84 : 76;
  const pads = all.flatMap((q, i) => [0, 1].map(e => ({o: q, e, name: strip ? q.val : pinNames(q)[e], x: o.x + (i - (all.length - 1) / 2) * cell, side: (e ^ strip) ? 1 : -1, y: o.y + ((e ^ strip) ? h / 2 : -h / 2)})));
  return {all, t, w, h, pads, cell, main: all.find(q => q.t === t)};
}
function drawLay(o, c) {
  const L = layoutOf(o, c.doc), {x, y} = o, {w, h} = L;
  if (!L.t) return `<rect x="${x - 40}" y="${y - 30}" width="80" height="60" fill="#fff" stroke="${RED}" stroke-dasharray="5 4"/>` + txt(x, y + 5, `${o.ref} fehlt`, 13, 'text-anchor="middle"');
  const st = partState(L.main, c), box = (f, r = 4) => `<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${r}" fill="${f}" stroke="#444" stroke-width="1.500"/>`;
  let s;
  if (L.t === 'terminal') s = L.all.map((q, i) => { const a = x + (i - L.all.length / 2) * L.cell; return `<rect x="${a}" y="${y - h / 2}" width="${L.cell}" height="${h}" fill="#d9d2c3" stroke="#6b6455"/><rect x="${a + 9}" y="${y - 14}" width="16" height="28" fill="#fff" stroke="#6b6455"/>${txt(a + 17, y + 5, q.val, 13, 'text-anchor="middle" font-weight="700"')}`; }).join('');
  else if (isSwitch(L.t)) s = `<circle cx="${x}" cy="${y}" r="34" fill="#8f8f8f"/><circle cx="${x}" cy="${y}" r="${st.on ? 23 : 27}" fill="${L.t === 'nc' ? '#d3001f' : '#1a8f4d'}" stroke="#333" stroke-width="${st.on ? 5 : 2}"/>`;
  else if (L.t === 'lamp') s = `${st.on ? `<circle cx="${x}" cy="${y}" r="46" fill="#ffd400" opacity=".45"/>` : ''}<circle cx="${x}" cy="${y}" r="33" fill="#8f8f8f"/><circle cx="${x}" cy="${y}" r="26" fill="${st.on ? '#ffe040' : '#c9b458'}" stroke="#333"/>`;
  else if (L.t === 'motor') s = `<circle cx="${x}" cy="${y}" r="38" fill="#7d8894" stroke="#333"/><circle cx="${x}" cy="${y}" r="24" fill="#c5ccd3"/><g transform="translate(${x} ${y})"><g class="${st.on ? 'spin' : ''}"><path d="M-20 0H20M0-20V20" stroke="#333" stroke-width="5"/></g></g>`;
  else s = box({source: '#cfd5da', coil: st.on ? '#ffb3bf' : '#dfe3e6', fuse: '#efefef'}[L.t] || '#e6dcc8') + `<rect x="${x - w / 2 + 7}" y="${y - 12}" width="${w - 14}" height="24" fill="#fff" stroke="#999"/>`;
  const plain = isSwitch(L.t) || L.t === 'lamp' || L.t === 'motor' || L.t === 'terminal';
  s += plain ? txt(x + (L.t === 'terminal' ? -w / 2 - 8 : 40), y + (L.t === 'terminal' ? 5 : 5), o.ref, 15, `font-weight="700"${L.t === 'terminal' ? ' text-anchor="end"' : ''}`) : txt(x, y + 6, o.ref, 15, 'font-weight="700" text-anchor="middle"');
  return s + L.pads.map(p => `<circle cx="${p.x}" cy="${p.y}" r="4" fill="#fff" stroke="${voltColor(c.sim, c.net.byObj[p.o.id][p.e])}" stroke-width="2.500"/>` + (L.t === 'terminal' ? '' : txt(p.x + (plain ? 7 : 0), p.y + (plain ? (p.e ? 10 : -3) : p.e ? -8 : 17), p.name, 9, plain ? '' : 'text-anchor="middle"'))).join('');
}
function drawTable(o, c) {
  const rows = terminalPlan(c.doc, c.net), cols = [['Klemme', .12], ['Ziel außen', .27], ['Ziel innen', .39], ['Netz', .22]], h = 40; let x = o.x;
  const all = [cols.map(a => a[0]), ...rows.map(r => [`${r.strip}:${r.no}`, r.outside || 'offen', r.inside || 'offen', r.nets])];
  let s = `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${h * Math.max(2, all.length)}" fill="#fff"/><rect x="${o.x}" y="${o.y}" width="${o.w}" height="${h}" fill="${INK}"/>`;
  cols.forEach(([, f], i) => { const fit = Math.floor(f * o.w / 9.2); s += all.map((r, n) => `<text x="${x + 10}" y="${o.y + n * h + 26}" font-size="17" stroke="none" fill="${n ? INK : '#fff'}" font-weight="${n && i ? 400 : 700}">${esc(r[i].length > fit ? r[i].slice(0, fit - 1) + '…' : r[i])}</text>`).join(''); x += f * o.w; });
  s += all.map((_, n) => `<path d="M${o.x} ${o.y + (n + 1) * h}h${o.w}" stroke="#bbb"/>`).join('');
  return rows.length ? s : s + txt(o.x + 10, o.y + h + 26, 'Noch keine Klemmen im Schaltplan', 17);
}
const drawObj = (o, c) => {
  switch (o.k) {
    case 'sym': return drawSym(o, c);
    case 'lay': return drawLay(o, c);
    case 'table': return drawTable(o, c);
    case 'text': return `<text x="${o.x}" y="${o.y}" font-size="${o.size}" fill="${esc(o.color)}" stroke="none" font-weight="${o.size >= 28 ? 800 : 500}">${String(o.s).split('\n').map((l, i) => `<tspan x="${o.x}" dy="${i ? o.size * 1.2 : 0}">${esc(l) || ' '}</tspan>`).join('')}</text>`;
    case 'rect': return `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="${esc(o.fill)}" stroke="${esc(o.color)}" stroke-width="2"/>`;
    case 'ellipse': return `<ellipse cx="${o.x + o.w / 2}" cy="${o.y + o.h / 2}" rx="${o.w / 2}" ry="${o.h / 2}" fill="${esc(o.fill)}" stroke="${esc(o.color)}" stroke-width="2"/>`;
    case 'arrow': { const a = Math.atan2(o.h, o.w), X = o.x + o.w, Y = o.y + o.h, q = d => `${X - 22 * Math.cos(a + d)} ${Y - 22 * Math.sin(a + d)}`; return `<path d="M${o.x} ${o.y}L${X} ${Y}M${q(.45)}L${X} ${Y}L${q(-.45)}" fill="none" stroke="${esc(o.color)}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`; }
    case 'wire': return `<path class="w" pathLength="1" d="M${o.pts.map(p => p.join(' ')).join('L')}" fill="none" stroke="${voltColor(c.sim, c.net.wire(o.id))}" stroke-width="${c.sim ? 3 : 2.2}" stroke-linejoin="round"/>`;
  }
  return '';
};
function bounds(o, doc) {
  switch (o.k) {
    case 'sym': return o.t === 'pot' ? [o.x - 22, o.y - 28, 44, 40] : o.r % 180 ? [o.x - 32, o.y - 22, 64, 44] : [o.x - 22, o.y - 32, 44, 64];
    case 'lay': { const L = layoutOf(o, doc), w = Math.max(L.w, 80); return [o.x - w / 2, o.y - L.h / 2, w, L.h]; }
    case 'text': { const l = String(o.s).split('\n'); return [o.x - 4, o.y - o.size, Math.max(o.size, ...l.map(q => q.length * o.size * .56)) + 8, l.length * o.size * 1.2 + 6]; }
    case 'table': return [o.x, o.y, o.w, 40 * Math.max(2, terminalPlan(doc).length + 1)];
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
  const pads = page.objs.filter(o => o.k === 'lay' && c.shown(o)).flatMap(o => layoutOf(o, c.doc).pads.map(p => ({...p, net: c.net.byObj[p.o.id][p.e]})));
  for (const {net, a, b} of airWires(pads)) { const m = Math.min(46, 14 + Math.abs(a.x - b.x) * .12), k = p => p.y + p.side * m; s += `<path d="M${a.x} ${a.y}C${a.x} ${k(a)} ${b.x} ${k(b)} ${b.x} ${b.y}" fill="none" stroke="${c.sim ? voltColor(c.sim, net) : '#666'}" stroke-width="1.600" ${c.sim ? '' : 'stroke-dasharray="5 4"'}/>`; }
  return s;
}
/* c: {doc, net, sim, pressed, measure, shown(o), cls(o)} */
const drawPage = (page, c) => `<rect width="${W}" height="${H}" fill="#fff"/>` + page.objs.map(o => c.shown(o) ? `<g data-id="${esc(o.id)}" class="${c.cls ? c.cls(o) : ''}">${drawObj(o, c)}</g>` : '').join('') + `<g pointer-events="none">${drawExtras(page, c)}</g>`;
