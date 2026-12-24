// The editor. What can be done when, and with which button or gesture, comes from the COPLANAR plans (PLANS);
// this file only executes commands and reports the real state back with sync().
const PLANS = /*PLANS*/[];
const $ = (s, r = document) => r.querySelector(s), clone = o => JSON.parse(JSON.stringify(o)), KEY = 'coplanar-studio-1';
const FX = {fade: 'Einblenden', fly: 'Hereinfliegen', draw: 'Leitung zeichnen', pulse: 'Hervorheben', flow: 'Strom fließen lassen', out: 'Ausblenden', zoom: 'Kamera fährt heran', slowmo: 'Zeitlupe abspielen', press: 'Taster drücken', release: 'Taster loslassen'};
const ENTER = ['fade', 'fly', 'draw'], COLORS = ['#111111', '#e4002b', '#2459c9', '#1a8f4d', '#ffd400', '#9a9a9a', '#ffffff', 'none'];
const EXTRA = {text: 'Text', rect: 'Rechteck', ellipse: 'Ellipse', arrow: 'Pfeil', table: 'Klemmplan', scope: 'Diagramm'};
let doc, pageNo = 0, sel = [], item = null, simOn = false, pressed = {}, relays = {}, sim = null, net, step = 0, fresh = false;
let view = {x: 0, y: 0, k: 1}, fitted = true, sheet = null, editing = null, past = [], future = [], plan, session, ghost = '', saved = '';
// Pictures live beside the document, so that undo steps stay small.
const pointers = new Map(); let g = null; let images = {}, cur = null;      // cur: the moment in a diagram that the whole circuit shows, {id, i, play}
const page = () => doc.pages[pageNo], objs = () => page().objs, byId = id => objs().find(o => o.id === id);
const uid = () => 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const showing = () => session.state.mode === 'show';

// ---- plan selection: the largest plan that is guaranteed to fit --------------------------------
function choosePlan() {
  const w = innerWidth, h = innerHeight, mouse = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const fits = PLANS.filter(p => p.device.width <= w && p.device.height <= h && (mouse || p.device.id !== 'desktop'));
  const wide = w > h, best = fits.sort((a, b) => (b.device.id === 'desktop') - (a.device.id === 'desktop') || b.device.width * b.device.height - a.device.width * a.device.height)[0]
    || PLANS.find(p => p.device.id === (wide ? 'phone_wide' : 'phone'));
  if (best === plan) return;
  const old = session && session.state; plan = best;
  session = new CoplanarSession(plan, id => COMMANDS[id] && COMMANDS[id]());
  if (old) session.sync(old);
  document.body.classList.toggle('wide', w > 560); sheet = null;
}

// ---- document ------------------------------------------------------------------------------------
function normalize(d) {   // files come from outside: accept only what the editor understands
  if (!d || !Array.isArray(d.pages) || !d.pages.length) throw new Error('Das ist keine Studio-Datei.');
  const n = (v, f = 0) => Number.isFinite(+v) ? Math.max(-20000, Math.min(20000, +v)) : f, s = (v, f = '') => typeof v === 'string' ? v.slice(0, 5000) : f;
  const col = v => COLORS.includes(v) || /^#[0-9a-f]{6}$/i.test(v) ? v : '#111111', used = new Set();
  const pic = {}; for (const [k, v] of Object.entries(d.images && typeof d.images === 'object' ? d.images : {})) if (/^[\w-]{1,40}$/.test(k) && typeof v === 'string' && v.length < 1.2e7 && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) pic[k] = v;
  const cables = Object.fromEntries(Object.entries(d.cables && typeof d.cables === 'object' ? d.cables : {}).slice(0, 2000).map(([k, c]) => [k.slice(0, 60), {type: s(c && c.type), q: s(c && c.q), len: s(c && c.len)}]));
  const one = o => {
    if (!o || typeof o !== 'object') return null;
    let id = /^[\w-]{1,40}$/.test(o.id) && !used.has(o.id) ? o.id : uid(); used.add(id);
    const b = {id, k: o.k, anim: (Array.isArray(o.anim) ? o.anim : []).filter(a => a && Object.hasOwn(FX, a.fx)).map(a => ({fx: a.fx, step: Math.max(0, Math.min(99, Math.round(n(a.step)))) }))};
    if (o.k === 'wire') { const p = (Array.isArray(o.pts) ? o.pts : []).filter(Array.isArray).map(q => [n(q[0]), n(q[1])]); return p.length > 1 ? {...b, pts: p} : null; }
    Object.assign(b, {x: n(o.x), y: n(o.y)});
    if (o.k === 'sym') return Object.hasOwn(LIB, o.t) ? {...b, t: o.t, ref: s(o.ref), val: s(o.val), r: ((Math.round(n(o.r) / 90) * 90) % 360 + 360) % 360, ...(o.m ? {m: true} : {}),
      ...(o.t === 'terminal' ? {...(o.cab ? {cab: s(o.cab).slice(0, 60)} : {}), ...(o.core ? {core: s(o.core).slice(0, 60)} : {}), ...(o.br ? {br: true} : {})} : {}),
      ...(o.t === 'block' ? {pins: (Array.isArray(o.pins) ? o.pins : []).filter(Array.isArray).slice(0, 300).map(q => [String(q[0]).slice(0, 20), n(q[1]), n(q[2])])} : {})} : null;
    if (o.k === 'lay') return {...b, ref: s(o.ref), r: 0};
    if (o.k === 'text') return {...b, s: s(o.s), size: Math.max(8, Math.min(200, n(o.size, 28))), color: col(o.color), ...(['middle', 'end'].includes(o.al) ? {al: o.al} : {})};
    if (o.k === 'scope') return {...b, w: Math.max(120, n(o.w, 480)), h: Math.max(90, n(o.h, 260)), sig: s(o.sig), t: s(o.t, '20ms')};
    if (o.k === 'img') return typeof o.src === 'string' && Object.hasOwn(pic, o.src) ? {...b, w: Math.max(1, n(o.w, 100)), h: Math.max(1, n(o.h, 100)), src: o.src} : null;
    if (['rect', 'ellipse', 'arrow', 'table'].includes(o.k)) return {...b, w: n(o.w, 100), h: n(o.h, 100), fill: col(o.fill), color: col(o.color), ...(o.plain ? {plain: true} : {}), ...(o.what === 'cables' ? {what: 'cables'} : {})};
    return null;
  };
  const big = p => p && +p.w > W && +p.w <= 30000 ? {w: Math.round(+p.w), h: Math.round(p.w * 9 / 16)} : {};
  return {images: pic, doc: {v: 1, title: s(d.title, 'Unbenannt'), cables, pages: d.pages.map((p, i) => ({id: uid(), name: s(p && p.name, `Seite ${i + 1}`), ...big(p), objs: (p && Array.isArray(p.objs) ? p.objs : []).map(one).filter(Boolean)}))}};
}
const usedImages = () => { const u = new Set(doc.pages.flatMap(p => p.objs).map(o => o.src).filter(Boolean)); return Object.fromEntries(Object.entries(images).filter(([k]) => u.has(k))); };
let kept = '', warned = false;
function store() {
  try { localStorage.setItem(KEY, saved); const k = Object.keys(usedImages()).join(); if (k !== kept) { localStorage.setItem(KEY + '-images', JSON.stringify(usedImages())); kept = k; } }
  catch { if (!warned) toast('Zu groß für den Speicher dieses Browsers. Bitte als Datei sichern.', 1); warned = true; }
}
function commit() {       // call after every change; one call is one undo step
  const now = JSON.stringify(doc); if (now === saved) return;
  past.push({d: saved, p: pageNo}); if (past.length > 100) past.shift(); future = []; saved = now; store();
}
function travel(from, to) {
  const s = from.pop(); if (!s) return toast('Nichts weiter rückgängig zu machen oder zu wiederholen');
  to.push({d: saved, p: pageNo}); saved = s.d; doc = JSON.parse(saved); pageNo = Math.min(s.p, doc.pages.length - 1); sel = []; store(); update();
}
function load(d) { const n = normalize(d); doc = n.doc; images = n.images; kept = '?'; cur = null; scopes.clear(); pageNo = 0; sel = []; past = []; future = []; pressed = {}; relays = {}; simOn = false; saved = JSON.stringify(doc); store(); fitted = true; update(); }
function recompute() {
  net = findNets(doc); sim = simOn || showing() ? simulate(doc, pressed, relays) : null;
  if (sim) { relays = sim.relays; net = sim.net; } else if (!showing()) cur = null;
  const no = new Map(); circuit = JSON.stringify(symbols(doc).map(o => [o.id, o.t, o.ref, o.val, net.byObj[o.id].map(k => { if (!no.has(k)) no.set(k, no.size); return no.get(k); })]));
}

