// Document logic without any user interface: symbols, nets, simulation, terminal plan, netlist.
// A component is identified by its designation (ref). Symbol, contact and layout view of K1 all say "K1".
const LIB = {
  source:  {name: 'Netzteil', pre: 'G', val: '24V', pins: ['+', '-']},
  no:      {name: 'Taster (Schließer)', pre: 'S', val: '', pins: ['13', '14']},
  nc:      {name: 'Taster (Öffner)', pre: 'S', val: '', pins: ['11', '12']},
  coil:    {name: 'Relaisspule', pre: 'K', val: '24V', pins: ['A1', 'A2']},
  contact: {name: 'Relaiskontakt', pre: 'K', val: '13/14', pins: ['13', '14']},
  lamp:    {name: 'Leuchte', pre: 'H', val: '24V', pins: ['X1', 'X2']},
  motor:   {name: 'Motor', pre: 'M', val: '24V', pins: ['+', '-']},
  fuse:    {name: 'Sicherung', pre: 'F', val: '4A', pins: ['1', '2']},
  terminal:{name: 'Klemme', pre: 'X', val: '1', pins: ['außen', 'innen']},
  res:     {name: 'Widerstand', pre: 'R', val: '1k', pins: ['1', '2']},
  cap:     {name: 'Kondensator', pre: 'C', val: '100n', pins: ['1', '2']},
  ac:      {name: 'Wechselspannung', pre: 'G', val: '10V 50Hz', pins: ['~', '-']},
  pulse:   {name: 'Rechteckspannung', pre: 'G', val: '5V 1kHz', pins: ['+', '-']},
  ind:     {name: 'Spule (Drossel)', pre: 'L', val: '10m', pins: ['1', '2']},
  diode:   {name: 'Diode', pre: 'D', val: '', pins: ['A', 'K']},
  npn:     {name: 'NPN-Transistor', pre: 'T', val: '100', pins: ['B', 'C', 'E'], at: [[-30, 0], [0, -30], [0, 30]]},
  block:   {name: 'Baugruppe', pre: 'A', val: '', pins: []},
  pot:     {name: 'Potenzial', pre: '', val: 'L+', pins: ['']},
};
const isSwitch = t => t === 'no' || t === 'nc';
const isSource = t => t === 'source' || t === 'ac' || t === 'pulse';
const pinNames = o => o.t === 'block' ? o.pins.map(p => p[0]) : o.t === 'contact' && /^[^/]+\/[^/]+$/.test(o.val || '') ? o.val.split('/') : LIB[o.t].pins;
const rot = (x, y, r) => { switch (((r || 0) % 360 + 360) % 360) { case 90: return [-y, x]; case 180: return [-x, -y]; case 270: return [y, -x]; default: return [x, y]; } };
const BLOCK_X = 50;
function blockPins(names) { const l = Math.ceil(names.length / 2); return names.map((n, i) => [n, i < l ? -BLOCK_X : BLOCK_X, ((i < l ? i : i - l) * 30) - Math.floor((l - 1) / 2) * 30]); }
// Pin positions in drawing coordinates; (dx, dy) points away from the body. o.m mirrors top and bottom.
const pinsOf = o => (o.t === 'pot' ? [[0, 0]] : o.t === 'block' ? o.pins.map(p => [p[1], p[2]]) : LIB[o.t].at || [[0, -30], [0, 30]]).map(([x, y0], i) => {
  const y = o.m ? -y0 : y0, side = Math.abs(x) >= Math.abs(y) && x !== 0;
  const [a, b] = rot(x, y, o.r), [dx, dy] = o.t === 'pot' ? rot(0, 1, o.r) : side ? rot(Math.sign(x), 0, o.r) : rot(0, y > 0 ? 1 : -1, o.r);
  return {x: o.x + a, y: o.y + b, dx: dx || 0, dy: dy || 0, i, name: pinNames(o)[i]};
});
const label = (o, pin) => o.t === 'terminal' ? `${o.ref}:${o.val}` : pin ? `${o.ref}:${pin}` : o.ref;
const onSegment = (p, a, b) => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) < 1e-6 &&
  p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);
const onWire = (p, w) => w.pts.some((a, i) => i && onSegment(p, w.pts[i - 1], a));
const symbols = doc => doc.pages.flatMap(p => p.objs.filter(o => o.k === 'sym'));

// "4k7", "2,2M", "100n", "24V", "10 Ω" -> number
function parseValue(s) {
  const m = /^\s*(\d*)(?:[.,](\d+))?\s*([pnuµmkKMG]?)(\d*)/.exec(s || '');
  if (!m || !(m[1] || m[2])) return NaN;
  const f = {p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9}[m[3]] || 1;
  return parseFloat(`${m[1] || 0}.${m[2] || m[4] || 0}`) * f;
}

