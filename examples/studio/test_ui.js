// End-to-end test of the built studio.html. Needs Playwright:  node examples/studio/test_ui.js [screenshot-folder]
const {chromium} = require('playwright'), assert = require('assert'), path = require('path');
const URL = 'file://' + path.join(__dirname, 'studio.html'), shots = process.argv[2];
const desktop = {viewport: {width: 1360, height: 820}}, phone = {viewport: {width: 390, height: 760}, hasTouch: true, isMobile: true};
const at = (p, x, y) => p.evaluate(([x, y]) => { const m = document.querySelector('.cam').getScreenCTM(); return [m.a * x + m.e, m.d * y + m.f]; }, [x, y]);
const saved = p => p.evaluate(() => JSON.parse(localStorage.getItem('coplanar-studio-1')));
const click = async (p, x, y, o) => p.mouse.click(...await at(p, x, y), o);
const drag = async (p, a, b) => { await p.mouse.move(...await at(p, ...a)); await p.mouse.down(); await p.mouse.move(...await at(p, ...b), {steps: 6}); await p.mouse.up(); };
const btn = (p, id) => p.click(`.bar [data-a=${id}]`);
const viaMenu = async (p, id) => { const b = p.locator(`.bar [data-a=${id}]`); if (await b.count()) return b.click(); await p.click('[data-a=__menu__]'); await p.click(`.menu [data-a=${id}]`); };
const touch = async (p, type, pts) => (p.cdp ||= await p.context().newCDPSession(p)).send('Input.dispatchTouchEvent', {type, touchPoints: pts.map(([x, y], id) => ({x, y, id}))});
const swipe = async (p, dx) => { const c = await p.locator('#canvas').boundingBox(), x = c.x + c.width / 2 - dx / 2, y = c.y + 12; await touch(p, 'touchStart', [[x, y]]); for (let i = 1; i < 5; i++) await touch(p, 'touchMove', [[x + dx * i / 4, y]]); await touch(p, 'touchEnd', []); await p.waitForTimeout(60); };
const sample = async (p, k) => { await viaMenu(p, 'new'); await p.click(`[data-sample=${k}]`); };
const current = p => p.locator('.pages button').evaluateAll(b => b.findIndex(x => x.classList.contains('on')));