// ---- diagrams ----------------------------------------------------------------------------------------
// The response depends on parts and connections, not on where things lie: moving a part costs nothing.
const scopes = new Map(), quiet = matchMedia('(prefers-reduced-motion: reduce)'); let circuit = '';
function response(o) {
  const T = parseValue(o.t), only = relevant(doc, net, o.sig), key = JSON.stringify([T, pressed, relays, [...only].sort()]) + circuit; if (scopes.has(key)) return scopes.get(key);
  if (g?.snapshot && scopes.has(o.id)) return scopes.get(o.id);        // while dragging, keep the last picture
  const tr = !(T > 0) ? {message: 'Dauer fehlt, zum Beispiel 20ms'} : only.size ? transient(doc, pressed, T, relays, {budget: 1500, only}) || {message: 'Keine Quelle angeschlossen'} : {message: 'Kurven in den Eigenschaften wählen'}; if (tr.dense) tr.message = `Zu lang, höchstens ${SI(tr.most)}s`; if (tr.slow) tr.message = 'Zu umfangreich für den Zeitverlauf';
  if (scopes.size > 40) scopes.clear(); scopes.set(key, tr); scopes.set(o.id, tr); return tr;
}
const scope_ = (tr, o) => tr.message ? tr : {curves: signals(doc, tr, o.sig), T: tr.T, n: tr.n, ok: tr.ok};
function scope(o) { const tr = response(o); return tr.message ? tr : {...scope_(tr, o), at: cur && (cur.id === o.id || byId(cur.id)?.t === o.t) ? Math.min(cur.i, tr.n - 1) : null}; }
function moment() {      // the circuit at the cursor, translated to the nets of the present drawing
  const o = cur && (simOn || showing()) && byId(cur.id), tr = o && response(o); if (!tr || tr.message) return sim; const f = tr.frame(cur.i);
  return {...f, volt: n => { const p = net.nets.get(n)?.pins[0]; const k = p && tr.P.net.byObj[p.o.id]?.[p.i]; return f.has(k) ? f.volt(k) : sim ? sim.volt(n) : 0; },
    drop: q => q.id in f.current ? f.drop(q) : sim ? sim.drop(q) : 0, current: {...sim?.current, ...f.current}, relays: {...sim?.relays, ...f.relays}, sources: sim ? sim.sources : f.sources};
}
const SWEEP = 8000; let frame = 0, last = 0;
function playScope(id, delay = 0) { cur = {id, i: 0, play: true, t0: performance.now() + delay}; cancelAnimationFrame(frame); frame = requestAnimationFrame(sweep); }
function sweep(now) {
  if (!cur?.play || !(simOn || showing())) return; frame = requestAnimationFrame(sweep); if (now < cur.t0 || now - last < 30 || pointers.size && g?.type !== 'tap') return; last = now;
  const o = byId(cur.id), tr = o && response(o); if (!tr || tr.message) { cur = null; return; }
  const i = Math.floor((now - cur.t0) % SWEEP / SWEEP * tr.n); if (i !== cur.i) { cur.i = i; paint(); }
}
const scopeIndex = (o, x) => { const tr = response(o); return tr.message ? 0 : Math.round(Math.max(0, Math.min(1, (x - o.x - PLOT.l) / Math.max(20, o.w - PLOT.l - PLOT.r))) * (tr.n - 1)); };
const kind = o => o.k === 'sym' || o.k === 'lay' ? 'part' : o.k === 'wire' ? 'wire' : o.k === 'text' ? 'text' : 'shape';
const switchOf = o => o && (o.k === 'sym' || o.k === 'lay') && symbols(doc).find(q => q.ref === o.ref && isSwitch(q.t) && (o.k === 'lay' || isSwitch(o.t)));
function select(ids) { sel = [...new Set(ids)].filter(byId); session.sync({tool: 'select', selection: sel.length > 1 ? 'many' : sel.length ? kind(byId(sel[0])) : 'none'}); item = null; }
function update() { if (session.state.mode === 'edit' && session.state.tool === 'select') select(sel); recompute(); render(); }

