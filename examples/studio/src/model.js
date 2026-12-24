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
  pot:     {name: 'Potenzial', pre: '', val: 'L+', pins: ['']},
};
const isSwitch = t => t === 'no' || t === 'nc';
const pinNames = o => o.t === 'contact' && /^[^/]+\/[^/]+$/.test(o.val || '') ? o.val.split('/') : LIB[o.t].pins;
const rot = (x, y, r) => { switch (((r || 0) % 360 + 360) % 360) { case 90: return [-y, x]; case 180: return [-x, -y]; case 270: return [y, -x]; default: return [x, y]; } };
const pinsOf = o => (o.t === 'pot' ? [[0, 0]] : [[0, -30], [0, 30]]).map(([x, y], i) => {
  const [a, b] = rot(x, y, o.r), [dx, dy] = rot(0, o.t === 'pot' ? 1 : i ? 1 : -1, o.r);
  return {x: o.x + a, y: o.y + b, dx, dy, i, name: pinNames(o)[i]};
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
   Potentials with the same name are connected across all pages. */
function findNets(doc) {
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

/* DC operating point by nodal analysis. Relays are iterated until they settle, starting from their
   previous position, so that a latching circuit really latches. */
function simulate(doc, pressed = {}, relays = {}) {
  const net = findNets(doc), parts = symbols(doc).filter(o => o.t !== 'pot');
  const sources = parts.filter(o => o.t === 'source');
  if (!sources.length) return null;
  const ids = [...net.nets.keys()], at = new Map(ids.map((k, i) => [k, i])), N = ids.length;
  const zero = ids.find(k => net.nets.get(k).pots.has('0V') || net.nets.get(k).pots.has('GND')) || net.byObj[sources[0].id][1];
  const rated = o => parseValue(o.val) || 24;
  let k = {...relays}, V, I, settled = false;
  for (let round = 0; round < 12 && !settled; round++) {
    const A = ids.map((_, i) => { const r = new Float64Array(N + 1); r[i] = 1e-9; return r; });
    A[at.get(zero)][at.get(zero)] += 1e6;
    const g = o => {
      switch (o.t) {
        case 'source': return 100;
        case 'no': return pressed[o.ref] ? 1000 : 0;
        case 'nc': return pressed[o.ref] ? 0 : 1000;
        case 'contact': return k[o.ref] ? 1000 : 0;
        case 'fuse': case 'terminal': return 1000;
        case 'coil': return 1 / 480; case 'lamp': return 1 / 96; case 'motor': return 1 / 24;
        case 'res': { const r = parseValue(o.val); return r >= 0 ? 1 / Math.max(r, 1e-3) : 0; }
      } return 0; };
    for (const o of parts) {
      const [a, b] = net.byObj[o.id].map(n => at.get(n)), G = g(o);
      if (!G || a === b) continue;
      A[a][a] += G; A[b][b] += G; A[a][b] -= G; A[b][a] -= G;
      if (o.t === 'source') { const j = G * rated(o); A[a][N] += j; A[b][N] -= j; }
    }
    V = gauss(A, N); I = {};
    for (const o of parts) {
      const [a, b] = net.byObj[o.id].map(n => V[at.get(n)]);
      I[o.id] = o.t === 'source' ? 100 * (rated(o) - (a - b)) : (a - b) * g(o);
      if (o.t === 'source' && net.byObj[o.id][0] === net.byObj[o.id][1]) I[o.id] = 100 * rated(o);
    }
    const next = {};
    for (const o of parts) if (o.t === 'coil') { const [a, b] = net.byObj[o.id]; next[o.ref] = Math.abs(V[at.get(a)] - V[at.get(b)]) > .6 * rated(o); }
    settled = Object.keys(next).every(r => !!next[r] === !!k[r]); k = next;
  }
  const volt = n => at.has(n) ? V[at.get(n)] : 0;
  return {net, volt, current: I, relays: k, settled, short: sources.some(o => Math.abs(I[o.id]) > 50),
    drop: o => { const [a, b] = net.byObj[o.id]; return volt(a) - volt(b); }, rated};
}
function gauss(A, N) {
  for (let c = 0; c < N; c++) {
    let p = c; for (let r = c + 1; r < N; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = c + 1; r < N; r++) { const f = A[r][c] / A[c][c]; if (f) for (let j = c; j <= N; j++) A[r][j] -= f * A[c][j]; }
  }
  const x = new Float64Array(N);
  for (let r = N - 1; r >= 0; r--) { let s = A[r][N]; for (let j = r + 1; j < N; j++) s -= A[r][j] * x[j]; x[r] = s / A[r][r]; }
  return x;
}

/* One row per terminal: what is connected outside, what inside, which potential. */
function terminalPlan(doc, net = findNets(doc)) {
  const cmp = (a, b) => a.localeCompare(b, 'de', {numeric: true});
  const side = (o, i) => {
    const n = net.nets.get(net.byObj[o.id][i]);
    return [...n.pins.filter(p => !(p.o.id === o.id && p.i === i)).map(p => label(p.o, p.pin)).sort(cmp),
      ...[...n.pots].map(p => 'Potenzial ' + p)].join(', ');
  };
  return symbols(doc).filter(o => o.t === 'terminal').sort((a, b) => cmp(a.ref, b.ref) || cmp(a.val, b.val)).map(o => ({
    strip: o.ref, no: o.val, outside: side(o, 0), inside: side(o, 1),
    nets: [...new Set(net.byObj[o.id].map(k => net.nets.get(k).name))].join(' / ')}));
}
const csvCell = s => { s = String(s); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const terminalCsv = doc => '\ufeff' + [['Leiste', 'Klemme', 'Ziel außen', 'Ziel innen', 'Netz außen / innen'],
  ...terminalPlan(doc).map(r => [r.strip, r.no, r.outside, r.inside, r.nets])].map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n';

function check(doc, net = findNets(doc)) {
  const out = [], seen = new Map();
  for (const o of symbols(doc)) {
    if (o.t === 'pot') continue;
    const id = o.t === 'terminal' ? label(o) : o.t === 'contact' ? `${o.ref}:${o.val}` : o.ref;
    if (seen.has(id)) out.push(`${id} ist doppelt vergeben`); seen.set(id, o);
    net.byObj[o.id].forEach((n, i) => { const x = net.nets.get(n); if (x.pins.length + x.pots.size < 2) out.push(`${label(o)} Anschluss ${pinNames(o)[i]} ist offen`); });
    if (o.t === 'contact' && !symbols(doc).some(c => c.t === 'coil' && c.ref === o.ref)) out.push(`Kontakt ${o.ref} hat keine Spule`);
  }
  return out;
}

/* Resistive DC netlist for ngspice / Qucs-S in the present switch position. */
function spice(doc, pressed = {}, relays = {}) {
  const sim = simulate(doc, pressed, relays), net = sim ? sim.net : findNets(doc), k = sim ? sim.relays : {};
  const first = symbols(doc).find(o => o.t === 'source');
  const zero = [...net.nets].find(([, n]) => n.pots.has('0V') || n.pots.has('GND'))?.[0] ?? (first && net.byObj[first.id][1]);
  const num = new Map([...net.nets.keys()].filter(n => n !== zero).map((n, i) => [n, i + 1]));
  const node = n => n === zero ? 0 : num.get(n), lines = ['* ' + String(doc.title).replace(/\s+/g, ' ')], used = {};
  for (const [n, i] of num) lines.push(`* Knoten ${i} = ${net.nets.get(n).name}`);
  const name = (c, o) => { const b = c + label(o).replace(/\W/g, '_'); used[b] = (used[b] || 0) + 1; return used[b] > 1 ? b + '_' + used[b] : b; };
  for (const o of symbols(doc)) {
    if (o.t === 'pot') continue;
    const [a, b] = net.byObj[o.id].map(node), v = parseValue(o.val);
    const on = {no: pressed[o.ref], nc: !pressed[o.ref], contact: k[o.ref]};
    if (o.t === 'source') lines.push(`${name('V', o)} ${a} ${b} DC ${v || 24}`);
    else if (o.t === 'cap') lines.push(`${name('C', o)} ${a} ${b} ${v || 1e-7}`);
    else lines.push(`${name('R', o)} ${a} ${b} ${o.t === 'res' ? Math.max(v, 1e-3) || 1e12 : {coil: 480, lamp: 96, motor: 24}[o.t] || (o.t in on ? on[o.t] ? 1e-3 : 1e12 : 1e-3)}`);
  }
  return [...lines, '.options rshunt=1e12', '.op', '.end', ''].join('\n');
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

/* Change objects and keep every wire attached that ended on one of their pins or on a changed wire. */
function transform(objs, ids, change) {
  const set = new Set(ids), moved = new Map(), k = p => p[0] + '|' + p[1];
  const wires = objs.filter(o => o.k === 'wire'), before = new Map(wires.map(w => [w.id, JSON.parse(JSON.stringify(w.pts))]));
  const tees = [];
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
    let best, d = Infinity;
    h.pts.forEach((b, i) => { if (!i) return; const a = h.pts[i - 1], q = [0, 1].map(c => Math.max(Math.min(a[c], b[c]), Math.min(Math.max(a[c], b[c]), p[c]))), l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l < d) { d = l; best = q; } });
    if (best) drag(w, e, best);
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
if (typeof module !== 'undefined') module.exports = {LIB, pinsOf, parseValue, findNets, simulate, terminalPlan, terminalCsv, check, spice, route, transform, airWires, nextRef, label, symbols};
