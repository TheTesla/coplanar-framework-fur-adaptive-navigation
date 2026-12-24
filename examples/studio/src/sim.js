// Circuit simulation: operating point for live drawings, time response for diagrams, SPICE export.
// Nodal analysis; diodes and transistors by Newton iteration, capacitors and coils by Gear's method.
if (typeof module !== 'undefined') Object.assign(globalThis, require('./model.js'));
const VT = .025852, IS = {diode: 1e-14, npn: 1e-16}, GMIN = 1e-9;
const RATED_R = {coil: 480, lamp: 96, motor: 24};
const firstNumber = s => { const m = /[\d.,]+\s*[pnuµmkM]?/.exec(s || ''); return m ? parseValue(m[0]) : NaN; };
const rated = o => o.t === 'ac' || o.t === 'pulse' ? firstNumber(o.val) || 1 : parseValue(o.val) || 24;
// "10V 50Hz 90°" and "5V 1kHz 25%"
function waveform(o) {
  const f = /([\d.,]+\s*[pnuµmkMG]?)\s*Hz/i.exec(o.val || ''), a = rated(o), hz = f ? parseValue(f[1]) || 50 : o.t === 'ac' ? 50 : 1000;
  const deg = /(-?[\d.,]+)\s*°/.exec(o.val || ''), duty = /([\d.,]+)\s*%/.exec(o.val || '');
  return {a, hz, phase: deg ? parseFloat(deg[1].replace(',', '.')) : 0, duty: duty ? Math.min(100, parseFloat(duty[1].replace(',', '.'))) / 100 : .5};
}
function gauss(A, N) {
  for (let c = 0; c < N; c++) {
    let p = c; for (let r = c + 1; r < N; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (p !== c) [A[c], A[p]] = [A[p], A[c]];
    const P = A[c]; for (let r = c + 1; r < N; r++) { const R = A[r]; if (R[c]) { const f = R[c] / P[c]; for (let j = c; j <= N; j++) if (P[j]) R[j] -= f * P[j]; } }
  }
  const x = new Float64Array(N);
  for (let r = N - 1; r >= 0; r--) { let s = A[r][N]; for (let j = r + 1; j < N; j++) s -= A[r][j] * x[j]; x[r] = s / A[r][r]; }
  return x;
}
const zeroNet = net => [...net.nets.keys()].find(k => ['0V', 'GND', 'gnd'].some(z => net.nets.get(k).pots.has(z)));
/* Parts that can influence the wanted signals: connected other than through 0V, or by a relay. */
function relevant(doc, net, text) {
  const parts = symbols(doc).filter(o => o.t !== 'pot' && o.t !== 'block'), zero = zeroNet(net), wires = o => net.byObj[o.id].filter(k => k !== zero), onNet = new Map(), byRef = new Map();
  for (const o of parts) { for (const k of wires(o)) (onNet.get(k) || onNet.set(k, []).get(k)).push(o); if (o.t === 'coil' || o.t === 'contact') (byRef.get(o.ref) || byRef.set(o.ref, []).get(o.ref)).push(o); }
  const names = names_(text), refs = new Set(names.flatMap(n => [n, n.replace(/\.I$/i, ''), n.replace(/:[^:]*$/, ''), n.replace(/:[^:]*$/, '').replace(/\.I$/i, '')]));
  const todo = [...parts.filter(o => refs.has(o.ref)), ...[...net.nets].filter(([, n]) => names.some(x => n.pots.has(x))).flatMap(([k]) => onNet.get(k) || [])], seen = new Set(todo);
  while (todo.length) { const o = todo.pop(); for (const q of [...wires(o).flatMap(k => onNet.get(k)), ...(o.t === 'coil' || o.t === 'contact' ? byRef.get(o.ref) : [])]) if (!seen.has(q)) { seen.add(q); todo.push(q); } }
  return new Set([...seen].map(o => o.id));
}
const names_ = text => String(text).split(/[,;]/).map(s => s.trim()).filter(Boolean).slice(0, 6);
function prepare(doc, pressed, only) {
  const net = findNets(doc), parts = symbols(doc).filter(o => o.t !== 'pot' && o.t !== 'block' && (!only || only.has(o.id))), sources = parts.filter(o => isSource(o.t));
  if (!sources.length) return null;
  const ids = only ? [...new Set([...parts.flatMap(o => net.byObj[o.id]), ...(zeroNet(net) ? [zeroNet(net)] : [])])] : [...net.nets.keys()], at = new Map(ids.map((k, i) => [k, i])), N = ids.length;
  const zero = at.get(zeroNet(net) || net.byObj[sources[0].id][1]);
  const list = parts.map(o => ({o, n: net.byObj[o.id].map(k => at.get(k)), w: o.t === 'ac' || o.t === 'pulse' ? waveform(o) : null, val: parseValue(o.val), rated: rated(o)}));
  return {net, parts, sources, at, N, zero, list, pressed, curved: list.some(p => p.o.t === 'diode' || p.o.t === 'npn')};
}
const conductance = (p, k, pressed) => { const o = p.o; switch (o.t) {
  case 'no': return pressed[o.ref] ? 1000 : 0; case 'nc': return pressed[o.ref] ? 0 : 1000; case 'contact': return k[o.ref] ? 1000 : 0;
  case 'fuse': case 'terminal': return 1000; case 'coil': case 'lamp': case 'motor': return 1 / RATED_R[o.t];
  case 'res': return p.val >= 0 ? 1 / Math.max(p.val, 1e-3) : 0; } return 0; };
const vcrit = is => VT * Math.log(VT / (Math.SQRT2 * is));
const limit = (v, old, is) => { const c = vcrit(is); if (v > c && Math.abs(v - old) > 2 * VT) return old > 0 ? (1 + (v - old) / VT > 0 ? old + VT * Math.log(1 + (v - old) / VT) : c) : VT * Math.log(v / VT); return v; };
/* One solution. src(p): source voltage, react(p): {g, i} companion of capacitor/coil. Returns voltages and currents. */
function solve(P, k, src, react, guess) {
  const {N, list, zero} = P, junction = guess ? guess.junction.map(a => a.slice()) : list.map(() => [0, 0]);
  let V = guess ? guess.V : new Float64Array(N), I, ok = false;
  for (let it = 0; it < (P.curved ? 100 : 1) && !ok; it++) {
    const A = []; for (let i = 0; i < N; i++) { const r = new Float64Array(N + 1); r[i] = GMIN; A.push(r); }
    A[zero][zero] += 1e6; I = new Array(list.length); let limited = false;
    const g2 = (a, b, g) => { A[a][a] += g; A[b][b] += g; A[a][b] -= g; A[b][a] -= g; }, inj = (a, b, i) => { A[a][N] -= i; A[b][N] += i; };   // i flows a -> b
    const cur = [];
    list.forEach((p, q) => {
      const [a, b, e] = p.n, t = p.o.t;
      if (isSource(t)) { const v = src(p, q); if (a !== b) { g2(a, b, 100); inj(a, b, -100 * v); } cur[q] = V => 100 * (v - (V[a] - V[b])); }
      else if (t === 'cap' || t === 'ind') { const c = react(p, q); g2(a, b, c.g); inj(a, b, c.i); cur[q] = V => (V[a] - V[b]) * c.g + c.i; }
      else if (t === 'diode') {
        const j = junction[q], v = limit(V[a] - V[b], j[0], IS.diode); if (Math.abs(v - (V[a] - V[b])) > 1e-6) limited = true; j[0] = v;
        const x = IS.diode * Math.exp(Math.min(v / VT, 80)), g = x / VT + 1e-12, i = x - IS.diode; g2(a, b, g); inj(a, b, i - g * v); cur[q] = V => i + g * (V[a] - V[b] - v);
      } else if (t === 'npn') {
        const j = junction[q], be = limit(V[a] - V[e], j[0], IS.npn), bc = limit(V[a] - V[b], j[1], IS.npn);
        if (Math.abs(be - (V[a] - V[e])) + Math.abs(bc - (V[a] - V[b])) > 1e-6) limited = true; j[0] = be; j[1] = bc;
        const F = p.val > 0 ? p.val : 100, xf = IS.npn * Math.exp(Math.min(be / VT, 80)), xr = IS.npn * Math.exp(Math.min(bc / VT, 80)), gf = xf / VT + 1e-12, gr = xr / VT + 1e-12;
        const f = xf - IS.npn, r = xr - IS.npn;                                       // ic = f - 2r, ib = f/F + r (reverse gain 1)
        const row = (n, cf, cr, i0) => { A[n][a] += cf * gf + cr * gr; A[n][e] -= cf * gf; A[n][b] -= cr * gr; A[n][N] -= i0 - cf * gf * be - cr * gr * bc; };
        row(b, 1, -2, f - 2 * r); row(a, 1 / F, 1, f / F + r); row(e, -1 - 1 / F, 1, -(f - 2 * r) - (f / F + r)); cur[q] = () => f - 2 * r;
      } else { const g = conductance(p, k, P.pressed); if (g && a !== b) g2(a, b, g); cur[q] = V => a === b ? 0 : (V[a] - V[b]) * g; }
    });
    const X = gauss(A, N); let d = 0; for (let i = 0; i < N; i++) d = Math.max(d, Math.abs(X[i] - V[i]) / (1 + Math.abs(X[i]))); V = X;
    ok = !P.curved || (!limited && d < 1e-6);
    I = cur.map(f => f(V));
  }
  return {V, I, ok, junction};
}
const pull = (P, s, k) => { let same = true; const next = {}; for (const p of P.list) if (p.o.t === 'coil') { next[p.o.ref] = Math.abs(s.V[p.n[0]] - s.V[p.n[1]]) > .6 * p.rated; if (next[p.o.ref] !== !!k[p.o.ref]) same = false; } return [next, same]; };
// What the drawing asks for: voltage of a net, voltage across and current through a part.
const view_ = (P, s, k) => ({net: P.net, has: n => P.at.has(n), sources: P.sources, relays: k, rated, volt: n => P.at.has(n) ? s.V[P.at.get(n)] : 0,
  drop: o => { const [a, b, e] = P.net.byObj[o.id].map(n => s.V[P.at.get(n)]); return o.t === 'npn' ? b - e : a - b; }, current: Object.fromEntries(P.list.map((p, i) => [p.o.id, s.I[i]]))});

/* Operating point. Relays start from their previous position, so a latching circuit really latches.
   Alternating sources count with their effective value, square waves with their high level. */
function simulate(doc, pressed = {}, relays = {}) {
  const P = prepare(doc, pressed); if (!P) return null;
  let k = {...relays}, s, settled = false;
  for (let round = 0; round < 12 && !settled; round++) {
    s = solve(P, k, p => p.o.t === 'ac' ? p.w.a / Math.SQRT2 : p.rated, p => p.o.t === 'cap' ? {g: 0, i: 0} : {g: 1000, i: 0}, s); [k, settled] = pull(P, s, k);
  }
  return {...view_(P, s, k), settled, ok: s.ok, short: P.list.some((p, i) => isSource(p.o.t) && (Math.abs(s.I[i]) > 50 || p.n[0] === p.n[1]))};
}

/* Time response from 0 to T, everything discharged at the start. frame(i) looks like the result of simulate(). */
function transient(doc, pressed, T, relays = {}, {budget = 4000, only} = {}) {
  const P = prepare(doc, pressed, only), end = Date.now() + budget; if (!P || !(T > 0)) return null;
  const fmax = Math.max(0, ...P.list.filter(p => p.w).map(p => p.w.hz)), FRAMES = 600, sub = Math.max(1, Math.min(12, Math.ceil(T * fmax * 60 / FRAMES))), n = FRAMES * sub, h = T / n;
  if (T * fmax > 300) return {dense: true, T, most: 300 / fmax};      // more periods than points to draw them
  const level = (p, t) => { if (!p.w) return p.rated; const {a, hz, phase, duty} = p.w; return p.o.t === 'ac' ? a * Math.sin(2 * Math.PI * hz * t + phase * Math.PI / 180) : (t * hz + 1e-9) % 1 < duty ? a : 0; };
  const last = P.list.map(() => [0, 0, 0]);          // state one and two steps ago, companion history
  let k = {...relays}, s, ok = true, order = 1, before = P.list.map(p => p.w ? level(p, 0) : 0); const frames = [];
  const value = p => Math.max(p.val || (p.o.t === 'cap' ? 1e-7 : 1e-2), 1e-15);
  s = solve(P, k, p => level(p, 0), p => p.o.t === 'cap' ? {g: 1e4, i: 0} : {g: 0, i: 0}); frames.push({V: s.V, I: s.I, k});
  for (let i = 1; i <= n; i++) {
    if (i % 16 === 0 && Date.now() > end) return {slow: true, T};
    const t = i * h, now = P.list.map(p => p.w ? level(p, t) : 0); if (P.list.some((p, q) => p.o.t === 'pulse' && now[q] !== before[q])) order = 1; before = now;
    s = solve(P, k, (p, q) => p.w ? now[q] : p.rated, (p, q) => {
      const [x1, x2] = last[q], v = value(p);
      if (p.o.t === 'cap') return order === 1 ? {g: v / h, i: -v / h * x1} : {g: 1.5 * v / h, i: -v / h * (2 * x1 - .5 * x2)};
      return order === 1 ? {g: h / v, i: x1} : {g: h / v / 1.5, i: (2 * x1 - .5 * x2) / 1.5};
    }, s);
    ok = ok && s.ok; const S = s; P.list.forEach((p, q) => { const x = p.o.t === 'cap' ? S.V[p.n[0]] - S.V[p.n[1]] : p.o.t === 'ind' ? S.I[q] : 0; last[q] = [x, last[q][0]]; }); order = 2;
    const [next, same] = pull(P, s, k); if (!same) { k = next; order = 1; }
    if (i % sub === 0) frames.push({V: s.V, I: s.I, k});
  }
  return {T, ok, n: frames.length, frames, P, frame: i => { const f = frames[Math.max(0, Math.min(frames.length - 1, i))]; return {...view_(P, f, f.k), moving: true, settled: true}; }};
}
/* "Ua, R1, R1.I, K1:A1" -> curves. A potential gives its voltage, a part the voltage across it, .I its current. */
function signals(doc, tr, text) {
  const net = tr.P.net, idx = tr.P.at;
  return names_(text).map(name => {
    const key = [...net.nets].find(([k, n]) => n.pots.has(name) && idx.has(k)), c = /^(.*)\.I$/i.exec(name), pin = /^(.*):([^:]+)$/.exec(name);
    if (key) return {name, unit: 'V', y: tr.frames.map(f => f.V[idx.get(key[0])])};
    if (c) { const q = tr.P.list.findIndex(p => (p.o.t === 'terminal' ? label(p.o) : p.o.ref) === c[1]); if (q >= 0) return {name: `I(${c[1]})`, unit: 'A', y: tr.frames.map(f => f.I[q])}; }
    const o = tr.P.parts.find(q => q.ref === name && q.t !== 'pot' && q.t !== 'contact' && q.t !== 'terminal' && q.t !== 'block'); if (o) { const [a, b, e] = net.byObj[o.id].map(n => idx.get(n)); return {name, unit: 'V', y: tr.frames.map(f => o.t === 'npn' ? f.V[b] - f.V[e] : f.V[a] - f.V[b])}; }
    if (pin) for (const q of tr.P.parts) if (q.ref === pin[1]) { const i = q.t === 'terminal' ? (q.val === pin[2] ? 1 : -1) : pinsOf(q).findIndex(p => p.name === pin[2]); if (i >= 0) return {name, unit: 'V', y: tr.frames.map(f => f.V[idx.get(net.byObj[q.id][i])])}; }
    return {name, missing: true};
  });
}

/* Netlist for ngspice / Qucs-S in the present switch position; with T as time response, otherwise as operating point. */
function spice(doc, pressed = {}, relays = {}, T = 0) {
  const sim = simulate(doc, pressed, relays), net = sim ? sim.net : findNets(doc), k = sim ? sim.relays : {}, parts = symbols(doc).filter(o => o.t !== 'pot');
  const first = parts.find(o => isSource(o.t)), zero = [...net.nets].find(([, n]) => ['0V', 'GND', 'gnd'].some(z => n.pots.has(z)))?.[0] ?? (first && net.byObj[first.id][1]);
  const num = new Map([...net.nets.keys()].filter(n => n !== zero).map((n, i) => [n, i + 1])), node = n => n === zero ? 0 : num.get(n);
  const lines = ['* ' + String(doc.title).replace(/\s+/g, ' ')], used = {}, one = s => String(s).replace(/\s+/g, ' ');
  for (const [n, i] of num) lines.push(`* Knoten ${i} = ${one(net.nets.get(n).name)}`);
  const name = (c, o) => { const b = c + label(o).replace(/\W/g, '_'); used[b] = (used[b] || 0) + 1; return used[b] > 1 ? b + '_' + used[b] : b; };
  for (const o of parts) {
    const [a, b, e] = net.byObj[o.id].map(node), v = parseValue(o.val), w = o.t === 'ac' || o.t === 'pulse' ? waveform(o) : null, on = {no: pressed[o.ref], nc: !pressed[o.ref], contact: k[o.ref]};
    if (o.t === 'source') lines.push(`${name('V', o)} ${a} ${b} DC ${rated(o)}`);
    else if (o.t === 'ac') lines.push(`${name('V', o)} ${a} ${b} DC ${w.a / Math.SQRT2} SIN(0 ${w.a} ${w.hz} 0 0 ${w.phase})`);
    else if (o.t === 'pulse') lines.push(`${name('V', o)} ${a} ${b} DC ${w.a} PULSE(0 ${w.a} 0 ${1e-6 / w.hz} ${1e-6 / w.hz} ${w.duty / w.hz} ${1 / w.hz})`);
    else if (o.t === 'cap') lines.push(`${name('C', o)} ${a} ${b} ${v || 1e-7}`);
    else if (o.t === 'ind') lines.push(`${name('L', o)} ${a} ${b} ${v || 1e-2}`);
    else if (o.t === 'diode') lines.push(`${name('D', o)} ${a} ${b} STUDIO_D`);
    else if (o.t === 'npn') lines.push(`${name('Q', o)} ${b} ${a} ${e} STUDIO_N${v > 0 ? v : 100}`);
    else if (o.t === 'block') lines.push(`* ${one(o.ref)} ${one(o.val)}: nicht simuliert, Knoten ${net.byObj[o.id].map(node).join(' ')}`);
    else lines.push(`${name('R', o)} ${a} ${b} ${o.t === 'res' ? v >= 0 ? Math.max(v, 1e-3) : 1e12 : RATED_R[o.t] || (o.t in on ? on[o.t] ? 1e-3 : 1e12 : 1e-3)}`);
  }
  if (parts.some(o => o.t === 'diode')) lines.push('.model STUDIO_D D(IS=1e-14)');
  for (const f of new Set(parts.filter(o => o.t === 'npn').map(o => parseValue(o.val) > 0 ? parseValue(o.val) : 100))) lines.push(`.model STUDIO_N${f} NPN(IS=1e-16 BF=${f} BR=1)`);
  return [...lines, '.options rshunt=1e12', T > 0 ? `.tran ${T / 600} ${T} 0 ${T / 2000} uic` : '.op', '.end', ''].join('\n');
}
if (typeof module !== 'undefined') module.exports = {...require('./model.js'), simulate, transient, relevant, signals, spice, waveform};