// ---- commands named in studio.yaml -----------------------------------------------------------------
const change = f => { f(); commit(); update(); };
const COMMANDS = {
  undo: () => travel(past, future), redo: () => travel(future, past),
  new: () => dialog(`<h2>Womit anfangen?</h2><p class="hint">Das jetzige Dokument lässt sich danach nicht mehr zurückholen. Vorher „Als Datei sichern“.</p><div class="list">${Object.entries(SAMPLES).map(([k, s]) => `<button class="btn" data-sample="${k}">${esc(s.name)}</button>`).join('')}</div><div class="btns"><button class="btn" data-x>Abbrechen</button></div>`),
  open: () => $('#file').click(),
  save: () => exportDialog('Als Datei sichern', fileName('json'), JSON.stringify({...doc, images: usedImages()}, null, 1), 'application/json', '<p class="hint">Das Dokument bleibt außerdem in diesem Browser gespeichert.</p>'),
  play: () => { sel = []; pressed = {}; relays = {}; go(pageNo, 0); }, stop_show: () => { pressed = {}; relays = {}; fitted = true; update(); },
  next_step: () => step < lastStep() ? go(pageNo, step + 1) : pageNo < doc.pages.length - 1 ? go(pageNo + 1, 0) : toast('Ende der Vorführung'),
  prev_step: () => step > 0 ? go(pageNo, step - 1) : pageNo > 0 ? go(pageNo - 1, lastStep(pageNo - 1)) : toast('Das ist der Anfang'),
  t_select: () => { item = null; update(); }, t_wire: () => { sel = []; item = null; update(); toast('Von Anschluss zu Anschluss ziehen'); },
  simulate: () => { if (!symbols(doc).some(o => isSource(o.t))) return toast('Dafür braucht der Plan eine Quelle', 1); simOn = !simOn; pressed = {}; relays = {}; update(); if (simOn && !sim.short) toast(objs().some(o => o.k === 'scope') ? 'Strom ist an. Diagramm antippen für Zeitlupe, darin ziehen für einen Zeitpunkt.' : 'Strom ist an. Taster antippen zum Betätigen.'); },
  edit_text: () => { editing = sel[0]; sel = []; render(); const t = $('#ed textarea'); t.focus(); t.select(); },
  done_text: () => { const o = byId(editing), t = $('#ed textarea'), v = t ? t.value : ''; editing = null; if (o) { sel = [o.id]; if (o.k === 'text') o.s = v; else if (o.k === 'sym') o.val = v.trim(); else rename(o, v.trim()); } commit(); update(); },
  rotate: () => change(() => transform(objs(), sel, o => { if (o.k === 'sym') o.r = (o.r + 90) % 360; })),
  delete: () => { const s = new Set(sel); sel = []; change(() => page().objs = objs().filter(o => !s.has(o.id))); },
  duplicate: () => change(() => { const add = objs().filter(o => sel.includes(o.id)).map(o => { const c = {...clone(o), id: uid()}; if (c.k === 'wire') c.pts = c.pts.map(([x, y]) => [x + 40, y + 40]); else { c.x += 40; c.y += 40; } return c; });
    for (const c of add) { if (c.k === 'sym' && c.t !== 'pot') Object.assign(c, {...nextRef(doc, c.t), val: ['terminal', 'contact'].includes(c.t) ? nextRef(doc, c.t).val : c.val}); objs().push(c); } sel = add.map(o => o.id); }),
  animate: () => { change(() => { const n = Math.min(99, lastStep() + 1); for (const id of sel) { const o = byId(id); o.anim.push({fx: o.k === 'wire' || o.k === 'scope' ? 'draw' : switchOf(o) ? 'press' : 'fade', step: n}); } }); openPane('props'); toast(`Animation in Schritt ${lastStep()} angelegt`); },
  to_front: () => change(() => order(1)), to_back: () => change(() => order(-1)),
  to_layout: () => toLayout(),
  bridge: () => {
    const t = terminals(doc), pick = t.filter(o => sel.includes(o.id)); if (!pick.length) return toast('Dafür eine Klemme auswählen', 1);
    const next = o => { const n = t[t.indexOf(o) + 1]; return n && n.ref === o.ref ? n : null; }, list = pick.length > 1 ? pick.filter(o => pick.includes(next(o))) : pick.filter(next);
    if (!list.length) return toast('Es gibt keine benachbarte Klemme derselben Leiste', 1); const on = !list.every(o => o.br);
    change(() => list.forEach(o => { if (on) o.br = true; else delete o.br; })); toast(on ? `Gebrückt: ${list.map(o => `${label(o)} mit ${next(o).val}`).join(', ')}` : 'Brücke entfernt');
  },
  assign_cables: () => {
    const ids = sel.filter(i => byId(i)?.t === 'terminal'), all = terminalPlan(doc, net); if (!all.length) return toast('Der Schaltplan hat noch keine Klemmen', 1); let made;
    change(() => made = assignCables(doc, ids.length ? new Set(ids) : null)); toast(made.length ? `${made.join(', ')} angelegt, Adern nach DIN 47100` : 'Alle belegten Klemmen haben schon ein Kabel');
  },
  next_page: () => turn(1), prev_page: () => turn(-1),
  add_page: () => change(() => { doc.pages.splice(pageNo + 1, 0, {id: uid(), name: `Seite ${doc.pages.length + 1}`, objs: []}); pageNo++; fitted = true; }),
  dup_page: () => change(() => { const p = clone(page()); p.id = uid(); p.name += ' (Kopie)'; p.objs = p.objs.filter(o => o.k !== 'sym' && o.k !== 'wire'); for (const o of p.objs) o.id = uid(); doc.pages.splice(++pageNo, 0, p); toast('Kopiert ohne Schaltplan, damit kein Bauteil doppelt zählt'); }),
  del_page: () => { if (doc.pages.length < 2) return toast('Die letzte Seite bleibt'); change(() => { doc.pages.splice(pageNo, 1); pageNo = Math.min(pageNo, doc.pages.length - 1); }); toast('Seite gelöscht. Rückgängig holt sie zurück.'); },
  export_terminals: () => { const rows = terminalPlan(doc); if (!rows.length) return toast('Der Schaltplan hat noch keine Klemmen', 1); exportDialog('Klemmplan', fileName('klemmplan.csv'), terminalCsv(doc), 'text/csv', `<div class="btns"><button class="btn" data-a="export_cables">Stattdessen Kabelplan</button></div>${terminalTable()}`); },
  export_cables: () => cablePlan(doc, net).length ? exportDialog('Kabelplan', fileName('kabelplan.csv'), cableCsv(doc), 'text/csv', '') : toast('Noch keine Kabel. „Kabel zuordnen“ legt sie an.', 1),
  export_netlist: () => exportDialog('SPICE-Netzliste', fileName('cir'), spice(doc, pressed, relays, parseValue(doc.pages.flatMap(p => p.objs).find(o => o.k === 'scope')?.t) || 0), 'text/plain', '<p class="hint">In der jetzigen Schaltstellung, zum Beispiel für ngspice. Mit Diagramm im Dokument als Zeitverlauf, sonst als Arbeitspunkt.</p>'),
  export_svg: () => exportDialog('Seite als SVG', fileName('svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sizeOf(page()).join(' ')}" font-family="${FONT}">${drawPage(page(), context())}</svg>`, 'image/svg+xml', ''),
  zoom_in: () => zoom(1.25), zoom_out: () => zoom(.8), zoom_fit: () => { fitted = true; render(); },
  open_library: () => openPane('library'), open_props: () => openPane('props'), open_pages: () => openPane('pages'), open_terminals: () => openPane('terminals'),
};
const openPane = id => { if (plan.panes[id].variant === 'sheet') { sheet = id; render(); } };
const rename = (o, ref) => { if (!ref) return; const old = o.ref; if (o.k === 'sym' && isSwitch(o.t) || o.t === 'coil' || o.k === 'lay') for (const p of doc.pages) for (const q of p.objs) if (q.ref === old) q.ref = ref; if (o.k === 'sym' && o.t !== 'terminal') for (const p of doc.pages) for (const q of p.objs) if (q.k === 'lay' && q.ref === old) q.ref = ref; o.ref = ref; };
const order = d => { const s = new Set(sel), a = objs().filter(o => s.has(o.id)), b = objs().filter(o => !s.has(o.id)); page().objs = d > 0 ? [...b, ...a] : [...a, ...b]; };
const turn = d => { const n = pageNo + d; if (n < 0 || n >= doc.pages.length) return toast(d > 0 ? 'Das ist die letzte Seite' : 'Das ist die erste Seite'); pageNo = n; sel = []; fitted = true; update(); };
const fileName = ext => (doc.title.replace(/[^\wäöüÄÖÜß -]/g, '').trim() || 'Studio') + '.' + ext;
function toLayout() {
  const picked = sel.map(byId).filter(o => o.k === 'sym'), all = picked.length ? picked : symbols(doc);
  const [W, H] = sizeOf(page()), have = new Set(objs().filter(o => o.k === 'lay').map(o => o.ref)), refs = [...new Set(all.filter(o => o.t !== 'pot').map(o => o.ref))].filter(r => !have.has(r));
  if (!refs.length) return toast(symbols(doc).length ? 'Schon auf dieser Seite im Schrank zu sehen' : 'Erst Bauteile in den Schaltplan setzen');
  change(() => {
    const boxes = () => objs().filter(o => o.k !== 'wire' && o.k !== 'rect').map(o => bounds(o, doc));
    const add = refs.map(ref => { const o = {id: uid(), k: 'lay', ref, x: 0, y: 0, r: 0, anim: []}, w = Math.max(90, layoutOf(o, doc).w) / 2 + 10; let best = [W - w, H - 60];
      out: for (let y = 90; y < H - 50; y += 40) for (let x = 640 + w; x <= W - w; x += 20) if (!boxes().some(b => b[0] < x + w && b[0] + b[2] > x - w && b[1] < y + 58 && b[1] + b[3] > y - 58)) { best = [Math.round(x / 10) * 10, y]; break out; }
      [o.x, o.y] = best; objs().push(o); return o.id; }); sel = add; });
  toast(`${refs.join(', ')} in den Schrank gesetzt. Gestrichelt: noch zu verdrahten.`);
}

// ---- show --------------------------------------------------------------------------------------------
const lastStep = (n = pageNo) => Math.max(0, ...doc.pages[n].objs.flatMap(o => o.anim.map(a => a.step)));
function go(p, s) {
  const forward = p === pageNo && s === step + 1; pageNo = p; step = s; fresh = true;
  if (!forward) { pressed = {}; relays = {}; }
  // Replaying the steps gives a latching circuit the same history no matter how the step was reached.
  for (let i = forward ? s : 0; i <= s; i++) { for (const o of objs()) for (const a of o.anim) if (a.step === i && switchOf(o)) { if (a.fx === 'press') pressed[o.ref] = true; if (a.fx === 'release') delete pressed[o.ref]; }
    const r = simulate(doc, pressed, relays); if (r) relays = r.relays; }
  const s0 = objs().filter(o => o.k === 'scope' && visible(o) && o.anim.some(a => a.fx === 'slowmo' && a.step <= step)).pop(); recompute();
  if (!s0) cur = null; else if (quiet.matches) cur = {id: s0.id, i: 150}; else if (cur?.id !== s0.id || !cur.play) playScope(s0.id, 900);
  render();
}
const visible = o => { if (!showing()) return true; const inn = o.anim.filter(a => ENTER.includes(a.fx)).map(a => a.step), out = o.anim.filter(a => a.fx === 'out').map(a => a.step); return (!inn.length || step >= Math.min(...inn)) && !out.some(n => step >= n && !inn.some(i => i > n && step >= i)); };
const image = id => Object.hasOwn(images, id) ? images[id] : null;
const context = () => ({doc, net, scope, image, sim: moment(), pressed, measure: simOn && !showing(), shown: visible, cls: o => showing() ? [switchOf(o) ? 'press' : '', ...o.anim.filter(a => a.fx === 'flow' ? step >= a.step : fresh && a.step === step).map(a => 'fx-' + a.fx)].join(' ') : ''});

// ---- rendering --------------------------------------------------------------------------------------
const plainContext = () => ({doc, net, image, scope: o => { if (objs().includes(o)) response(o); const t = scopes.get(o.id); return t ? {...scope_(t, o), at: null} : null; }, sim: null, pressed: {}, shown: () => true});
function button(id, i, all) {
  const a = id === '__menu__' ? {label: 'Mehr'} : session.action(id), alt = session.resolve('alternate', id), on = id === 'simulate' && simOn;
  const keys = (plan.plan.placements[id] || []).find(c => c.kind === 'shortcut');
  return `<button data-a="${id}" class="${i && id !== '__menu__' && all[i - 1] !== '__menu__' && session.action(id).group !== session.action(all[i - 1]).group ? 'cut ' : ''}${on ? 'on ' : ''}${id === 'play' ? 'play ' : ''}${alt ? 'alt' : ''}" ${alt ? `data-alt="${alt}"` : ''} aria-label="${esc(a.label)}" title="${esc(a.label + (keys ? ` (${keyName(keys.keys)})` : '') + (alt ? `, lang drücken: ${session.action(alt).label}` : ''))}">${icon(id)}</button>`;
}
const keyName = k => ({ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Delete: 'Entf', Enter: 'Eingabe', PageUp: 'Bild ↑', PageDown: 'Bild ↓'}[k] || k.replace('Ctrl', 'Strg').replace(/\b[a-z]$/, c => c.toUpperCase()));
const bar = r => { const v = session.visible(r); return plan.plan.bars[r] ? `<div class="bar ${r}" role="toolbar">${v.map(button).join('')}</div>` : ''; };
const PANES = {
  library: () => `<div class="lib">${[...Object.keys(EXTRA).slice(0, 1), ...Object.keys(LIB), ...Object.keys(EXTRA).slice(1)].map(t => `<button data-item="${t}" class="${item === t ? 'on' : ''}">${preview(t)}<span>${esc((LIB[t] ? LIB[t].name : EXTRA[t]).replace('Taster (Schließer)', 'Taster Ein').replace('Taster (Öffner)', 'Taster Aus').replace('Relaiskontakt', 'Kontakt').replace('Wechselspannung', 'AC-Quelle').replace('Rechteckspannung', 'Puls\u00adquelle').replace('Spule (Drossel)', 'Drossel').replace('NPN-Transistor', 'Transistor').replace('Relaisspule', 'Relais').replace('Kondensator', 'Konden\u00adsator').replace('Widerstand', 'Wider\u00adstand'))}</span></button>`).join('')}</div>`,
  pages: () => `<div class="pages">${doc.pages.map((p, i) => `<button data-page="${i}" class="${i === pageNo ? 'on' : ''}" aria-label="${esc(p.name)}" title="${esc(p.name)}"><svg viewBox="0 0 ${sizeOf(p).join(' ')}">${drawPage(p, plainContext())}</svg></button>`).join('')}</div>`,
  terminals: () => { const e = check(doc, net); return `<button class="btn" data-a="assign_cables">Kabel zuordnen</button>` + terminalTable() + e.slice(0, 20).map(x => `<p class="err">${esc(x)}</p>`).join('') + (e.length ? '' : '<p class="hint">Keine offenen Anschlüsse, nichts doppelt.</p>'); },
  props: () => props(),
};
const terminalTable = () => { const r = terminalPlan(doc, net); return r.length ? `<div class="scroll"><table><thead><tr><th>Klemme</th><th>Brücke</th><th>Ziel außen</th><th>Kabel</th><th>Ziel innen</th><th>Netz</th></tr></thead><tbody>${r.map(x => `<tr>${[`${x.strip}:${x.no}`, x.bridgeTo, x.outside || 'offen', `${x.cable} ${x.core}`, x.inside || 'offen', x.nets].map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="hint">Noch keine Klemmen. In „Bausteine“ eine Klemme wählen und auf die Leitung setzen.</p>'; };
function preview(t) {
  if (LIB[t]) return t === 'pot' ? '<svg viewBox="-20 -24 40 40" fill="currentColor"><circle r="5"/><text y="-9" font-size="14" text-anchor="middle">L+</text></svg>' : `<svg viewBox="-32 -32 64 64" fill="none" stroke="currentColor" stroke-width="2.500">${SYMBOL[t]({on: 0}).replace(/#fff/g, 'none')}</svg>`;
  return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3">${{text: '<path d="M16 18h32M32 18v32"/>', rect: '<path d="M10 16h44v32H10z"/>', ellipse: '<ellipse cx="32" cy="32" rx="23" ry="17"/>', arrow: '<path d="M10 50L52 14M36 14h16v16"/>', table: '<path d="M8 14h48v36H8zM8 26h48M8 38h48M26 14v36"/>', scope: '<path d="M10 10v44h46M14 40c6-28 12-28 18-10s12 18 20-10"/>'}[t]}</svg>`;
}
function props() {
  const list = sel.map(byId).filter(Boolean), o = list[0], f = (n, l, v, t = 'text') => `<label>${l}<input id="p-${n}" data-p="${n}" type="${t}" value="${esc(v)}"></label>`;
  if (!o) return f('title', 'Titel des Dokuments', doc.title) + f('name', 'Name der Seite', page().name) + `<h3>Ablauf dieser Seite</h3>${flow()}`;
  if (list.length > 1) return `<p class="hint">${list.length} Dinge ausgewählt</p>`;
  let s = '';
  if (o.k === 'sym') s += `<p class="hint">${esc(LIB[o.t].name)}</p>` + (o.t === 'pot' ? '' : f('ref', o.t === 'terminal' ? 'Klemmleiste' : 'Kennzeichen', o.ref)) + f('val', {pot: 'Potenzial', terminal: 'Klemme Nr.', contact: 'Anschlüsse', no: 'Beschriftung', nc: 'Beschriftung', ac: 'Scheitelwert, Frequenz, Phase', pulse: 'Höhe, Frequenz, Anteil', npn: 'Stromverstärkung', block: 'Art'}[o.t] || 'Wert', o.val);
  if (o.k === 'sym' && o.t === 'block') s += f('pins', 'Anschlüsse, mit Komma getrennt', o.pins.map(p => p[0]).join(', '));
  if (o.k === 'sym' && o.t === 'terminal') { const c = Object.hasOwn(doc.cables, o.cab || '') ? doc.cables[o.cab] : null; s += `<label class="check"><input type="checkbox" id="p-br" data-br ${o.br ? 'checked' : ''}>Brücke zur nächsten Klemme</label>` + f('cab', 'Kabel', o.cab || '') + f('core', 'Ader', o.core || '') + (o.cab ? `<h3>Kabel ${esc(o.cab)}</h3>` + [['type', 'Typ'], ['q', 'Querschnitt in mm²'], ['len', 'Länge in m']].map(([k, l]) => `<label>${l}<input id="c-${k}" data-cable="${k}" value="${esc(c ? c[k] : '')}"></label>`).join('') : ''); }
  if (o.k === 'table') s += `<label>Inhalt<select id="p-what" data-p="what"><option value="">Klemmplan</option><option value="cables"${o.what ? ' selected' : ''}>Kabelplan</option></select></label>`;
  if (o.k === 'scope') { const on = o.sig.split(/\s*[,;]\s*/).filter(Boolean), q = symbols(doc), all = [...new Set([...q.filter(p => p.t === 'pot' && !/^(0V|GND)$/i.test(p.val)).map(p => p.val), ...q.filter(p => ['ac', 'pulse', 'source', 'res', 'cap', 'ind', 'diode', 'npn', 'lamp', 'motor', 'coil', 'fuse'].includes(p.t)).flatMap(p => p.t === 'fuse' ? [p.ref + '.I'] : [p.ref, p.ref + '.I'])])];
    s += f('t', 'Dauer', o.t) + f('sig', 'Kurven', o.sig) + `<p class="hint">Antippen zum Ein- und Ausschalten. „.I“ ist der Strom.</p><div class="chips">${all.slice(0, 80).map(n => `<button data-sig="${esc(n)}" class="${on.includes(n) ? 'on' : ''}" aria-pressed="${on.includes(n)}">${esc(n)}</button>`).join('')}</div>`; }
  if (o.k === 'lay') s += '<p class="hint">Ansicht im Schaltschrank. Umbenennen wirkt auch im Schaltplan.</p>' + f('ref', 'Kennzeichen', o.ref);
  if (o.k === 'text') s += `<label>Text<textarea id="p-s" data-p="s">${esc(o.s)}</textarea></label>` + f('size', 'Größe', o.size, 'number');
  if (o.k === 'wire') s += `<p class="hint">Netz ${esc(net.nets.get(net.wire(o.id))?.name || 'ohne Anschluss')}${sim ? ', ' + num(sim.volt(net.wire(o.id)), 'V') : ''}</p>`;
  const sw = (p, l) => `<label>${l}</label><div class="sw">${COLORS.filter(c => c !== 'none' || p === 'fill').map(c => `<button data-color="${p}|${c}" class="${o[p] === c ? 'on' : ''}" aria-label="${c === 'none' ? 'keine Füllung' : c}" style="background:${c === 'none' ? 'linear-gradient(135deg,#fff 46%,#e4002b 46% 54%,#fff 54%)' : c}"></button>`).join('')}</div>`;
  if (['rect', 'ellipse'].includes(o.k)) s += sw('fill', 'Fläche') + sw('color', 'Rand'); if (['text', 'arrow'].includes(o.k)) s += sw('color', 'Farbe');
  return s + `<h3>Animation</h3>${o.anim.map((a, i) => `<div class="row"><select id="fx-${i}" data-fx="${i}" aria-label="Effekt">${Object.entries(FX).filter(([k]) => (k !== 'draw' || o.k === 'wire' || o.k === 'scope') && (k !== 'flow' || o.k === 'wire') && (k !== 'slowmo' || o.k === 'scope') && (k !== 'press' && k !== 'release' || switchOf(o))).map(([k, l]) => `<option value="${k}"${k === a.fx ? ' selected' : ''}>${l}</option>`).join('')}</select><input id="st-${i}" data-st="${i}" type="number" min="0" max="99" value="${a.step}" aria-label="Schritt"><button data-unfx="${i}" aria-label="Animation entfernen">×</button></div>`).join('')}<button class="btn" data-a="animate">Animation hinzufügen</button>`;
}
const flow = () => { const l = objs().flatMap(o => o.anim.map(a => ({o, a}))).sort((a, b) => a.a.step - b.a.step); return l.length ? `<div class="scroll"><table>${l.map(({o, a}) => `<tr><td>${a.step}</td><td>${FX[a.fx]}</td><td>${esc(title(o))}</td></tr>`).join('')}</table></div>` : '<p class="hint">Alles ist sofort zu sehen. Etwas antippen und „Animation hinzufügen“ wählen.</p>'; };
const title = o => o.k === 'sym' ? (o.t === 'pot' ? o.val : label(o)) : o.k === 'lay' ? o.ref + ' im Schrank' : o.k === 'text' ? o.s.split('\n')[0].slice(0, 26) : {wire: 'Leitung', rect: 'Rechteck', ellipse: 'Ellipse', arrow: 'Pfeil', table: o.what ? 'Kabelplan' : 'Klemmplan', scope: `Diagramm ${o.sig}`, img: 'Bild'}[o.k];
const pane = e => session.panes(e).map(p => `<aside class="pane ${e}" data-pane="${p.id}" style="${e === 'left' || e === 'right' ? 'width' : 'height'}:${p.size}px">${e === 'left' || e === 'right' ? `<h2>${esc(p.label)}</h2>` : ''}${PANES[p.id]()}</aside>`).join('');
function render() {
  const scroll = Object.fromEntries([...document.querySelectorAll('.pane,.sheet')].map(e => [e.dataset.pane, [e.scrollLeft, e.scrollTop]])), focus = document.activeElement?.id, typed = $('#ed textarea')?.value;
  const app = $('#app'), show = showing(); document.documentElement.style.setProperty('--s', plan.device.slot + 'px'); document.body.classList.toggle('show', show);
  const keep = $('#canvas'), sh = sheet === '__menu__' ? `<div class="menu">${session.menu().map(i => { const k = (plan.plan.placements[i] || []).find(c => c.kind === 'shortcut'); return `<button data-a="${i}">${icon(i)}${esc(session.action(i).label)}${k ? `<kbd>${esc(keyName(k.keys))}</kbd>` : ''}</button>`; }).join('')}</div>` : sheet && !show ? `<div class="pane"><h2>${esc(plan.panes[sheet].label)}</h2>${PANES[sheet]()}</div>` : '';
  const ed = editing && byId(editing);
  app.innerHTML = `${bar('top')}<div id="mid">${bar('left')}${pane('left')}<main id="slot"></main>${pane('right')}${bar('right')}</div>${ed ? `<div id="ed"><textarea id="edt" aria-label="${ed.k === 'text' ? 'Text' : 'Wert'}">${esc(typed ?? (ed.k === 'text' ? ed.s : ed.k === 'lay' ? ed.ref : ed.val))}</textarea><button class="btn main" data-a="done_text">Fertig</button></div>` : pane('bottom') + bar('bottom')}${sh ? `<div class="sheet" data-pane="sheet"><button class="x" data-x aria-label="Schließen">×</button>${sh}</div>` : ''}`;
  const canvas = keep || Object.assign(document.createElement('div'), {id: 'canvas', innerHTML: '<svg><g class="cam"></g></svg>'}); $('#slot').replaceWith(canvas);
  for (const e of document.querySelectorAll('.pane,.sheet')) if (scroll[e.dataset.pane]) [e.scrollLeft, e.scrollTop] = scroll[e.dataset.pane];
  if (focus && document.getElementById(focus)) document.getElementById(focus).focus();
  paint();
  if (sim && sim.short) toast('Kurzschluss! Leitungen prüfen.', 1); else if (sim && !sim.settled) toast('Das Relais flattert: Es schaltet sich selbst wieder ab.', 1);
}
function camera() {
  const c = $('#canvas'), cw = c.clientWidth, ch = c.clientHeight; let b = [0, 0, ...sizeOf(page())], m = showing() ? 0 : 14;
  const z = showing() && objs().find(o => o.anim.some(a => a.fx === 'zoom' && a.step === step)); if (z) { b = bounds(z, doc); m = 20; }
  if (fitted || showing()) { const k = Math.max(.02, Math.min((cw - 2 * m) / b[2], (ch - 2 * m) / b[3])); view = {k, x: (cw - b[2] * k) / 2 - b[0] * k, y: (ch - b[3] * k) / 2 - b[1] * k}; }
  $('.cam').style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`;
}
function paint() {       // only the drawing, used while dragging
  const c = context(), show = showing(); let over = '';
  if (!show) {
    const refs = new Set(sel.map(byId).filter(o => o && o.ref).map(o => o.ref)), wide = 12 / view.k;
    for (const o of objs()) {
      const b = bounds(o, doc);
      if (o.k === 'wire') over += `<path data-id="${o.id}" class="hit" d="M${o.pts.map(p => p.join(' ')).join('L')}" style="fill:none" stroke-width="${Math.max(12, wide)}"/>`;
      else if (o.k !== 'rect' && o.k !== 'ellipse') over += `<rect data-id="${o.id}" class="hit" x="${b[0]}" y="${b[1]}" width="${Math.max(b[2], 12)}" height="${Math.max(b[3], 12)}"/>`;
      if (o.ref && refs.has(o.ref) && !sel.includes(o.id)) over += `<rect class="same" x="${b[0] - 3}" y="${b[1] - 3}" width="${b[2] + 6}" height="${b[3] + 6}"/>`;
      if (sel.includes(o.id)) over += o.k === 'wire' ? `<path class="sel" style="stroke-width:5;stroke-dasharray:none;opacity:.35" d="M${o.pts.map(p => p.join(' ')).join('L')}"/>` : `<rect class="sel" x="${b[0] - 3}" y="${b[1] - 3}" width="${b[2] + 6}" height="${b[3] + 6}"/>`;
    }
    const r = Math.min(13, Math.max(9, 14 / view.k));
    if (!simOn) for (const o of objs()) if (o.k === 'sym') for (const p of pinsOf(o)) over += `<circle class="pin" data-id="${o.id}" data-pin="${p.i}" cx="${p.x}" cy="${p.y}" r="${r}"/>${session.state.tool === 'wire' ? `<circle class="dot" cx="${p.x}" cy="${p.y}" r="4"/>` : ''}`;
    const o = sel.length === 1 && byId(sel[0]); if (o && 'w' in o) { const y = o.k === 'table' ? bounds(o, doc)[3] : o.h; over += `<circle class="grip" data-grip cx="${o.x + o.w}" cy="${o.y + y}" r="${Math.max(8, 11 / view.k)}"/>`; }
  }
  $('.cam').style.setProperty('--t', cur ? `-${(performance.now() % 1200) / 1000}s` : '0s');
  $('.cam').innerHTML = drawPage(page(), c) + over + ghost; fresh = false; camera();
}
let toastTimer; function toast(s, bad) { const t = $('#toast'); t.textContent = s; t.className = 'show' + (bad ? ' bad' : ''); clearTimeout(toastTimer); toastTimer = setTimeout(() => { const n = $('#toast'); if (n) n.className = ''; }, bad ? 4000 : 2400); }

// ---- dialogs ---------------------------------------------------------------------------------------
const dialog = html => { const d = $('#dlg'); d.innerHTML = html; d.showModal(); };
let file = null, downloads = null;
if (window.claude?.use) window.claude.use('downloads').then(d => downloads = d, () => {});
function exportDialog(name, filename, data, type, extra) {
  file = {filename, data, type}; const text = data.replace(/^\ufeff/, '');
  dialog(`<h2>${esc(name)}</h2>${extra}<pre>${esc(text.length > 6000 ? text.slice(0, 6000) + '\n…' : text)}</pre><div class="btns"><button class="btn main" data-dl>${esc(filename)} herunterladen</button><button class="btn" data-copy>Kopieren</button><button class="btn" data-x>Schließen</button></div>`);
}
async function download(b) {
  const data = new Blob([file.data], {type: file.type});
  try {
    if (downloads) await downloads.save({filename: file.filename, data});
    else if (window.claude?.use) { b.textContent = 'Hier nicht möglich, bitte kopieren'; return; }
    else { const a = Object.assign(document.createElement('a'), {href: URL.createObjectURL(data), download: file.filename}); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
    b.textContent = 'Heruntergeladen';
  } catch { b.textContent = 'Nicht gespeichert, bitte kopieren'; }
}

// ---- import: a Studio file replaces the document, everything else adds pages and can be undone -----------
async function shrink(blob) {
  const img = await createImageBitmap(blob), k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = Object.assign(document.createElement('canvas'), {width: Math.max(1, Math.round(img.width * k)), height: Math.max(1, Math.round(img.height * k))});
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return {url: c.toDataURL('image/webp', .88), w: c.width, h: c.height};
}
const decode = buf => { const b = new Uint8Array(buf); if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b); try { return new TextDecoder('utf-8', {fatal: true}).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); } };
async function openFile(f) {
  const name = f.name.replace(/\.[^.]*$/, ''), ext = f.name.split('.').pop().toLowerCase();
  try {
    if (f.size > 1e8) throw new Error('Die Datei ist größer als 100 MB.');
    if (ext === 'json') { let d; try { d = JSON.parse(await f.text()); } catch { throw new Error('Das ist keine Studio-Datei.'); } return load(d); }
    if (/^(png|jpe?g|gif|webp|svg)$/.test(ext)) {
      if (ext === 'svg') throw new Error('SVG-Bilder bitte vorher als PNG speichern.'); const p = await shrink(f), id = uid(), [pw, ph] = sizeOf(page()), k = Math.min(1, pw * .6 / p.w, ph * .6 / p.h); images[id] = p.url;
      const o = {id: uid(), k: 'img', src: id, w: Math.round(p.w * k), h: Math.round(p.h * k), anim: []}; o.x = Math.round((pw - o.w) / 2); o.y = Math.round((ph - o.h) / 2); return change(() => { objs().push(o); sel = [o.id]; }); }
    toast('Wird gelesen …'); let r;
    if (ext === 'pptx') { const ctx = document.createElement('canvas').getContext('2d'); r = await importPptx(await f.arrayBuffer(), name, (s, size) => { ctx.font = `${size >= 28 ? 800 : 500} ${size}px ${FONT}`; return ctx.measureText(s).width; }); }
    else if (ext === 'sch') r = importQucs(decode(await f.arrayBuffer()), name); else if (/^(csv|txt)$/.test(ext)) r = importConnections(decode(await f.arrayBuffer()), name);
    else if (/^(elk|elt|epdz|zw1|ema)$/.test(ext)) throw new Error('Das EPLAN-Projektformat ist nicht offengelegt. Bitte in EPLAN die Verbindungsliste als CSV ausgeben und diese öffnen.');
    else if (ext === 'ppt' || ext === 'odp' || ext === 'potx') throw new Error('Bitte vorher in PowerPoint oder LibreOffice als .pptx speichern.'); else throw new Error('Dieses Dateiformat kennt das Studio nicht.');
    const pics = {}; await Promise.all((r.images || []).map(async i => { try { pics[i.id] = (await shrink(i.blob)).url; } catch { r.notes.push('Ein Bild war nicht lesbar'); } }));
    const clean = normalize({title: name, pages: r.pages, cables: r.cables, images: pics}), blank = doc.pages.length === 1 && !objs().length; Object.assign(images, clean.images);
    if (blank) { doc.pages = []; doc.title = name; } const renamed = merge(doc, clean.doc); pageNo = blank ? 0 : doc.pages.length - clean.doc.pages.length; sel = []; fitted = true; simOn = false; cur = null; if (session.state.tool !== 'select') session.sync({tool: 'select'}); commit(); update();
    $('#toast').className = ''; const n = clean.doc.pages.length; dialog(`<h2>${esc(f.name)} übernommen</h2><p>${n === 1 ? 'Eine Seite' : n + ' Seiten'} hinzugefügt. Rückgängig nimmt alles zurück.</p>${renamed.length ? `<p>Doppelte Kennzeichen: ${esc(renamed.slice(0, 12).join(', '))}${renamed.length > 12 ? ' …' : ''}</p>` : ''}${r.notes.length ? `<h3>Hinweise</h3><div class="scroll"><ul>${r.notes.slice(0, 40).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}<div class="btns"><button class="btn main" data-x>Ansehen</button></div>`);
  } catch (e) { toast(e instanceof TypeError || e instanceof RangeError ? 'Die Datei ließ sich nicht lesen' : e.message, 1); }
}
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); if (!showing() && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]); });

