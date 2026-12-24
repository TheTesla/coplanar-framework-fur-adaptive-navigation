// Foreign files -> pages. Every importer returns {title, pages, cables?, images?, notes: [what was left out]}.
if (typeof module !== 'undefined') Object.assign(globalThis, require('./sim.js'), require('./qucs-pins.js'));
const newId = () => 'i' + Math.random().toString(36).slice(2, 11);
const count = list => [...list.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map())].map(([k, n]) => (n > 1 ? `${n}× ` : '') + k);
// Page size that holds everything; always 16:9 and at least the normal slide.
function fitPage(page, box, margin = 60) {
  const w = Math.max(1200, box[2] - box[0] + 2 * margin, (box[3] - box[1] + 2 * margin) * 16 / 9), s = Math.ceil(w / 160) * 160;
  if (w > 1200) { page.w = s; page.h = s * 9 / 16; }
  const W = page.w || 1200, H = page.h || 675, g = v => Math.round(v / 10) * 10, dx = g((W - box[0] - box[2]) / 2), dy = g((H - box[1] - box[3]) / 2);
  for (const o of page.objs) if (o.k === 'wire') o.pts = o.pts.map(([x, y]) => [x + dx, y + dy]); else { o.x += dx; o.y += dy; }
  return page;
}

// ---- Qucs-S schematic (.sch) --------------------------------------------------------------------------
const QUCS_TYPE = {R: 'res', RR: 'res', R_SPICE: 'res', C: 'cap', C_SPICE: 'cap', L: 'ind', L_SPICE: 'ind', Vdc: 'source', S4Q_V: 'source', Vac: 'ac', Vrect: 'pulse', Diode: 'diode', DIODE_SPICE: 'diode', IProbe: 'fuse', NPN_SPICE: 'npn', _BJT: 'npn'};
const SI = v => { if (!(Math.abs(v) > 0)) return '0'; const e = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'u'], [1e-9, 'n'], [1e-12, 'p']].find(([f]) => Math.abs(v) >= f * .9999) || [1e-12, 'p']; return +(v / e[0]).toPrecision(4) + e[1]; };
const qucsValue = s => { const m = /^\s*(-?[\d.]+(?:e[-+]?\d+)?)\s*(Meg|MEG|meg|[fpnuµmkKMGT]?)/.exec(s || ''); if (!m) return NaN; const u = m[2]; return parseFloat(m[1]) * ({f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12}[u] || (/meg/i.test(u) ? 1e6 : 1)); };
function importQucs(text, title) {
  if (!/^\s*<Qucs Schematic/.test(text)) throw new Error('Das ist kein Qucs-Schaltplan.');
  const part = n => (new RegExp(`<${n}>([\\s\\S]*?)</${n}>`).exec(text) || [, ''])[1].split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const objs = [], skipped = [], ideal = [], notes = [], text_ = (x, y, s, size = 16) => objs.push({id: newId(), k: 'text', x, y, s, size, color: '#555555', anim: []});
  let T = '', fmax = 0; const probes = new Map();
  for (const line of part('Components')) {
    const m = /^<(\S+) (\S+) (\d+) (-?\d+) (-?\d+) (-?\d+) (-?\d+) (\d) (\d)(.*)>$/.exec(line); if (!m) { skipped.push('unlesbare Zeile'); continue; }
    const [, model, name, active, , , , , mirror, turn, rest] = m, x = +m[4], y = +m[5], props = [...rest.matchAll(/"([^"]*)" ([01])/g)].map(q => q[1]), id = newId(), base = {id, k: 'sym', x, y, r: 0, anim: []};
    if (!(+active & 1)) { skipped.push(`${name} (abgeschaltet)`); continue; }
    if (model === '.TR') { T = SI(qucsValue(props[2]) - (qucsValue(props[1]) || 0)) + 's'; continue; }
    if (/^\.|^(Eqn|NutmegEq|SpicePar|SpiceModel|SpiceIC|INCLSCR|SpiceLib|SpiceInclude|SpiceOptions)$/.test(model)) { skipped.push(`${model.replace('.', 'Simulation ')}`); continue; }
    if (model === 'GND') { objs.push({...base, t: 'pot', ref: '', val: '0V', r: 180}); continue; }
    let pins = QUCS_PINS[model]; if (!pins) { skipped.push(`Bauteil ${model} ${name}`); text_(x - 20, y, `${name} (${model})`); continue; }
    // Same order as Component::load(): parts may start rotated, then mirror, then rotate to the stored angle.
    let r = QUCS_PRE.includes(model) ? 1 : 0; const spin = p => p.map(([a, b]) => [b, -a]); if (r) pins = spin(pins);
    if (+mirror) pins = pins.map(([a, b]) => [a, -b]); for (let to = +turn < r ? +turn + 4 : +turn; r < to; r++) pins = spin(pins);
    let t = QUCS_TYPE[model]; const flavour = props.find(p => /^(npn|pnp)$/i.test(p)); if (model === '_BJT' && !/npn/i.test(flavour || '')) t = null;
    if (model === 'Port') { objs.push({...base, t: 'pot', ref: '', val: name}); continue; }
    if (t) {
      // Our pin order: diode anode first, transistor base first.
      const want = t === 'diode' && model === 'Diode' ? [pins[1], pins[0]] : model === 'NPN_SPICE' ? [pins[1], pins[0], pins[2]] : pins;
      const o = {...base, t, ref: name}; let hit = false;
      for (const mm of [false, true]) for (const rr of [0, 90, 180, 270]) { if (hit) continue; const p = pinsOf({...o, r: rr, m: mm}); if (want.every((w, i) => p[i] && p[i].x === x + w[0] && p[i].y === y + w[1])) { o.r = rr; if (mm) o.m = true; hit = true; } }
      if (hit) {
        const v = SI(qucsValue(props[0]));
        o.val = {ac: () => `${v}V ${SI(qucsValue(props[1]))}Hz${parseFloat(props[2]) ? ` ${parseFloat(props[2])}°` : ''}`, source: () => v + 'V', fuse: () => 'Messung',
          pulse: () => { const a = qucsValue(props[1]), b = qucsValue(props[2]); return `${v}V ${SI(1 / (a + b))}Hz ${+(100 * a / (a + b)).toPrecision(4)}%`; }, npn: () => { const f = /\bbf\s*=\s*([\d.]+)/i.exec(rest); return f ? f[1] : '100'; }, diode: () => ''}[t]?.() ?? v;
        if (/[^\d.\sa-zA-Zµ"-]|^[A-Za-z]/.test(props[0] || '') && ['res', 'cap', 'ind', 'source'].includes(t)) { o.val = props[0]; if (isNaN(parseValue(o.val))) notes.push(`${name}: Wert „${props[0]}“ bitte von Hand eintragen`); }
        if (t === 'ac' || t === 'pulse') fmax = Math.max(fmax, waveform(o).hz);
        if (t === 'fuse') probes.set(name.toLowerCase(), name); if (t === 'diode' || t === 'npn') ideal.push(name);
        objs.push(o); continue;
      }
    }
    objs.push({...base, t: 'block', ref: name, val: model.replace(/^_/, ''), pins: pins.map(([a, b], i) => [String(i + 1), a, b])}); skipped.push(`Rechenmodell für ${model}`);
  }
  for (const line of part('Wires')) {
    const m = /^<(-?\d+) (-?\d+) (-?\d+) (-?\d+) "([^"]*)"/.exec(line); if (!m) continue; const [a, b, c, d] = m.slice(1, 5).map(Number);
    if (a !== c || b !== d) objs.push({id: newId(), k: 'wire', pts: [[a, b], [c, d]], anim: []}); if (m[5]) objs.push({id: newId(), k: 'sym', t: 'pot', ref: '', val: m[5], x: a, y: b, r: 0, anim: []});
  }
  const names = new Map(objs.filter(o => o.t === 'pot').map(o => [o.val.toLowerCase(), o.val])); let open = null;
  for (const line of part('Diagrams')) {
    const m = /^<Rect (-?\d+) (-?\d+) (\d+) (\d+)/.exec(line), v = /^<"([^"]*)"/.exec(line);
    if (m) { open = {id: newId(), k: 'scope', x: +m[1], y: +m[2] - +m[4], w: Math.max(200, +m[3]), h: Math.max(120, +m[4]), sig: '', t: T || (fmax ? SI(3 / fmax) + 's' : '20ms'), anim: []}; objs.push(open); }
    else if (/^<[A-Z]\w+ /.test(line)) { open = null; skipped.push(`Diagramm ${/^<(\w+)/.exec(line)[1]}`); }
    else if (v && open) {
      const n = v[1].replace(/^.*\//, '').replace(/^.*?:/, ''), q = /(?:tran\.)?(?:v\(([^)]+)\)|i\(([^)]+)\)|([\w]+)\.(Vt|It|V|I)$)/i.exec(n); let s = null;
      if (q) { const id = (q[1] || q[2] || q[3]).toLowerCase(); s = q[2] || /^i/i.test(q[4] || '') ? probes.has(id) ? probes.get(id) + '.I' : null : names.get(id); }
      if (s) open.sig = [open.sig, s].filter(Boolean).join(', '); else skipped.push(`Kurve ${v[1]}`);
    }
  }
  for (const line of part('Paintings')) { const m = /^<Text (-?\d+) (-?\d+) (\d+) \S+ \S+ "([^"]*)"/.exec(line); if (m) text_(+m[1], +m[2] + 16, m[4].replace(/\\n/g, '\n').replace(/\\[_^]?\{([^}]*)\}/g, '$1'), Math.max(12, +m[3] * 1.3)); }
  for (const o of objs) if (o.k === 'scope' && !o.sig) { const p = [...names.values()].filter(n => n !== '0V')[0]; if (p) o.sig = p; }
  if (ideal.length) notes.push(`${ideal.join(', ')}: gerechnet wird mit einem einfachen Standardmodell`);
  const box = [Infinity, Infinity, -Infinity, -Infinity], grow = (a, b, c = a, d = b) => { box[0] = Math.min(box[0], a); box[1] = Math.min(box[1], b); box[2] = Math.max(box[2], c); box[3] = Math.max(box[3], d); };
  for (const o of objs) if (o.k === 'wire') o.pts.forEach(p => grow(...p)); else if (o.w) grow(o.x, o.y, o.x + o.w, o.y + o.h); else grow(o.x - 40, o.y - 40, o.x + 70, o.y + 40);
  if (!objs.length) throw new Error('Der Schaltplan ist leer.');
  return {title, pages: [fitPage({id: newId(), name: title, objs}, box)], notes: [...notes, ...count(skipped)]};
}