/* Conductors that touch form one net. Crossing wires do not connect, a wire ending on another one does.
   Potentials with the same name are connected across all pages. A bridge joins a terminal to the next one. */
function findNets(doc, bridges = true) {
  const up = new Map(), find = k => { if (!up.has(k)) up.set(k, k); while (up.get(k) !== k) k = up.get(k); return k; };
  const join = (a, b) => { a = find(a); b = find(b); if (a !== b) up.set(b, a); };
  const pins = [];
  doc.pages.forEach((page, n) => {
    const key = (x, y) => `${n}|${x}|${y}`, wires = page.objs.filter(o => o.k === 'wire'), pts = [];
    for (const o of page.objs) if (o.k === 'sym') for (const p of pinsOf(o)) {
      pts.push([p.x, p.y]); pins.push({o, page: n, pin: p.name, i: p.i, key: key(p.x, p.y)});
      if (o.t === 'pot') join('pot|' + o.val, key(p.x, p.y));
    }
    for (const w of wires) { for (const p of w.pts) join('w|' + w.id, key(...p)); pts.push(w.pts[0], w.pts[w.pts.length - 1]); }
    for (const w of wires) for (const p of pts) if (onWire(p, w)) join('w|' + w.id, key(...p));
  });
  if (bridges) for (const [a, b] of bridgePairs(doc)) { const pin = o => pins.find(p => p.o === o && p.i === 1).key; join(pin(a), pin(b)); }
  const nets = new Map(); let auto = 0;
  for (const p of pins) {
    p.net = find(p.key);
    if (!nets.has(p.net)) nets.set(p.net, {pins: [], pots: new Set()});
    const n = nets.get(p.net);
    if (p.o.t === 'pot') n.pots.add(p.o.val); else n.pins.push(p);
  }
  for (const n of nets.values()) n.name = n.pots.size ? [...n.pots].join(' = ') : String(++auto);
  const byObj = {}; for (const p of pins) (byObj[p.o.id] ||= [])[p.i] = p.net;
  return {nets, byObj, wire: id => find('w|' + id)};
}

const natural = (a, b) => a.localeCompare(b, 'de', {numeric: true});
const terminals = doc => symbols(doc).filter(o => o.t === 'terminal').sort((a, b) => natural(a.ref, b.ref) || natural(a.val, b.val));
const bridgePairs = doc => { const t = terminals(doc); return t.flatMap((o, i) => o.br && t[i + 1] && t[i + 1].ref === o.ref ? [[o, t[i + 1]]] : []); };
/* One row per terminal: bridge, cable and core, what is connected outside and inside, which potential.
   Targets are wires that really arrive here; what comes over a bridge is shown in its own column. */