// ---- input: buttons ---------------------------------------------------------------------------------
const run = id => { if (id === '__menu__') { sheet = sheet ? null : id; render(); return; } if (!id.startsWith('open_')) sheet = sheet === 'props' && id === 'animate' ? sheet : null; session.run(id); if (session.state.mode !== 'text') render(); };
let hold, swallow = false;
document.addEventListener('click', e => {
  if (swallow) { swallow = false; e.stopPropagation(); return; }
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if ('x' in d) { if (b.closest('dialog')) $('#dlg').close(); else { sheet = null; render(); } }
  else if (d.sample) { $('#dlg').close(); load(SAMPLES[d.sample].make()); }
  else if ('dl' in d) download(b);
  else if ('copy' in d) navigator.clipboard.writeText(file.data.replace(/^\ufeff/, '')).then(() => b.textContent = 'Kopiert', () => b.textContent = 'Bitte von Hand markieren');
  else if (d.a) { if (b.closest('dialog')) { $('#dlg').close(); COMMANDS[d.a](); } else run(d.a); }
  else if (d.item) pick(d.item);
  else if (d.page) { pageNo = +d.page; sel = []; fitted = true; sheet = null; if (session.state.tool !== 'select') session.sync({tool: 'select'}); update(); }
  else if (d.sig) change(() => { const o = byId(sel[0]), l = o.sig.split(/\s*[,;]\s*/).filter(Boolean); o.sig = (l.includes(d.sig) ? l.filter(x => x !== d.sig) : [...l, d.sig].slice(-6)).join(', '); });
  else if (d.color) { const [p, c] = d.color.split('|'); change(() => byId(sel[0])[p] = c); }
  else if (d.unfx) change(() => byId(sel[0]).anim.splice(+d.unfx, 1));
}, true);
const pick = t => { if (item === t) { run('t_select'); return; } sel = []; item = t; sheet = null; session.run('pick_item'); render(); toast('Jetzt auf die Seite tippen'); };
document.addEventListener('change', e => {
  const d = e.target.dataset, v = e.target.value, o = byId(sel[0]);
  if (d.p) change(() => { if (d.p === 'title') doc.title = v || 'Unbenannt'; else if (d.p === 'name') page().name = v; else if (!o) return; else if (d.p === 'ref') rename(o, v.trim()); else if (d.p === 'size') o.size = Math.max(8, Math.min(200, +v || 28)); else if (d.p === 'pins') o.pins = blockPins(v.split(',').map(x => x.trim().slice(0, 20)).filter(Boolean).slice(0, 80)); else if (['cab', 'core', 'what'].includes(d.p) && !v.trim()) delete o[d.p]; else { o[d.p] = d.p === 's' ? v : v.trim(); if (d.p === 'cab' && !Object.hasOwn(doc.cables, o.cab)) doc.cables[o.cab] = {type: '', q: '', len: ''}; } });
  else if ('br' in d) change(() => { if (e.target.checked) o.br = true; else delete o.br; }); else if (d.cable) change(() => { if (!Object.hasOwn(doc.cables, o.cab)) doc.cables[o.cab] = {type: '', q: '', len: ''}; doc.cables[o.cab][d.cable] = v.trim(); });
  else if (d.fx) change(() => o.anim[+d.fx].fx = v); else if (d.st) change(() => o.anim[+d.st].step = Math.max(0, Math.min(99, Math.round(+v) || 0)));
  else if (e.target.id === 'file' && e.target.files[0]) { const f = e.target.files[0]; e.target.value = ''; openFile(f); }
});
document.addEventListener('keydown', e => {
  if ($('#dlg').open) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (typing && !(session.state.mode === 'text' && (e.key === 'Escape' || e.key === 'Enter' && (e.ctrlKey || e.metaKey || byId(editing)?.k !== 'text')))) return;
  if (session.state.mode === 'text') { e.preventDefault(); return run('done_text'); }
  if (e.key === 'Escape' && sel.length) { sel = []; return update(); }
  const k = (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.key === ' ' && showing() ? 'ArrowRight' : e.key === 'Backspace' ? 'Delete' : e.ctrlKey || e.metaKey ? e.key.toUpperCase() : e.key), step = {ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10]}[e.key];
  if (step && sel.length) { e.preventDefault(); return change(() => move(objs(), sel, ...step)); }
  if (e.key === 'Enter' && e.target.tagName === 'BUTTON') return;
  const id = session.resolve('shortcut', k); if (id) { e.preventDefault(); run(id); }
});