// ---- connection list (CSV), e.g. exported from EPLAN ----------------------------------------------------
function parseCsv(text) {
  text = text.replace(/^\ufeff/, ''); const head = text.slice(0, text.search(/\r?\n|$/)), sep = [';', '\t', ','].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = [[]]; let cell = '', quoted = false;
  for (let i = 0; i <= text.length; i++) { const c = text[i];
    if (quoted) { if (c === undefined) quoted = false; else if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; if (c !== undefined) continue; }
    if (c === '"' && !cell) quoted = true; else if (c === sep || c === '\n' || c === undefined) { rows[rows.length - 1].push(cell.trim().replace(/^'(?=[=+\-@])/, '')); cell = ''; if (c === '\n') rows.push([]); } else if (c !== '\r') cell += c; }
  return rows.filter(r => r.some(Boolean));
}
const COLUMNS = {from: /^(quelle|von|source|from|start|ziel ?1|anschluss ?1)/i, to: /^(ziel|nach|target|destination|to$|ende|anschluss ?2)/i, cable: /^(kabel(?!typ)|cable(?! type))/i, core: /^(ader|core|farbe|colou?r|farbe\/nummer)/i, q: /^(querschnitt|cross|ø)/i, net: /^(potenzial|potential|netz|signal|net)/i, type: /^(kabeltyp|typ|cable type)/i, len: /^(länge|length)/i};
function importConnections(text, title) {
  const rows = parseCsv(text), at = rows.slice(0, 15).findIndex(r => r.some(c => COLUMNS.from.test(c)) && r.some(c => COLUMNS.to.test(c)));
  if (at < 0) throw new Error('Die Tabelle braucht Spalten „Quelle“ und „Ziel“.');
  const col = {}, taken = new Set(); for (const [k, re] of Object.entries(COLUMNS)) { const i = rows[at].findIndex((c, j) => !taken.has(j) && re.test(c)); if (i >= 0) { col[k] = i; taken.add(i); } }
  const get = (r, k) => k in col ? r[col[k]] || '' : '', split = s => { const m = /^(.*):([^:]+)$/.exec(s.replace(/\s/g, '')); if (!m) return null; const p = m[1].lastIndexOf('-'); return {full: m[1], ref: p >= 0 ? m[1].slice(p + 1) : m[1], pin: m[2]}; };
  const list = [], notes = [], bad = [], cables = {};
  for (const r of rows.slice(at + 1)) { const a = split(get(r, 'from')), b = split(get(r, 'to')); if (a && b) list.push({a, b, cable: get(r, 'cable'), core: get(r, 'core'), q: get(r, 'q'), net: get(r, 'net'), type: get(r, 'type'), len: get(r, 'len')}); else bad.push('Zeile ohne „Gerät:Anschluss“'); }
  if (!list.length) throw new Error('Keine Verbindung der Form „K1:13“ gefunden.');
  // The short designation is enough unless two locations use the same one.
  const full = new Map(); for (const c of list) for (const e of [c.a, c.b]) (full.get(e.ref) || full.set(e.ref, new Set()).get(e.ref)).add(e.full); for (const c of list) for (const e of [c.a, c.b]) if (full.get(e.ref).size > 1) e.ref = e.full.replace(/^-/, '');
  const isTerm = e => /^\W*X/i.test(e.ref.replace(/^.*-/, '')), up = new Map(), find = k => { if (!up.has(k)) up.set(k, k); while (up.get(k) !== k) k = up.get(k); return k; }, named = new Map(), dev = new Map(), term = new Map();
  for (const c of list) {
    const keys = [c.a, c.b].map((e, i) => {
      if (!isTerm(e)) { (dev.get(e.ref) || dev.set(e.ref, new Set()).get(e.ref)).add(e.pin); return `${e.ref}:${e.pin}`; }
      const k = `${e.ref}:${e.pin}`, t = term.get(k) || term.set(k, {e, used: 0}).get(k), other = i ? c.a : c.b; let side = c.cable ? 0 : isTerm(other) || t.used !== 1 ? 1 : t.first === 1 && !list.some(q => q.cable) ? 0 : 1;
      if (!t.used++) t.first = side; if (c.cable) Object.assign(t, {cab: c.cable, core: c.core}); return `${k}|${side}`; });
    if (c.cable) cables[c.cable] = {type: c.type || cables[c.cable]?.type || '', q: c.q || cables[c.cable]?.q || '', len: c.len || cables[c.cable]?.len || ''};
    up.set(find(keys[1]), find(keys[0])); if (c.net) named.set(find(keys[0]), c.net);
  }
  for (const [k, n] of [...named]) named.set(find(k), n);
  let auto = 0; const netName = k => { const r = find(k); if (!named.has(r)) named.set(r, 'N' + ++auto); return named.get(r); };
  const objs = [], base = () => ({id: newId(), k: 'sym', r: 0, anim: []}); let x = 0, y = 0, tall = 0;
  const put = (o, keys, w, h) => { if (x + w > 1500) { x = 0; y += tall + 40; tall = 0; } o.x = x + Math.round(w / 20) * 10; o.y = y + Math.ceil(h / 20) * 10; x += w; tall = Math.max(tall, h); objs.push(o);
    pinsOf(o).forEach((p, i) => { if (!keys[i]) return; const e = o.t === 'block' ? [p.x + p.dx * 20, p.y] : [p.x, p.y]; if (o.t === 'block') objs.push({id: newId(), k: 'wire', anim: [], pts: [[p.x, p.y], e]}); objs.push({...base(), t: 'pot', ref: '', val: netName(keys[i]), x: e[0], y: e[1], r: p.dy > 0 ? 180 : 0}); }); };
  for (const [ref, pins] of [...dev].sort((a, b) => natural(a[0], b[0]))) {
    const left = new Set(pins), letter = (/([A-Z]+)[^A-Z]*$/i.exec(ref.replace(/^.*-/, '')) || [, ''])[1].toUpperCase()[0], take = (t, a, b, val) => { if (!(left.has(a) || left.has(b)) || (![...left].includes(a) && ![...left].includes(b))) return; left.delete(a); left.delete(b); put({...base(), t, ref, val}, [a, b].map(p => pins.has(p) ? `${ref}:${p}` : null), 120, 130); };
    if (letter === 'K' || letter === 'Q') { if (left.has('A1') || left.has('A2')) { take('coil', 'A1', 'A2', '24V'); for (const p of [...left]) { const n = /^(\d*)([34])$/.exec(p); if (n) take('contact', n[1] + '3', n[1] + '4', `${n[1]}3/${n[1]}4`); } } }
    else if (letter === 'S') { if (pins.size <= 2) { take('no', '13', '14', ''); take('nc', '11', '12', ''); take('nc', '21', '22', ''); } }
    else if (letter === 'H' || letter === 'P') take('lamp', 'X1', 'X2', '24V'); else if (letter === 'F' && pins.size <= 2) take('fuse', '1', '2', ''); else if (letter === 'M' && pins.size <= 2) take('motor', '+', '-', '24V'); else if ((letter === 'G' || letter === 'T') && pins.size <= 2) take('source', '+', '-', '24V');
    if (left.size) { const names = [...left].sort(natural); put({...base(), t: 'block', ref, val: '', pins: blockPins(names)}, names.map(p => `${ref}:${p}`), 220, Math.ceil(names.length / 2) * 30 + 60); }
  }
  x = 0; y += tall + 50; tall = 0;
  for (const [k, t] of [...term].sort((a, b) => natural(a[0], b[0]))) { const o = {...base(), t: 'terminal', ref: t.e.ref, val: t.e.pin, ...(t.cab ? {cab: t.cab, core: t.core} : {})}; put(o, [0, 1].map(s => up.has(`${k}|${s}`) ? `${k}|${s}` : null), 80, 130); }
  const bx = objs.flatMap(o => o.k === 'wire' ? o.pts : [[o.x, o.y]]), box = [Math.min(...bx.map(p => p[0])) - 60, Math.min(...bx.map(p => p[1])) - 80, Math.max(...bx.map(p => p[0])) + 60, Math.max(...bx.map(p => p[1])) + 60];
  return {title, cables, pages: [fitPage({id: newId(), name: title, objs}, box)], notes: [`${list.length} Verbindungen, ${dev.size} Geräte, ${term.size} Klemmen übernommen. Gleiche Namen an den Anschlüssen sind miteinander verbunden.`, ...count(bad)]};
}

// ---- PowerPoint (.pptx) -----------------------------------------------------------------------------------
async function unzip(buf) {
  const v = new DataView(buf), dec = new TextDecoder(), files = new Map(); let e = buf.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Die Datei ist beschädigt oder kein PowerPoint-Dokument.');
  let p = v.getUint32(e + 16, true); for (let n = v.getUint16(e + 10, true); n--;) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), full = v.getUint32(p + 24, true), nl = v.getUint16(p + 28, true), name = dec.decode(new Uint8Array(buf, p + 46, nl)), at = v.getUint32(p + 42, true);
    files.set(name, async () => { if (full > 1e8) throw new Error('Eine Datei darin ist zu groß.'); const s = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = new Uint8Array(buf, s, size); return method === 0 ? raw : new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); });
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true); }
  return files;
}
async function importPptx(buf, title, measure) {
  const zip = await unzip(buf), xml = async n => zip.has(n) ? new DOMParser().parseFromString(new TextDecoder().decode(await zip.get(n)()), 'application/xml') : null;
  const kids = (e, n) => e ? [...e.children].filter(c => c.localName === n) : [], kid = (e, ...path) => path.reduce((x, n) => x && kids(x, n)[0], e), all = (e, n) => e ? [...e.getElementsByTagNameNS('*', n)] : [], num = (e, a, d = 0) => e && e.hasAttribute(a) ? +e.getAttribute(a) : d;
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', dir = n => n.replace(/[^/]*$/, ''), norm = p => { const o = []; for (const s of p.split('/')) if (s === '..') o.pop(); else if (s && s !== '.') o.push(s); return o.join('/'); };
  const rels = async n => { const d = await xml(dir(n) + '_rels/' + n.slice(dir(n).length) + '.rels'), m = new Map(); for (const r of all(d, 'Relationship')) m.set(r.getAttribute('Id'), {type: r.getAttribute('Type').replace(/.*\//, ''), to: r.getAttribute('Target').startsWith('/') ? r.getAttribute('Target').slice(1) : norm(dir(n) + r.getAttribute('Target'))}); return m; };
  const pres = await xml('ppt/presentation.xml'); if (!pres) throw new Error('Das ist keine PowerPoint-Datei (.pptx).');
  const size = all(pres, 'sldSz')[0], cx = num(size, 'cx', 12192000), cy = num(size, 'cy', 6858000), K = Math.min(1200 / cx, 675 / cy), OX = (1200 - cx * K) / 2, OY = (675 - cy * K) / 2, pr = await rels('ppt/presentation.xml');
  const skipped = [], images = {}, pages = [], cache = new Map(), once = async n => { if (!cache.has(n)) cache.set(n, {doc: await xml(n), rels: await rels(n)}); return cache.get(n); }, byType = (r, t) => [...r.values()].find(x => x.type === t)?.to;
  for (const s of all(pres, 'sldId')) {
    const name = pr.get(s.getAttributeNS(REL, 'id'))?.to, slide = name && await once(name); if (!slide?.doc) continue;
    const ln = byType(slide.rels, 'slideLayout'), layout = ln ? await once(ln) : {doc: null, rels: new Map()}, mn = byType(layout.rels, 'slideMaster'), master = mn ? await once(mn) : {doc: null, rels: new Map()}, tn = byType(master.rels, 'theme'), theme = tn ? (await once(tn)).doc : null;
    const map = all(master.doc, 'clrMap')[0], scheme = kid(all(theme, 'themeElements')[0], 'clrScheme');
    const hex = c => { const f = c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')); return '#' + f.join(''); };
    const color = f => { const c = f && f.children[0]; if (!c) return null; let v = c.localName === 'srgbClr' ? c.getAttribute('val') : c.localName === 'sysClr' ? c.getAttribute('lastClr') : c.localName === 'prstClr' ? {black: '000000', white: 'ffffff', red: 'ff0000', blue: '0000ff', green: '008000', yellow: 'ffff00'}[c.getAttribute('val')] : null;
      if (c.localName === 'schemeClr') { const n = c.getAttribute('val'), e = kid(scheme, map?.getAttribute(n) || n); v = e && color(e)?.slice(1); } if (!/^[0-9a-f]{6}$/i.test(v || '')) return null;
      let rgb = [0, 2, 4].map(i => parseInt(v.slice(i, i + 2), 16)); for (const m of c.children) { const a = num(m, 'val') / 1e5; if (m.localName === 'lumMod' || m.localName === 'shade') rgb = rgb.map(q => q * a); if (m.localName === 'lumOff') rgb = rgb.map(q => q + 255 * a); if (m.localName === 'tint') rgb = rgb.map(q => 255 - (255 - q) * a); } return hex(rgb); };
    const paint = e => { if (!e) return undefined; if (kid(e, 'noFill')) return 'none'; const f = kid(e, 'solidFill'); if (f) return color(f) || undefined; const g = kid(e, 'gradFill', 'gsLst', 'gs'); if (g) return color(g) || undefined; return undefined; };
    const page = {id: newId(), name: `Seite ${pages.length + 1}`, objs: []}, root = all(slide.doc, 'spTree')[0], byShape = new Map(); let first = '';
    const phOf = e => all(kids(e, 'nvSpPr')[0] || kids(e, 'nvPicPr')[0], 'ph')[0], partner = (d, ph) => { if (!d || !ph) return null; const t = ph.getAttribute('type') || 'body', i = ph.getAttribute('idx'), c = all(d, 'sp').filter(phOf); return c.find(q => i && phOf(q).getAttribute('idx') === i && (phOf(q).getAttribute('type') || 'body') === t) || c.find(q => i && phOf(q).getAttribute('idx') === i) || c.find(q => { const u = phOf(q).getAttribute('type') || 'body'; return u === t || (t === 'ctrTitle' && u === 'title') || (t === 'subTitle' && u === 'body') || (t === 'obj' && u === 'body'); }); };
    const frame = (e, m) => { const o = kid(e, 'off'), x = kid(e, 'ext'); return o && x ? {x: m.x + num(o, 'x') * m.sx, y: m.y + num(o, 'y') * m.sy, w: num(x, 'cx') * m.sx, h: num(x, 'cy') * m.sy} : null; };
    const add = (o, id) => { page.objs.push({id: newId(), anim: [], ...o}); (byShape.get(id) || byShape.set(id, []).get(id)).push(page.objs[page.objs.length - 1]); };
    const addText = (body, b, id, chain, kind, fallback) => {
      const styles = [body, ...chain.map(c => c && kid(c, 'txBody'))], bp = styles.map(s => kid(s, 'bodyPr')).filter(Boolean), attr = (n, d) => { const e = bp.find(x => x.hasAttribute(n)); return e ? e.getAttribute(n) : d; }, scale = num(kid(bp[0], 'normAutofit'), 'fontScale', 1e5) / 1e5;
      const mast = kid(all(master.doc, 'txStyles')[0], kind === 'title' ? 'titleStyle' : kind ? 'bodyStyle' : 'otherStyle'), lines = []; let style = null;
      for (const p of kids(body, 'p')) {
        const pp = kid(p, 'pPr'), lvl = num(pp, 'lvl'), levels = [pp, ...styles.map(s => kid(s, 'lstStyle', `lvl${lvl + 1}pPr`)), kid(mast, `lvl${lvl + 1}pPr`)].filter(Boolean), run = kids(p, 'r')[0], defs = [run && kid(run, 'rPr'), ...levels.map(l => kid(l, 'defRPr'))].filter(Boolean);
        const st = {size: +(defs.find(d => d.hasAttribute('sz'))?.getAttribute('sz') || 1800) / 100 * 12700 * K * scale, color: defs.filter(d => !fallback || !mast || !mast.contains(d)).map(d => paint(d)).find(c => c && c !== 'none') || fallback, al: levels.find(l => l.hasAttribute('algn'))?.getAttribute('algn') || 'l'};
        const s = [...p.children].map(c => c.localName === 'br' ? '\n' : c.localName === 'r' || c.localName === 'fld' ? kid(c, 't')?.textContent || '' : '').join(''); if (s.trim() && !style) style = st;
        const mark = levels.map(l => kid(l, 'buNone') ? 'none' : kid(l, 'buChar') ? '•' : kid(l, 'buAutoNum') ? '•' : null).find(Boolean); lines.push('\u00a0'.repeat(lvl * 4) + (mark === '•' && s.trim() ? '• ' : '') + s); }
      const s = lines.join('\n').replace(/\n+$/, ''); if (!style || !s.trim()) return; if (!first || kind === 'title') first = s.split('\n')[0];
      const pad = [num(bp.find(x => x.hasAttribute('lIns')), 'lIns', 91440), num(bp.find(x => x.hasAttribute('tIns')), 'tIns', 45720)].map(q => q * K), z = Math.max(8, style.size), room = Math.max(z, b.w - 2 * pad[0]), out = [];
      for (const l of s.split('\n')) { let cur = ''; for (const w of attr('wrap') === 'none' ? [l] : l.split(/(?<= )/)) { if (cur.trim() && measure(cur + w.trimEnd(), z) > room) { out.push(cur.trimEnd()); cur = /^[\s\u00a0]*• /.test(l) ? '\u00a0\u00a0' + w : w; } else cur += w; } out.push(cur); }
      const tall = out.length * z * 1.2, an = attr('anchor', 't'), top = an === 'ctr' ? b.y + (b.h - tall) / 2 : an === 'b' ? b.y + b.h - tall - pad[1] : b.y + pad[1], al = {ctr: 'middle', r: 'end'}[style.al] || 'start';
      add({k: 'text', x: Math.round(al === 'middle' ? b.x + b.w / 2 : al === 'end' ? b.x + b.w - pad[0] : b.x + pad[0]), y: Math.round(top + z * .95), size: Math.round(z), s: out.join('\n'), color: style.color || '#111111', al}, id); };
    const walk = async (e, m, res, only) => { for (const c of e ? [...e.children] : []) {
      const n = c.localName, id = all(c, 'cNvPr')[0]?.getAttribute('id'), ph = phOf(c); if (only && ph) continue;
      if (n === 'grpSp') { const g = kid(c, 'grpSpPr', 'xfrm'), b = g && frame(g, m), co = kid(g, 'chOff'), ce = kid(g, 'chExt'); if (!b) { await walk(c, m, res, only); continue; } const sx = b.w / (num(ce, 'cx') || 1), sy = b.h / (num(ce, 'cy') || 1); await walk(c, {x: b.x - num(co, 'x') * sx, y: b.y - num(co, 'y') * sy, sx, sy}, res, only); }
      else if (n === 'sp' || n === 'cxnSp') {
        const chain = ph ? [partner(layout.doc, ph), partner(master.doc, ph)] : [], sp = kid(c, 'spPr'), xf = [c, ...chain].map(q => q && kid(q, 'spPr', 'xfrm')).find(q => q && kid(q, 'off')), b = xf && frame(xf, m); if (!b) continue; const type = ph?.getAttribute('type'); if (['dt', 'ftr', 'sldNum'].includes(type)) continue;
        const st = kid(c, 'style'), geo = kid(sp, 'prstGeom')?.getAttribute('prst'), ref = r => { const q = kid(st, r); return q && num(q, 'idx') ? color(q) : undefined; }, fill = paint(sp) ?? (st ? ref('fillRef') : undefined) ?? 'none', lnE = kid(sp, 'ln'), line = paint(lnE) ?? (st ? ref('lnRef') : undefined) ?? 'none', R = q => Math.round(q);
        if (n === 'cxnSp' || geo === 'line' || /Arrow/.test(geo || '') && /^(right|left|up|down)Arrow$/.test(geo)) { const fh = xf.getAttribute('flipH') === '1', fv = xf.getAttribute('flipV') === '1', k = line === 'none' ? fill === 'none' ? '#111111' : fill : line; let q = [b.x, b.y, b.w, b.h];
          if (geo === 'rightArrow') q = [b.x, b.y + b.h / 2, b.w, 0]; if (geo === 'leftArrow') q = [b.x + b.w, b.y + b.h / 2, -b.w, 0]; if (geo === 'downArrow') q = [b.x + b.w / 2, b.y, 0, b.h]; if (geo === 'upArrow') q = [b.x + b.w / 2, b.y + b.h, 0, -b.h]; if (fh) { q[0] += q[2]; q[2] *= -1; } if (fv) { q[1] += q[3]; q[3] *= -1; }
          add({k: 'arrow', x: R(q[0]), y: R(q[1]), w: R(q[2]), h: R(q[3]), fill: 'none', color: k, ...(/Arrow$/.test(geo || '') || all(lnE, 'tailEnd').some(t => t.getAttribute('type') !== 'none') ? {} : {plain: true})}, id); }
        else if (fill !== 'none' || line !== 'none') { add({k: geo === 'ellipse' ? 'ellipse' : 'rect', x: R(b.x), y: R(b.y), w: R(b.w), h: R(b.h), fill, color: line}, id); if (geo && !['rect', 'ellipse', 'roundRect'].includes(geo)) skipped.push(`Form ${geo} als Rechteck`); if (!geo && kid(sp, 'custGeom')) skipped.push('Freiform als Rechteck'); }
        const body = kid(c, 'txBody'); if (body && !only) addText(body, b, id, chain, type === 'title' || type === 'ctrTitle' ? 'title' : ph ? 'body' : '', color(kid(st, 'fontRef'))); else if (body) addText(body, b, id, chain, '', '#111111');
      } else if (n === 'pic') {
        const b = frame(kid(c, 'spPr', 'xfrm') || kid(partner(layout.doc, ph) || c, 'spPr', 'xfrm'), m), to = res.get(all(c, 'blip')[0]?.getAttributeNS(REL, 'embed'))?.to, type = {png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp'}[(to || '').split('.').pop().toLowerCase()];
        if (!b || !type || !zip.has(to)) { skipped.push(`Bild (${(to || 'extern').split('.').pop()})`); continue; } if (!images[to]) images[to] = {id: newId(), blob: new Blob([await zip.get(to)()], {type: 'image/' + type})}; add({k: 'img', x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), src: images[to].id}, id);
      } else if (n === 'graphicFrame') {
        const t = all(c, 'tbl')[0], b = frame(kid(c, 'xfrm'), m); if (!t || !b) { skipped.push(all(c, 'chart').length ? 'Diagramm' : 'SmartArt oder eingebettetes Objekt'); continue; }
        const ws = kids(kid(t, 'tblGrid'), 'gridCol').map(q => num(q, 'w') * m.sx); let y = b.y; kids(t, 'tr').forEach((tr, i) => { const h = num(tr, 'h') * m.sy; let x = b.x; kids(tr, 'tc').forEach((tc, j) => { const f = paint(kid(tc, 'tcPr')), q = {x, y, w: ws[j] || 60, h}; if (tc.getAttribute('hMerge') !== '1' && tc.getAttribute('vMerge') !== '1') { add({k: 'rect', x: Math.round(q.x), y: Math.round(q.y), w: Math.round(q.w), h: Math.round(q.h), fill: f || (i ? '#ffffff' : '#111111'), color: '#9a9a9a'}, id); addText(kid(tc, 'txBody'), q, id, [], '', !f && !i ? '#ffffff' : '#111111'); } x += q.w; }); y += h; });
      } } };
    const M = {x: OX, y: OY, sx: K, sy: K}, bg = [slide, layout, master].map(d => all(d.doc, 'bg')[0]).find(Boolean), bgc = bg && (paint(kid(bg, 'bgPr')) || color(kid(bg, 'bgRef')));
    if (bgc && bgc !== 'none' && bgc.toLowerCase() !== '#ffffff') page.objs.push({id: newId(), k: 'rect', x: 0, y: 0, w: 1200, h: 675, fill: bgc, color: 'none', anim: []});
    { await walk(all(master.doc, 'spTree')[0], M, master.rels, true); await walk(all(layout.doc, 'spTree')[0], M, layout.rels, true); }
    await walk(root, M, slide.rels, false);
    // Click effects: every child of the main sequence is one click.
    const main = all(slide.doc, 'cTn').find(q => q.getAttribute('nodeType') === 'mainSeq'); kids(kid(main, 'childTnLst'), 'par').forEach((click, i) => { for (const q of all(click, 'cTn')) { const k = q.getAttribute('presetClass'); if (!k) continue; const fx = {entr: q.getAttribute('presetID') === '2' ? 'fly' : 'fade', exit: 'out', emph: 'pulse'}[k]; if (!fx) { skipped.push('Animationspfad'); continue; } for (const t of new Set(all(q, 'spTgt').map(z => z.getAttribute('spid')))) for (const o of byShape.get(t) || []) o.anim.push({fx, step: i + 1}); } });
    if (first) page.name = first.replace(/^[\s\u00a0•]+/, '').slice(0, 60); pages.push(page);
  }
  if (!pages.length) throw new Error('Keine Folien gefunden.');
  return {title, pages, images: Object.values(images), notes: count(skipped)};
}

/* Append imported pages. Designations and potentials that already exist get a new name, 0V stays common. */
function merge(doc, imp) {
  const have = new Set(symbols(doc).filter(o => o.t !== 'pot').map(o => o.ref)), pots = new Set(symbols(doc).filter(o => o.t === 'pot').map(o => o.val)), refs = new Map(), nets = new Map(), cabs = new Map(), renamed = [];
  const parts = imp.pages.flatMap(p => p.objs.filter(o => o.k === 'sym')), all = new Set([...have, ...parts.map(o => o.ref)]);
  for (const o of parts) { if (o.t === 'pot') { if (pots.has(o.val) && !/^(0V|GND|gnd)$/.test(o.val)) nets.set(o.val, o.val + '_2'); } else if (have.has(o.ref) && !refs.has(o.ref)) { const m = /^(.*?)(\d*)$/.exec(o.ref); let n = 1; while (all.has(m[1] + n)) n++; refs.set(o.ref, m[1] + n); all.add(m[1] + n); renamed.push(`${o.ref} heißt jetzt ${m[1] + n}`); } }
  doc.cables ||= {}; for (const [k, c] of Object.entries(imp.cables || {})) { let n = k; while (doc.cables[n]) n += '_2'; cabs.set(k, n); doc.cables[n] = c; }
  for (const p of imp.pages) for (const o of p.objs) { if (o.cab && cabs.has(o.cab)) o.cab = cabs.get(o.cab); if (o.k === 'sym' && o.t === 'pot') o.val = nets.get(o.val) || o.val; else if (refs.has(o.ref)) o.ref = refs.get(o.ref); if (o.k === 'scope') o.sig = o.sig.split(/,\s*/).map(s => nets.get(s) || (refs.has(s.replace(/\.I$/, '')) ? refs.get(s.replace(/\.I$/, '')) + (/\.I$/.test(s) ? '.I' : '') : s)).join(', '); }
  doc.pages.push(...imp.pages); return renamed;
}
if (typeof module !== 'undefined') module.exports = {...require('./sim.js'), importQucs, importConnections, parseCsv, merge, SI};
