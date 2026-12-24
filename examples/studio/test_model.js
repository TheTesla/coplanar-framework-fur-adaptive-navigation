const test = require('node:test'), assert = require('node:assert'), {execFileSync} = require('child_process');
const M = require('./src/import.js'), {SAMPLES} = require('./src/samples.js');
const near = (a, b, e = .05) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);
const byRef = (doc, ref, t) => M.symbols(doc).find(o => o.ref === ref && (!t || o.t === t));

test('values', () => { near(M.parseValue('4k7'), 4700); near(M.parseValue('2,2M'), 2.2e6, 1); near(M.parseValue('10 Ω'), 10); near(M.parseValue('100n') * 1e9, 100); assert.ok(isNaN(M.parseValue('abc'))); });

test('latching circuit: press, hold, stop', () => {
  const d = SAMPLES.latch.make(), motor = byRef(d, 'M1');
  let s = M.simulate(d); assert.ok(!s.relays.K1 && s.settled); near(s.drop(motor), 0);
  s = M.simulate(d, {S2: true}, s.relays); assert.ok(s.relays.K1); near(s.drop(motor), 24, .1);
  s = M.simulate(d, {}, s.relays); assert.ok(s.relays.K1, 'holds itself'); near(s.drop(motor), 24, .1);
  s = M.simulate(d, {S1: true}, s.relays); assert.ok(!s.relays.K1); near(s.drop(motor), 0);
  s = M.simulate(d, {}, s.relays); assert.ok(!s.relays.K1, 'stays off');
});

test('terminal plan', () => {
  const p = M.terminalPlan(SAMPLES.latch.make());
  assert.deepEqual(p.map(r => r.strip + r.no), ['X11', 'X12', 'X13', 'X14', 'X15', 'X16']);
  assert.deepEqual([p[0].outside, p[1].outside, p[1].inside, p[3].outside, p[4].outside], ['S1:11', 'S1:12, S2:13', 'K1:13', 'M1:+', 'M1:-']);
  assert.match(p[0].inside, /F1:1.*Potenzial L\+/); assert.equal(p[2].inside, 'K1:14, K1:A1');
});

test('csv is quoted and cannot smuggle formulas', () => {
  const d = SAMPLES.latch.make(); byRef(d, 'M1').ref = '=cmd;"x"';
  assert.match(M.terminalCsv(d), /"'=cmd;""x"":\+"/);
});

test('crossing wires stay apart, touching ends connect', () => {
  const w = (id, ...pts) => ({id, k: 'wire', pts}), d = {pages: [{objs: [w('a', [0, 0], [100, 0]), w('b', [50, -50], [50, 50]), w('c', [20, 0], [20, 80])]}]};
  const n = M.findNets(d); assert.notEqual(n.wire('a'), n.wire('b')); assert.equal(n.wire('a'), n.wire('c'));
});

test('samples have no open pins', () => {
  assert.deepEqual(M.check(SAMPLES.latch.make()), []); assert.deepEqual(M.check(SAMPLES.divider.make()), []);
});

test('moving and rotating never changes the circuit', () => {
  const sig = d => { const n = M.findNets(d); return JSON.stringify([...n.nets.values()].map(x => [...x.pins.map(p => M.label(p.o, p.pin) + p.i + p.o.val), ...x.pots].sort()).sort()); };
  for (const o0 of SAMPLES.latch.make().pages[1].objs.filter(o => o.k === 'sym' && o.t !== 'pot'))
    for (const [dx, dy] of [[0, 0], [10, 0], [-20, 10]]) {
      const d = SAMPLES.latch.make(), objs = d.pages[1].objs, o = objs.find(x => x.t === o0.t && x.ref === o0.ref && x.val === o0.val), was = sig(d);
      M.transform(objs, [o.id], q => { q.x += dx; q.y += dy; });
      for (const w of objs.filter(q => q.k === 'wire')) w.pts.forEach((p, i) => i && assert.ok(p[0] === w.pts[i - 1][0] || p[1] === w.pts[i - 1][1], 'orthogonal'));
      assert.equal(sig(d), was, `${o.ref} ${o.val} ${dx},${dy}`);
    }
});

test('short circuit is reported', () => {
  const d = {title: '', pages: [{objs: [{id: 'g', k: 'sym', t: 'source', ref: 'G1', val: '24V', x: 0, y: 0, r: 0}, {id: 'w', k: 'wire', pts: [[0, -30], [40, -30], [40, 30], [0, 30]]}]}]};
  assert.ok(M.simulate(d).short);
});


const ng = net => { const f = require('path').join(require('os').tmpdir(), `studio-${process.pid}.cir`); require('fs').writeFileSync(f, net); return execFileSync('ngspice', ['-b', f], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1e8}); };
let have = true; try { execFileSync('ngspice', ['--version'], {stdio: 'ignore'}); } catch { have = false; }
const zeroOf = net => [...net.nets].find(([, n]) => n.pots.has('0V'))[0];