const TESTS = {
  'build a circuit from scratch': [desktop, async p => {
    await sample(p, 'empty');
    const put = async (t, x, y) => { await p.click(`[data-item=${t}]`); await click(p, x, y); };
    await put('source', 200, 300); await put('terminal', 400, 200); await put('lamp', 600, 300);
    await btn(p, 't_wire');
    await drag(p, [200, 270], [400, 170]); await drag(p, [400, 230], [600, 270]); await drag(p, [600, 330], [200, 330]);
    await p.keyboard.press('Escape');
    await btn(p, 'simulate'); assert.match(await p.locator('.cam').innerHTML(), /#ffd400/, 'lamp is lit');
    assert.match(await p.locator('.cam').innerText().catch(() => p.locator('.cam').textContent()), /250 mA/);
    await btn(p, 'export_terminals'); const csv = await p.locator('dialog pre').textContent();
    assert.match(csv, /X1;1;;G1:\+;;;;H1:X1;/); await p.click('dialog [data-x]');
    const [d] = await Promise.all([p.waitForEvent('download'), (async () => { await btn(p, 'export_terminals'); await p.click('[data-dl]'); })()]);
    assert.equal(d.suggestedFilename(), 'Unbenannt.klemmplan.csv'); await p.click('dialog [data-x]');
    await btn(p, 'simulate'); await btn(p, 'to_layout'); assert.equal((await saved(p)).pages[0].objs.filter(o => o.k === 'lay').length, 3);
  }],
  'moving keeps wires, undo restores, dropping cuts the wire': [desktop, async p => {
    const before = JSON.stringify(await saved(p));
    await drag(p, [220, 460], [260, 440]); const d = await saved(p), k = d.pages[1].objs.find(o => o.t === 'coil');
    assert.deepEqual([k.x, k.y], [260, 440]);
    assert.ok(d.pages[1].objs.some(o => o.k === 'wire' && o.pts.some(q => q[0] === 260 && q[1] === 410)));
    await p.keyboard.press('Escape'); await p.keyboard.press('Control+z'); assert.equal(JSON.stringify(await saved(p)), before);
    await p.keyboard.press('Control+y'); assert.notEqual(JSON.stringify(await saved(p)), before); await p.keyboard.press('Control+z');
    const n = (await saved(p)).pages[1].objs.length; await p.click('[data-item=terminal]'); await click(p, 422, 340);
    const e = (await saved(p)).pages[1].objs; assert.equal(e.length, n + 2, 'terminal and second half of the wire');
    assert.ok(e.some(o => o.t === 'terminal' && o.val === '7' && o.x === 420));
  }],
  'text, colours, animation and show': [desktop, async p => {
    await sample(p, 'empty'); await p.click('[data-item=text]'); await click(p, 200, 200);
    await p.keyboard.type('Hallo <b>Welt</b>'); await p.keyboard.press('Escape');
    assert.equal((await saved(p)).pages[0].objs[0].s, 'Hallo <b>Welt</b>'); assert.equal(await p.locator('.cam b').count(), 0);
    await p.click('.pane [data-color="color|#e4002b"]'); await p.click('.pane [data-a=animate]');
    const o = (await saved(p)).pages[0].objs[0]; assert.equal(o.color, '#e4002b'); assert.deepEqual(o.anim, [{fx: 'fade', step: 1}]);
    await btn(p, 'play'); assert.equal(await p.locator('.cam [data-id]').count(), 0); await p.keyboard.press('ArrowRight'); assert.equal(await p.locator('.cam [data-id]').count(), 1);
    await p.keyboard.press('Escape'); assert.equal(await p.locator('body.show').count(), 0);
  }],
  'live show: latch holds, camera moves, going back replays': [desktop, async p => {
    const on = () => p.locator('.cam .spin').count(); await btn(p, 'play'); await p.keyboard.press('ArrowRight'); assert.equal(await on(), 2, 'symbol and layout motor');
    await p.keyboard.press('ArrowRight'); assert.equal(await on(), 2, 'latched');
    const t = await p.locator('.cam').getAttribute('style'); await p.keyboard.press('ArrowRight'); assert.notEqual(await p.locator('.cam').getAttribute('style'), t);
    await p.keyboard.press('ArrowRight'); assert.equal(await on(), 0, 'stopped'); await p.keyboard.press('ArrowLeft'); assert.equal(await on(), 2, 'replayed');
    await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(1000);
    await click(p, 1080, 260); assert.equal(await on(), 0, 'pressing the red button in the cabinet stops it'); await click(p, 1080, 260); await click(p, 1080, 370); assert.equal(await on(), 2);
  }],
  'rename follows, lasso, hostile file': [desktop, async p => {
    await click(p, 220, 460); assert.ok(await p.locator('.same').count() >= 4, 'contacts and layout light up');
    await p.fill('#p-ref', 'K7'); await p.keyboard.press('Tab'); assert.equal((await saved(p)).pages[1].objs.filter(o => o.ref === 'K7').length, 5);
    await click(p, 1000, 640); await drag(p, [985, 65], [1175, 585]); await p.waitForTimeout(50); assert.match(await p.locator('[data-pane=props]').innerText(), /5 Dinge/);
    await p.setInputFiles('#file', {name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({title: '<img src=x onerror=window.bad=1>', pages: [{objs: [null, {k: 'evil'}, {k: 'rect', x: 0, y: 0, w: 50, h: 50, fill: '"/><script>', color: 5, id: '"><img>', anim: 7}, {k: 'sym', t: '__proto__'}, {k: 'sym', t: 'lamp', ref: '<img src=x onerror=window.bad=1>', x: 'a'}]}]}))});
    await p.waitForTimeout(200); assert.equal(await p.evaluate(() => window.bad), undefined); assert.equal((await saved(p)).pages[0].objs.length, 2);
    await p.setInputFiles('#file', {name: 'y.json', mimeType: 'application/json', buffer: Buffer.from('nope')}); await p.waitForTimeout(100); assert.match(await p.locator('#toast').innerText(), /keine Studio-Datei/);
  }],
  'bridges and cables': [desktop, async p => {
    await sample(p, 'empty'); for (const x of [200, 300, 400]) { await p.click('[data-item=terminal]'); await click(p, x, 300); }
    await p.keyboard.press('Escape'); await drag(p, [120, 220], [460, 380]); await p.keyboard.press('b'); const t = async () => (await saved(p)).pages[0].objs.filter(o => o.t === 'terminal'); assert.deepEqual((await t()).map(o => !!o.br), [true, true, false]);
    await p.keyboard.press('k'); assert.match(await p.locator('#toast').innerText(), /Alle belegten/); await click(p, 200, 300); await p.fill('#p-cab', 'W9'); await p.keyboard.press('Tab'); await p.fill('#c-q', '2,5'); await p.keyboard.press('Tab');
    assert.equal((await saved(p)).cables.W9.q, '2,5'); await p.uncheck('#p-br'); assert.equal((await t())[0].br, undefined);
  }],
  'diagram: curves, cursor, slow motion drives the circuit': [desktop, async p => {
    await sample(p, 'rectifier'); assert.equal(await p.locator('.cam path.w[stroke-width="2"]').count(), 2); await click(p, 1100, 500); await p.click('[data-sig="H2.I"]'); assert.equal((await saved(p)).pages[0].objs.find(o => o.k === 'scope').sig, 'Ue, Ua, H2.I');
    await p.keyboard.press('Escape'); await p.mouse.move(...await at(p, 900, 300)); assert.match(await p.locator('.cam').textContent(), /Ue -?[\d,]+ m?V/);
    await btn(p, 'simulate'); const wires = () => p.evaluate(() => [...document.querySelectorAll('.cam path.w:not([stroke-width="2"])')].map(e => e.getAttribute('stroke')).join()); await p.mouse.move(...await at(p, 722, 300)); const a = await wires(); await p.mouse.move(...await at(p, 704, 300)); assert.notEqual(await wires(), a, 'wires show the moment under the pointer');
    await click(p, 900, 300); const x = () => p.locator('.cam circle[r="5"][stroke="#fff"]').first().getAttribute('cx'), b = await x(); await p.waitForTimeout(300); assert.notEqual(await x(), b, 'plays'); await click(p, 900, 300); const c = await x(); await p.waitForTimeout(150); assert.equal(await x(), c, 'stops');
    await btn(p, 'simulate'); await btn(p, 'play'); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(1300); const e = await x(); await p.waitForTimeout(300); assert.notEqual(await x(), e, 'slow motion runs in the show');
  }],
  'import PowerPoint, Qucs-S, connection list, picture': [desktop, async p => {
    const pages = (await saved(p)).pages.length, give = async f => { await p.setInputFiles('#file', path.join(__dirname, 'fixtures', f)); await p.waitForSelector('dialog[open]'); const t = await p.locator('dialog').innerText(); await p.click('dialog [data-x]'); return t; };
    assert.match(await give('deck.pptx'), /2 Seiten/); let d = await saved(p); assert.equal(d.pages.length, pages + 2); const [a, b] = d.pages.slice(-2); assert.equal(a.name, 'Anlage im Überblick'); assert.match(a.objs[1].s, /^• Erster Punkt.*\n[^]*\n.*Unterpunkt$/, 'wrapped');
    const n = {}; for (const o of b.objs) n[o.k] = (n[o.k] || 0) + 1; assert.deepEqual(n, {rect: 7, text: 5, ellipse: 1, arrow: 1, img: 1}); const red = b.objs[0]; assert.equal(red.fill, '#e4002b'); assert.ok(Math.abs(red.w / red.h - 2) < .05);
    await p.reload(); await p.waitForSelector('.cam [data-id]'); await p.locator('.pages button').last().click(); assert.match(await p.locator('.cam image').getAttribute('href'), /^data:image\/webp/, 'picture survives a reload');
    assert.match(await give('rc.sch'), /OpAmp/); assert.match(await p.locator('.cam').textContent(), /out/); assert.match(await give('verbindungen.csv'), /12 Verbindungen/); d = await saved(p); assert.equal(d.pages.length, pages + 4);
    await p.keyboard.press('Control+z'); assert.equal((await saved(p)).pages.length, pages + 3); await p.setInputFiles('#file', {name: 'a.elk', mimeType: '', buffer: Buffer.from('x')}); await p.waitForTimeout(80); assert.match(await p.locator('#toast').innerText(), /Verbindungsliste/);
  }],
  'phone: swipe, pinch, long press, two-finger undo': [phone, async p => {
    assert.equal(await current(p), 1); await swipe(p, -150); assert.equal(await current(p), 2); await swipe(p, 150); assert.equal(await current(p), 1);
    const c = await p.locator('#canvas').boundingBox(), X = c.x + c.width / 2, Y = c.y + c.height / 2, scale = () => p.evaluate(() => document.querySelector('.cam').getScreenCTM().a), k = await scale();
    await touch(p, 'touchStart', [[X - 30, Y], [X + 30, Y]]); for (let i = 1; i < 6; i++) await touch(p, 'touchMove', [[X - 30 - i * 15, Y], [X + 30 + i * 15, Y]]); await touch(p, 'touchEnd', []);
    assert.ok(await scale() > k * 1.8, 'zoomed'); await viaMenu(p, 'zoom_fit');
    await p.locator('[data-item=text]').tap(); await p.touchscreen.tap(...await at(p, 600, 630)); await p.locator('#ed textarea').fill('Neu'); await p.locator('[data-a=done_text]').tap();
    const has = async () => JSON.stringify(await saved(p)).includes('"s":"Neu"'); assert.ok(await has());
    await p.touchscreen.tap(c.x + 20, c.y + 20); await p.waitForTimeout(400);
    await touch(p, 'touchStart', [[X - 30, c.y + 30], [X + 30, c.y + 30]]); await touch(p, 'touchEnd', []); await p.waitForTimeout(60); assert.ok(!(await has()), 'undone');
    const n = (await saved(p)).pages.length, b = await p.locator('[data-alt=dup_page]').boundingBox();
    await touch(p, 'touchStart', [[b.x + 20, b.y + 20]]); await p.waitForTimeout(650); await touch(p, 'touchEnd', []); await p.waitForTimeout(100); assert.equal((await saved(p)).pages.length, n + 1);
  }],
  'every plan fits its smallest screen': [phone, async p => {
    for (const [w, h] of [[340, 540], [580, 300], [720, 640], [360, 640], [844, 390]]) {
      await p.setViewportSize({width: w, height: h}); await p.waitForTimeout(80);
      const bad = await p.evaluate(() => [...document.querySelectorAll('.bar')].filter(b => b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1).length + (document.documentElement.scrollWidth > innerWidth)), c = await p.locator('#canvas').boundingBox();
      assert.ok(c.y + c.height <= h + 1 && c.x + c.width <= w + 1, `${w}x${h} canvas leaves the screen`); assert.equal(bad, 0, `${w}x${h}`); assert.ok(c.width >= 200 && c.height >= 190, `${w}x${h} canvas ${c.width}x${c.height}`);
    }
  }],
};
(async () => {
  const browser = await chromium.launch(); let failed = 0;
  await Promise.all(Object.entries(TESTS).map(async ([name, [opt, run]], i) => {
    const ctx = await browser.newContext(opt), p = await ctx.newPage(), errors = []; p.setDefaultTimeout(5000); p.on('pageerror', e => errors.push(e.message));
    try { await p.goto(URL); await p.waitForSelector('.cam [data-id]'); await run(p); assert.deepEqual(errors, []); console.log('ok   ' + name); }
    catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message.split('\n').slice(0, 6).join('\n     ')} ${errors}`); }
    if (shots) await p.screenshot({path: `${shots}/t${i}.png`});
  }));
  await browser.close(); process.exit(failed ? 1 : 0);
})();
