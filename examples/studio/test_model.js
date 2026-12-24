const test = require('node:test'), assert = require('node:assert'), {execFileSync} = require('child_process');
const M = require('./src/model.js'), {SAMPLES} = require('./src/samples.js');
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
  assert.deepEqual(p.map(r => r.strip + r.no), ['X11', 'X12', 'X13', 'X14', 'X15']);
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
  for (const o0 of SAMPLES.latch.make().pages[1].objs.filter(o => o.k === 'sym' && o.t !== 'pot' && !['S1', 'S2', 'X1', 'M1'].includes(o.ref)))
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

test('same operating point as ngspice', t => {
  try { execFileSync('ngspice', ['--version'], {stdio: 'ignore'}); } catch { return t.skip('ngspice not installed'); }
  for (const [d, press] of [[SAMPLES.divider.make(), {}], [SAMPLES.latch.make(), {S2: true}]]) {
    const s = M.simulate(d, press), net = M.spice(d, press).replace('.op\n', '.op\n.control\nop\nprint all\n.endc\n');
    require('fs').writeFileSync(require('os').tmpdir() + '/studio.cir', net);
    const out = execFileSync('ngspice', ['-b', require('os').tmpdir() + '/studio.cir'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']});
    const zero = [...s.net.nets].find(([, n]) => n.pots.has('0V'))[0]; let i = 0, n = 0;
    for (const k of s.net.nets.keys()) { if (k === zero) continue; i++; const m = out.match(new RegExp(`^v\\(${i}\\) = (\\S+)`, 'm')); if (m && s.net.nets.get(k).pins.length > 1) { near(s.volt(k), +m[1], .1); n++; } }
    assert.ok(n >= 2, out);
  }
});