test('same operating point as ngspice', {skip: !have}, () => {
  for (const [d, press] of [[SAMPLES.divider.make(), {}], [SAMPLES.latch.make(), {S2: true}], [SAMPLES.blinker.make(), {}]]) {
    const s = M.simulate(d, press), out = ng(M.spice(d, press).replace('.op\n', '.op\n.control\nop\nprint all\n.endc\n')); let i = 0, n = 0;
    for (const k of s.net.nets.keys()) { if (k === zeroOf(s.net)) continue; i++; const m = out.match(new RegExp(`^v\\(${i}\\) = (\\S+)`, 'm')); if (m && s.net.nets.get(k).pins.length > 1) { near(s.volt(k), +m[1], .1); n++; } }
    assert.ok(n >= 2, out);
  }
});

const circuit = (parts, wires = []) => ({title: 't', pages: [{objs: [...parts.map(([t, ref, val, x, y, r = 0], i) => ({id: 'p' + i, k: 'sym', t, ref, val, x, y, r})), ...wires.map((pts, i) => ({id: 'w' + i, k: 'wire', pts}))]}]});
// source at x=0 between the rails, series part on top, shunt part at x=200, output "Ua"
const ladder = (src, ser, shunt) => circuit([[...src, 0, 60], [...ser, 100, 0, 270], [...shunt, 200, 60], ['pot', '', 'Ua', 200, 0], ['pot', '', '0V', 0, 120]], [[[0, 30], [0, 0], [70, 0]], [[130, 0], [200, 0], [200, 30]], [[0, 90], [0, 120], [200, 120], [200, 90]]]);

test('capacitor charges with its time constant', () => {
  const d = ladder(['source', 'G1', '10V'], ['res', 'R1', '1k'], ['cap', 'C1', '1u']), tr = M.transient(d, {}, 5e-3), [u] = M.signals(d, tr, 'Ua');
  for (const t of [1e-3, 2e-3, 4e-3]) near(u.y[Math.round(t / 5e-3 * 600)], 10 * (1 - Math.exp(-t / 1e-3)), .01);
  assert.ok(M.signals(d, tr, 'gibtsnicht')[0].missing); near(M.signals(d, tr, 'R1.I')[0].y[0] * 1e3, 10, .02);
});

test('diagrams solve only what matters and refuse what cannot be drawn', () => {
  const d = SAMPLES.latch.make(); M.merge(d, SAMPLES.rectifier.make()); const only = M.relevant(d, M.findNets(d), 'Ua'); assert.equal(only.size, 4);
  const a = M.transient(d, {}, .06, {}, {only}), b = M.transient(SAMPLES.rectifier.make(), {}, .06), y = (x, t) => M.signals(x, t, 'Ua')[0].y[70]; near(y(d, a), y(SAMPLES.rectifier.make(), b), 1e-6);
  assert.ok(M.relevant(d, M.findNets(d), 'M1').size > 10, 'the relay pulls its coil circuit in'); assert.ok(M.transient(d, {}, 1e3).dense);
});

test('same time response as ngspice', {skip: !have}, () => {
  const cases = {RC: [ladder(['pulse', 'G1', '5V 1kHz'], ['res', 'R1', '1k'], ['cap', 'C1', '100n']), 3e-3, .01], RL: [ladder(['ac', 'G1', '10V 1kHz'], ['res', 'R1', '100'], ['ind', 'L1', '20m']), 3e-3, .01],
    rectifier: [ladder(['ac', 'G1', '12V 50Hz'], ['diode', 'D1', ''], ['cap', 'C1', '100u']), 6e-2, .01], sample: [SAMPLES.rectifier.make(), 6e-2, .01], blinker: [SAMPLES.blinker.make(), 2, .01]};
  for (const [name, [d, T, tol]] of Object.entries(cases)) {
    const tr = M.transient(d, {}, T), net = tr.P.net, k = [...net.nets].find(([, n]) => n.pots.has('Ua'))[0], i = [...net.nets.keys()].filter(x => x !== zeroOf(net)).indexOf(k) + 1;
    const out = ng(M.spice(d, {}, {}, T).replace('.end\n', `.control\nrun\nlinearize v(${i})\nprint v(${i})\n.endc\n.end\n`)), rows = [...out.matchAll(/^(\d+)\t(\S+)\s*$/gm)].map(m => [m[1] * T / 600, +m[2]]).filter(r => r.every(Number.isFinite));
    assert.ok(rows.length > 400, name + out.slice(0, 600)); assert.ok(tr.ok, name + ' converged');
    const [u] = M.signals(d, tr, 'Ua'); let sum = 0, n = 0, top = Math.max(...rows.map(r => Math.abs(r[1])));
    for (const [t, v] of rows.slice(1)) { const q = Math.round(t / T * 600), e = Math.min(...[q - 1, q, q + 1].filter(i => i >= 0 && i <= 600).map(i => Math.abs(u.y[i] - v))); sum += e * e; n++; }   // an edge may fall one sample earlier or later
    const rms = Math.sqrt(sum / n) / top; assert.ok(rms < tol, `${name}: rms ${rms}`); console.log(`#   ${name}: deviation ${(rms * 100).toFixed(2)} %`);
  }
});