function terminalPlan(doc, net = findNets(doc)) {
  const raw = findNets(doc, false), pairs = bridgePairs(doc);
  const targets = (o, i) => {
    const n = raw.nets.get(raw.byObj[o.id][i]);
    return [...n.pins.filter(p => !(p.o.id === o.id && p.i === i)).map(p => label(p.o, p.pin)).sort(natural), ...[...n.pots].map(p => 'Potenzial ' + p)].join(', ');
  };
  return terminals(doc).map(o => {
    const next = pairs.find(p => p[0] === o), prev = pairs.find(p => p[1] === o), c = (doc.cables || {})[o.cab] || {};
    return {id: o.id, strip: o.ref, no: o.val, bridge: next && prev ? '┼' : next ? '┬' : prev ? '┴' : '', bridgeTo: [prev && prev[0].val, next && next[1].val].filter(Boolean).join(', '),
      cable: o.cab || '', core: o.core || '', q: c.q || '', outside: targets(o, 0), inside: targets(o, 1), nets: [...new Set(net.byObj[o.id].map(k => net.nets.get(k).name))].join(' / ')};
  });
}
function cablePlan(doc, net) {
  return terminalPlan(doc, net).filter(r => r.cable).sort((a, b) => natural(a.cable, b.cable)).map(r => ({cable: r.cable, ...{type: '', q: '', len: '', ...(doc.cables || {})[r.cable]}, core: r.core, from: `${r.strip}:${r.no}`, to: r.outside, nets: r.nets}));
}
const CORES = ['WH', 'BN', 'GN', 'YE', 'GY', 'PK', 'BU', 'RD', 'BK', 'VT'];   // order of DIN 47100
/* Selected terminals share one new cable; without a selection every device outside gets its own. */
function assignCables(doc, ids) {
  const rows = terminalPlan(doc).filter(r => r.outside && (ids ? ids.has(r.id) : !r.cable)), groups = new Map(), made = [];
  for (const r of rows) { const k = ids ? '*' : r.outside.split(':')[0]; groups.set(k, [...(groups.get(k) || []), r]); }
  doc.cables ||= {}; const all = symbols(doc);
  for (const g of groups.values()) {
    let n = 1; while (doc.cables['W' + n] || all.some(o => o.cab === 'W' + n)) n++;
    doc.cables['W' + n] = {type: 'LiYY', q: '0,75', len: ''}; made.push('W' + n);
    g.forEach((r, i) => Object.assign(all.find(o => o.id === r.id), {cab: 'W' + n, core: CORES[i] || String(i + 1)}));
  }
  return made;
}
const csvCell = s => { s = String(s); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = rows => '\ufeff' + rows.map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
const terminalCsv = doc => csv([['Leiste', 'Klemme', 'Brücke zu', 'Ziel außen', 'Kabel', 'Ader', 'Querschnitt mm²', 'Ziel innen', 'Netz außen / innen'],
  ...terminalPlan(doc).map(r => [r.strip, r.no, r.bridgeTo, r.outside, r.cable, r.core, r.q, r.inside, r.nets])]);
const cableCsv = doc => csv([['Kabel', 'Typ', 'Querschnitt mm²', 'Länge m', 'Ader', 'Von', 'Nach', 'Netz'], ...cablePlan(doc).map(r => [r.cable, r.type, r.q, r.len, r.core, r.from, r.to, r.nets])]);

function check(doc, net = findNets(doc)) {
  const out = [], seen = new Map();
  for (const o of symbols(doc)) {
    if (o.t === 'pot') continue;
    const id = o.t === 'terminal' ? label(o) : o.t === 'contact' ? `${o.ref}:${o.val}` : o.ref;
    if (seen.has(id)) out.push(`${id} ist doppelt vergeben`); seen.set(id, o);
    net.byObj[o.id].forEach((n, i) => { const x = net.nets.get(n); if (x.pins.length + x.pots.size < 2) out.push(`${label(o)} Anschluss ${pinNames(o)[i]} ist offen`); });
    if (o.t === 'contact' && !symbols(doc).some(c => c.t === 'coil' && c.ref === o.ref)) out.push(`Kontakt ${o.ref} hat keine Spule`);
  }
  const cores = new Set(); for (const o of terminals(doc)) if (o.cab && o.core) { const k = `${o.cab} Ader ${o.core}`; if (cores.has(k)) out.push(`${k} ist doppelt belegt`); cores.add(k); }
  return out;
}

/* Orthogonal route that leaves each pin in the direction the pin points. */
function route(a, b, da, db) {
  const S = 20, [ax, ay] = a, [bx, by] = b, clean = pts => {
    const r = []; for (const p of pts) { const n = r.length; if (n && r[n - 1][0] === p[0] && r[n - 1][1] === p[1]) continue;
      if (n > 1 && ((r[n - 2][0] === r[n - 1][0] && r[n - 1][0] === p[0]) || (r[n - 2][1] === r[n - 1][1] && r[n - 1][1] === p[1]))) r[n - 1] = p; else r.push(p); }
    return r; };
  const g = v => Math.round(v / 10) * 10, mid = (p, q, dp, dq) => dp === dq ? (dp > 0 ? Math.max(p, q) + S : Math.min(p, q) - S) : g((p + q) / 2);
  if (ax === bx || ay === by) return clean([a, b]);
  const va = da && da[1], vb = db && db[1];
  if (va && vb) { const m = mid(ay, by, va, vb); return clean([a, [ax, m], [bx, m], b]); }
  if (da && db && !va && !vb) { const m = mid(ax, bx, da[0], db[0]); return clean([a, [m, ay], [m, by], b]); }
  return clean([a, (da ? va : !vb && db) ? [ax, by] : [bx, ay], b]);
}

function closest(p, w) {
  let best = w.pts[0], d = Infinity;
  w.pts.forEach((b, i) => { if (!i) return; const a = w.pts[i - 1], q = [0, 1].map(c => Math.max(Math.min(a[c], b[c]), Math.min(Math.max(a[c], b[c]), p[c]))), l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l < d) { d = l; best = q; } });
  return best;
}
/* Change objects and keep every wire attached that ended on one of their pins or on a changed wire. */
function transform(objs, ids, change) {
  const set = new Set(ids), moved = new Map(), k = p => p[0] + '|' + p[1];
  const wires = objs.filter(o => o.k === 'wire'), before = new Map(wires.map(w => [w.id, JSON.parse(JSON.stringify(w.pts))]));
  const tees = [], where = o => pinsOf(o).map(p => [p.x, p.y]), same = (p, q) => p[0] === q[0] && p[1] === q[1];
  // Contacts without a wire of their own: pin on pin, and pin on the middle of a wire.
  const parts = objs.filter(o => o.k === 'sym'), touching = [];
  for (const o of parts) where(o).forEach((p, i) => {
    for (const w of wires) if (onWire(p, w) && !same(p, w.pts[0]) && !same(p, w.pts[w.pts.length - 1])) touching.push([o, i, w]);
    if (set.has(o.id)) for (const q of parts) if (!set.has(q.id)) where(q).forEach((r, j) => { if (same(p, r)) touching.push([o, i, q, j]); });
  });
  for (const w of wires) for (const e of [0, w.pts.length - 1]) for (const h of wires) if (h !== w && onWire(w.pts[e], h)) tees.push([w, e ? 1 : 0, h]);
  for (const o of objs) if (set.has(o.id)) {
    const old = o.k === 'sym' ? pinsOf(o) : [];
    change(o); if (o.k === 'sym') pinsOf(o).forEach((p, i) => moved.set(k([old[i].x, old[i].y]), [p.x, p.y]));
  }
  const drag = (w, e, to) => {
    const p = w.pts, n = p.length, i = e ? n - 1 : 0, j = e ? n - 2 : 1, was = p[i];
    if (was[0] === to[0] && was[1] === to[1]) return;
    const vertical = was[0] === p[j][0];
    p[i] = to;
    if (n === 2) { if (to[0] !== p[j][0] && to[1] !== p[j][1]) { const m = Math.round((vertical ? to[1] + p[j][1] : to[0] + p[j][0]) / 20) * 10; const mids = vertical ? [[p[0][0], m], [p[1][0], m]] : [[m, p[0][1]], [m, p[1][1]]]; p.splice(1, 0, ...mids); } }
    else if (vertical) p[j] = [to[0], p[j][1]]; else p[j] = [p[j][0], to[1]];
  };
  for (const w of wires) if (!set.has(w.id)) for (const e of [0, 1]) { const to = moved.get(k(w.pts[e ? w.pts.length - 1 : 0])); if (to) drag(w, e, to); }
  for (let n = 0; n < 3; n++) for (const [w, e, h] of tees) {
    const p = w.pts[e ? w.pts.length - 1 : 0]; if (set.has(w.id) || onWire(p, h)) continue;
    drag(w, e, closest(p, h));
  }
  for (const [o, i, h, j] of touching) {
    const a = pinsOf(o)[i], p = [a.x, a.y], b = h.k === 'wire' ? null : pinsOf(h)[j], q = b ? [b.x, b.y] : onWire(p, h) ? p : closest(p, h);
    if (!same(p, q)) objs.push({id: 'w' + Math.random().toString(36).slice(2, 11), k: 'wire', anim: [], pts: route(p, q, [a.dx, a.dy], b && [b.dx, b.dy])});
  }
  return wires.filter(w => JSON.stringify(before.get(w.id)) !== JSON.stringify(w.pts)).map(w => w.id);
}