// ---- input: canvas ----------------------------------------------------------------------------------
const local = e => { const r = $('#canvas').getBoundingClientRect(); return [(e.clientX - r.left - view.x) / view.k, (e.clientY - r.top - view.y) / view.k]; };
const snap = v => Math.round(v / 10) * 10;
function zoom(f, cx, cy) { const c = $('#canvas'); cx ??= c.clientWidth / 2; cy ??= c.clientHeight / 2; const k = Math.max(.1, Math.min(8, view.k * f)); view = {k, x: cx - (cx - view.x) * k / view.k, y: cy - (cy - view.y) * k / view.k}; fitted = false; paint(); }
const move = (list, ids, dx, dy) => transform(list, ids, o => { if (o.k === 'wire') o.pts = o.pts.map(([x, y]) => [x + dx, y + dy]); else { o.x += dx; o.y += dy; } });
function nearPin([x, y]) { let best = null, d = Math.max(14, 18 / view.k); for (const o of objs()) if (o.k === 'sym') for (const p of pinsOf(o)) { const l = Math.hypot(p.x - x, p.y - y); if (l < d) { d = l; best = {p: [p.x, p.y], dir: [p.dx, p.dy]}; } } if (best) return best;
  for (const w of objs()) if (w.k === 'wire') w.pts.forEach((b, i) => { if (!i) return; const a = w.pts[i - 1], q = [0, 1].map(c => Math.max(Math.min(a[c], b[c]), Math.min(Math.max(a[c], b[c]), snap([x, y][c])))), l = Math.hypot(q[0] - x, q[1] - y); if (l < d) { d = l; best = {p: q}; } });
  return best || {p: [snap(x), snap(y)]}; }