test('bridges connect and appear in their own column', () => {
  const d = circuit([['terminal', 'X1', '1', 0, 0], ['terminal', 'X1', '2', 100, 0], ['terminal', 'X1', '3', 200, 0], ['lamp', 'H1', '', 100, -60]]); const o = d.pages[0].objs; o[0].br = o[1].br = true;
  const n = M.findNets(d); assert.equal(n.byObj.p0[1], n.byObj.p2[1]);
  const p = M.terminalPlan(d); assert.deepEqual(p.map(r => r.bridgeTo), ['2', '1, 3', '2']); assert.equal(p[1].inside, ''); assert.equal(p[1].outside, 'H1:X2');
});

test('cables: one per device, or one for the selection, cores unique', () => {
  const d = SAMPLES.latch.make(); for (const o of M.symbols(d)) delete o.cab; d.cables = {}; assert.ok(M.assignCables(d).length >= 2);
  assert.deepEqual(M.check(d), []); assert.match(M.cableCsv(d), /W1;LiYY;0,75;;WH;X1:1;S1:11;/);
  const t = M.symbols(d).filter(o => o.t === 'terminal').slice(0, 2); M.assignCables(d, new Set(t.map(o => o.id))); assert.equal(t[0].cab, t[1].cab); assert.notEqual(t[0].core, t[1].core);
  t[1].core = t[0].core; assert.match(M.check(d).join(), /doppelt belegt/);
});

const fixture = f => require('fs').readFileSync(require('path').join(__dirname, 'fixtures', f), 'utf8');
test('Qucs-S: parts sit on their wires, mirrored and rotated ones too', () => {
  const r = M.importQucs(fixture('rc.sch'), 'rc'), d = {title: '', pages: r.pages}, all = M.symbols(d), by = n => all.find(o => o.ref === n);
  assert.deepEqual(['V1', 'R1', 'C1', 'OP1'].map(n => [by(n).t, by(n).val]), [['pulse', '5V 1kHz 50%'], ['res', '1k'], ['cap', '100n'], ['block', 'OpAmp']]);
  const n = M.findNets(d), at = (o, i) => n.nets.get(n.byObj[by(o).id][i]).name; assert.equal(at('V1', 0), 'in'); assert.equal(at('V1', 1), '0V'); assert.equal(at('OP1', 1), 'out'); assert.equal(at('C1', 0), '0V');
  const sc = r.pages[0].objs.find(o => o.k === 'scope'); assert.equal(sc.sig, 'in, out'); assert.equal(sc.t, '3ms'); assert.match(r.notes.join(), /OpAmp/);
  const tr = M.transient(d, {}, 3e-3); near(M.signals(d, tr, 'out')[0].y[95], 5 * (1 - Math.exp(-4.75)), .01);
  // Every orientation Qucs can store must be found again.
  for (const m of [0, 1]) for (const t of [0, 1, 2, 3]) { const q = M.importQucs(`<Qucs Schematic 1>\n<Components>\n<_BJT T1 1 200 200 0 0 ${m} ${t} "npn" 0>\n<Vdc V1 1 300 300 0 0 ${m} ${t} "5 V" 1>\n</Components>`, 'x').pages[0].objs; assert.deepEqual(q.map(o => o.t), ['npn', 'source'], `${m} ${t}`); }
  assert.throws(() => M.importQucs('hello', 'x'), /kein Qucs/);
});

test('connection list becomes a working circuit with terminals and cables', () => {
  const r = M.importConnections(fixture('verbindungen.csv'), 'x'), d = {title: '', pages: r.pages, cables: r.cables}, plan = M.terminalPlan(d);
  assert.deepEqual(plan.map(t => [t.no, t.cable, t.core]), [['1', 'W1', 'WH'], ['2', 'W1', 'BN'], ['3', 'W2', 'WH'], ['4', 'W2', 'BN']]); assert.equal(d.cables.W1.q, '0,75');
  assert.match(M.simulate(d).relays.K1 ? 'on' : 'off', /on/, 'S1 11/12 is a break contact, so the relay is energised'); near(M.simulate(d).current[M.symbols(d).find(o => o.ref === 'H1').id], .25, .02);
  assert.ok(M.symbols(d).some(o => o.t === 'block' && o.ref === 'U5')); assert.throws(() => M.importConnections('a;b\n1;2', 'x'), /Quelle/);
  assert.deepEqual(M.parseCsv('a,"b ""c"", d"\n1,2'), [['a', 'b "c", d'], ['1', '2']]);
  const e = SAMPLES.latch.make(), before = M.simulate(e, {S2: true}); assert.ok(M.merge(e, r).includes('K1 heißt jetzt K2')); assert.equal(e.cables.W1_2.type, ''); assert.equal(M.simulate(e, {S2: true}).relays.K1, before.relays.K1);
});