/* Shortest tree per net between the pads of the layout view (air wires). */
function airWires(pads) {
  const by = new Map(), out = []; for (const p of pads) (by.get(p.net) || by.set(p.net, []).get(p.net)).push(p);
  for (const [net, list] of by) { const done = [list[0]], rest = list.slice(1);
    while (rest.length) { let b = [Infinity]; for (const a of done) rest.forEach((q, i) => { const d = Math.hypot(a.x - q.x, a.y - q.y); if (d < b[0]) b = [d, a, q, i]; }); rest.splice(b[3], 1); done.push(b[2]); if (b[0] > 0) out.push({net, a: b[1], b: b[2]}); } }
  return out;
}

const nextRef = (doc, t) => {
  const s = symbols(doc);
  if (t === 'pot') return {ref: '', val: 'L+'};
  if (t === 'terminal') { const last = s.filter(o => o.t === t).pop(), ref = last ? last.ref : 'X1'; return {ref, val: String(1 + Math.max(0, ...s.filter(o => o.t === t && o.ref === ref).map(o => parseInt(o.val) || 0)))}; }
  if (t === 'contact') { const c = s.filter(o => o.t === 'coil').pop(), ref = c ? c.ref : 'K1', n = s.filter(o => o.t === t && o.ref === ref).length + 1; return {ref, val: `${n}3/${n}4`}; }
  const pre = LIB[t].pre; return {ref: pre + (1 + Math.max(0, ...s.filter(o => o.ref?.startsWith(pre)).map(o => parseInt(o.ref.slice(pre.length)) || 0))), val: LIB[t].val};
};
if (typeof module !== 'undefined') module.exports = {LIB, natural, terminals, isSwitch, isSource, pinsOf, blockPins, parseValue, findNets, terminalPlan, cablePlan, assignCables, terminalCsv, cableCsv, check, route, transform, airWires, nextRef, label, symbols, bridgePairs};