function addWire(a, b) { const pts = route(a.p, b.p, a.dir, b.dir); if (pts.length < 2) return; const o = {id: uid(), k: 'wire', pts, anim: []}; change(() => objs().push(o)); }
function place(t, [x, y]) {
  x = snap(x); y = snap(y); const b = {id: uid(), anim: [], x, y}; let o;
  if (LIB[t]) { o = {...b, k: 'sym', t, r: 0, ...nextRef(doc, t)}; if (t === 'block') o.pins = blockPins(['1', '2', '3', '4']); else if (t !== 'npn') insertIntoWire(o); }
  else if (t === 'scope') { const n = [...new Set(symbols(doc).filter(q => q.t === 'pot' && !/^(0V|GND)$/i.test(q.val)).map(q => q.val))], w = symbols(doc).find(q => q.t === 'ac' || q.t === 'pulse'); o = {...b, k: 'scope', x: x - 240, y: y - 130, w: 480, h: 260, sig: n.slice(0, 2).join(', ') || symbols(doc).find(q => ['lamp', 'res', 'motor', 'coil'].includes(q.t))?.ref || '', t: w ? SI(3 / waveform(w).hz) + 's' : '20ms'}; }
  else if (t === 'text') o = {...b, k: 'text', s: 'Text', size: 28, color: '#111111'};
  else if (t === 'table') o = {...b, k: 'table', w: 720, h: 200, fill: 'none', color: '#111111'};
  else o = {...b, k: t, x: x - 80, y: y - 50, w: 160, h: 100, fill: t === 'arrow' ? 'none' : '#ffd400', color: t === 'arrow' ? '#e4002b' : '#111111'};
  objs().push(o); commit(); session.run('placed'); sel = [o.id]; update();
  if (t === 'text') run('edit_text');
}
function insertIntoWire(o) {   // dropping a part on a wire cuts the wire and connects both ends
  if (o.t === 'pot') { const n = nearPin([o.x, o.y]); [o.x, o.y] = n.p; return; }
  for (const w of objs()) if (w.k === 'wire') for (let i = 1; i < w.pts.length; i++) {
    const [a, b] = [w.pts[i - 1], w.pts[i]], v = a[0] === b[0], c = v ? 1 : 0, near = Math.abs((v ? o.x : o.y) - a[1 - c]) <= 10, lo = Math.min(a[c], b[c]), hi = Math.max(a[c], b[c]);
    if (!near || hi - lo < 60) continue; const at = Math.max(lo + 30, Math.min(hi - 30, v ? o.y : o.x)); if (Math.abs(at - (v ? o.y : o.x)) > 30) continue;
    [o.x, o.y] = v ? [a[0], at] : [at, a[1]]; o.r = v ? 0 : 270;
    const [p, q] = pinsOf(o).map(z => [z.x, z.y]).sort((s, t) => Math.hypot(s[0] - a[0], s[1] - a[1]) - Math.hypot(t[0] - a[0], t[1] - a[1]));
    const parts = [[...w.pts.slice(0, i), p], [q, ...w.pts.slice(i)]].filter(l => l.length > 2 || l[0][0] !== l[1][0] || l[0][1] !== l[1][1]);
    page().objs = objs().flatMap(x => x === w ? parts.map((pts, n) => ({...clone(w), id: n ? uid() : w.id, pts})) : [x]); return;
  }
}
let lastTap = {t: 0}, wireStart = null;
const gesture = name => session.trigger('gesture', name);
document.addEventListener('pointerdown', e => {
  const alt = e.target.closest('[data-alt]'); clearTimeout(hold);
  if (alt && e.button === 0) { hold = setTimeout(() => { swallow = true; addEventListener('pointerup', () => setTimeout(() => swallow = false, 60), {once: true}); run(alt.dataset.alt); }, 500); return; }
  const lib = e.target.closest('[data-item]'); if (lib && e.pointerType === 'mouse') { g = {type: 'lib', t: lib.dataset.item, x: e.clientX, y: e.clientY}; return; }
  if (!e.target.closest('#canvas') || e.button > 1) return;
  if (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && session.state.mode !== 'text') document.activeElement.blur();
  if (sheet) { sheet = null; render(); }
  pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pointers.size > 1) { if (g && g.snapshot) { page().objs = JSON.parse(g.snapshot); recompute(); paint(); } ghost = ''; const [a, b] = [...pointers.values()]; g = {type: 'multi', n: Math.max(pointers.size, g?.n || 0), d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], moved: g?.type === 'multi' && g.moved}; return; }
  const p = local(e), hit = e.target.closest('[data-id]'), id = hit && hit.dataset.id, o = id && byId(id), st = session.state;
  g = {type: 'tap', sx: e.clientX, sy: e.clientY, p, id: o ? id : null, moved: false, add: e.shiftKey || e.ctrlKey || e.metaKey, mouse: e.pointerType === 'mouse'};
  if (st.mode === 'text') { run('done_text'); g = null; pointers.delete(e.pointerId); return; }
  if (e.button === 1) { g.type = 'pan'; return; }
  if (o?.k === 'scope' && (simOn || st.mode === 'show')) { g.type = 'scrub'; return; }
  if (st.mode === 'show') return;
  if (st.tool === 'wire') { g.type = 'wire'; g.from = nearPin(p); }
  else if (st.tool === 'place') g.type = 'place';
  else if ('grip' in e.target.dataset) { g.type = 'grip'; g.o = byId(sel[0]); g.w = g.o.w; g.h = g.o.h; }
  else if ('pin' in e.target.dataset && !sel.includes(id)) { g.type = 'pin'; g.from = nearPin(p); }
  else if (o && !(simOn && switchOf(o))) { g.type = 'object'; }
});
document.addEventListener('pointermove', e => {
  if (g?.type === 'lib') { if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 8 && item !== g.t) { sel = []; item = g.t; session.run('pick_item'); render(); } }
  if (e.pointerType === 'mouse' && session.state.tool === 'place' && item && e.target.closest?.('#canvas')) { const [x, y] = local(e).map(snap); ghost = LIB[item] ? `<g class="ghost">${item === 'pot' ? `<circle cx="${x}" cy="${y}" r="5" fill="${RED}"/>` : `<g transform="translate(${x} ${y})" fill="none" stroke="${RED}" stroke-width="2.200">${SYMBOL[item]({on: 0})}</g>`}</g>` : `<rect class="ghost" x="${x - 60}" y="${y - 30}" width="120" height="60" fill="${RED}" opacity=".2"/>`; paint(); }
  if (e.pointerType === 'mouse' && wireStart && !g) { const n = nearPin(local(e)); ghost = wireGhost(wireStart, n); paint(); }
  if (!g && e.pointerType === 'mouse' && !cur?.play && session.state.tool === 'select' && session.state.mode !== 'text') {      // the pointer reads values off the curve
    const id = e.target.closest?.('[data-id]')?.dataset.id, o = id && byId(id); if (o?.k === 'scope') { const i = scopeIndex(o, local(e)[0]); if (cur?.id !== id || cur.i !== i) { cur = {id, i}; paint(); } } else if (cur) { cur = null; paint(); }
  }
  if (!pointers.has(e.pointerId) || !g) { return; }
  pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (g.type === 'multi') {
    if (pointers.size !== 2 || g.n > 2 || showing()) return; const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (!g.moved && Math.abs(d - g.d) < 14 && Math.hypot(m[0] - g.m[0], m[1] - g.m[1]) < 14) return;
    // The plan decides whether two fingers mean zooming here; the movement itself is followed continuously.
    if (g.moved && session.resolve('gesture', 'pinch_out') === 'zoom_in') { const r = $('#canvas').getBoundingClientRect(); view.x += m[0] - g.m[0]; view.y += m[1] - g.m[1]; zoom(d / g.d, m[0] - r.left, m[1] - r.top); }
    g.moved = true; g.d = d; g.m = m; return;
  }
  clearTimeout(hold); const dx = e.clientX - g.sx, dy = e.clientY - g.sy, first = !g.moved;
  if (first && Math.hypot(dx, dy) < (g.mouse ? 4 : 9)) return; g.moved = true; const p = local(e);
  if (g.type === 'scrub') { const o = byId(g.id); if (o) { cur = {id: o.id, i: scopeIndex(o, p[0])}; paint(); } }
  else if (g.type === 'pan') { view.x += e.movementX; view.y += e.movementY; fitted = false; paint(); }
  else if (g.type === 'wire' || g.type === 'pin') { ghost = wireGhost(g.from, nearPin(p)); paint(); }
  else if (g.type === 'grip') { g.o.w = snap(g.w + p[0] - g.p[0]); g.o.h = snap(g.h + p[1] - g.p[1]); if (g.o.k !== 'arrow') { g.o.w = Math.max(20, g.o.w); g.o.h = Math.max(20, g.o.h); } if (g.o.k === 'img') g.o.h = Math.max(1, Math.round(g.o.w * g.h / g.w)); if (g.o.k === 'scope') { g.o.w = Math.max(200, g.o.w); g.o.h = Math.max(120, g.o.h); } paint(); }
  else if (g.type === 'object') {
    if (first) { if (!sel.includes(g.id)) { sel = g.add ? [...sel, g.id] : [g.id]; update(); } g.snapshot = JSON.stringify(objs()); }
    page().objs = JSON.parse(g.snapshot); move(objs(), sel, snap(p[0] - g.p[0]), snap(p[1] - g.p[1])); recompute(); paint();
  } else if (g.type === 'tap' && g.mouse && !showing() && !session.resolve('gesture', 'swipe_left')) { g.box = [Math.min(p[0], g.p[0]), Math.min(p[1], g.p[1]), Math.abs(p[0] - g.p[0]), Math.abs(p[1] - g.p[1])]; ghost = `<rect class="sel" x="${g.box[0]}" y="${g.box[1]}" width="${g.box[2]}" height="${g.box[3]}"/>`; paint(); }
});
const wireGhost = (a, b) => `<path class="ghost" d="M${route(a.p, b.p, a.dir, b.dir).map(p => p.join(' ')).join('L')}" fill="none" stroke="${RED}" stroke-width="4"/><circle class="dot" cx="${b.p[0]}" cy="${b.p[1]}" r="6"/>`;
document.addEventListener('pointerup', e => {
  clearTimeout(hold); const had = pointers.delete(e.pointerId);
  if (g?.type === 'lib') { const t = g.t; g = null; if (e.target.closest?.('#canvas') || document.elementFromPoint(e.clientX, e.clientY)?.closest('#canvas')) { ghost = ''; place(t, local(e)); swallow = true; setTimeout(() => swallow = false, 60); } return; }
  if (!had || !g) return;
  if (g.type === 'multi') { if (pointers.size) return; const {n, moved} = g; g = null; if (!moved) gesture(n > 2 ? 'three_finger_tap' : 'two_finger_tap'); else render(); return; }
  const t = g, p = local(e); g = null; ghost = '';
  if (t.type === 'scrub') { if (!t.moved) { if (cur?.play) { cur.play = false; paint(); } else playScope(t.id); } return; }
  if (t.type === 'place') return t.moved && !t.mouse ? paint() : place(item, p);
  if (t.type === 'wire') { if (t.moved) { wireStart = null; addWire(t.from, nearPin(p)); } else if (wireStart) { const a = wireStart; wireStart = null; addWire(a, t.from); } else { wireStart = t.from; toast('Jetzt das Ziel antippen'); } return paint(); }
  if (t.type === 'pin' && t.moved) { addWire(t.from, nearPin(p)); return paint(); }
  if ((t.type === 'object' || t.type === 'grip') && t.moved) { commit(); return update(); }
  if (t.box) { const [x, y, w, h] = t.box; sel = objs().filter(o => { const b = bounds(o, doc); return b[0] >= x && b[1] >= y && b[0] + b[2] <= x + w && b[1] + b[3] <= y + h; }).map(o => o.id); return update(); }
  if (t.moved) { const dx = e.clientX - t.sx, dy = e.clientY - t.sy; if (Math.max(Math.abs(dx), Math.abs(dy)) > 36) gesture(Math.abs(dx) > Math.abs(dy) ? dx < 0 ? 'swipe_left' : 'swipe_right' : dy < 0 ? 'swipe_up' : 'swipe_down'); return; }
  const o = t.id && byId(t.id), sw = switchOf(o);
  if (sw && (showing() || simOn)) { if (pressed[sw.ref]) delete pressed[sw.ref]; else pressed[sw.ref] = true; recompute(); return render(); }
  if (showing()) { if (t.mouse) run('next_step'); return; }
  const now = performance.now(), twice = now - lastTap.t < 340 && lastTap.id === t.id; lastTap = twice ? {t: 0} : {t: now, id: t.id};
  if (twice && gesture('double_tap')) return;
  sel = o ? t.add ? sel.includes(o.id) ? sel.filter(i => i !== o.id) : [...sel, o.id] : [o.id] : []; update();
});
document.addEventListener('pointercancel', e => { clearTimeout(hold); pointers.delete(e.pointerId); if (g?.snapshot) page().objs = JSON.parse(g.snapshot); g = null; ghost = ''; if (session) update(); });
document.addEventListener('contextmenu', e => { const a = e.target.closest('[data-alt]'); if (a || e.target.closest('#canvas')) e.preventDefault(); if (a && e.pointerType === 'mouse') { clearTimeout(hold); run(a.dataset.alt); } });
document.addEventListener('wheel', e => { if (!e.target.closest('#canvas') || showing()) return; e.preventDefault(); const r = $('#canvas').getBoundingClientRect(); if (e.ctrlKey || e.metaKey || !e.shiftKey && Math.abs(e.deltaY) >= 50 && !e.deltaX) zoom(Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * (Math.abs(e.deltaY) < 50 ? .01 : .0018)), e.clientX - r.left, e.clientY - r.top); else { view.x -= e.deltaX || (e.shiftKey ? e.deltaY : 0); view.y -= e.shiftKey ? 0 : e.deltaY; fitted = false; paint(); } }, {passive: false});
addEventListener('resize', () => { choosePlan(); render(); });

// ---- start ------------------------------------------------------------------------------------------
choosePlan();
let begin; try { begin = JSON.parse(localStorage.getItem(KEY)); if (begin) begin.images = JSON.parse(localStorage.getItem(KEY + '-images') || '{}'); } catch { /* none */ }
try { load(begin || SAMPLES.latch.make()); } catch { load(SAMPLES.latch.make()); }
if (!begin) { pageNo = 1; update(); }
