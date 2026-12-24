// Sample documents. sym(): t, ref, value, x, y, rotation
const SAMPLES = (() => {
  let n = 0; const id = () => 'o' + ++n, A = (...a) => a.map(([fx, step]) => ({fx, step}));
  const sym = (t, ref, val, x, y, r = 0, anim = []) => ({id: id(), k: 'sym', t, ref, val, x, y, r, anim});
  const term = (val, x, y, r, cab, core, br) => ({...sym('terminal', 'X1', val, x, y, r), cab, core, ...(br ? {br: true} : {})});
  const scope = (x, y, w, h, sig, t, anim = []) => ({id: id(), k: 'scope', x, y, w, h, sig, t, anim});
  const wire = (...pts) => ({id: id(), k: 'wire', pts, anim: []});
  const lay = (ref, x, y, anim = []) => ({id: id(), k: 'lay', ref, x, y, r: 0, anim});
  const text = (x, y, size, s, color = '#111111', anim = []) => ({id: id(), k: 'text', x, y, size, s, color, anim});
  const box = (k, x, y, w, h, fill, color, anim = []) => ({id: id(), k, x, y, w, h, fill, color, anim});
  const page = (name, ...objs) => ({id: id(), name, objs});
  const latch = () => ({v: 1, title: 'Motorschaltung mit Selbsthaltung', cables: {W1: {type: 'LiYY', q: '0,75', len: '3'}, W2: {type: 'ÖLFLEX', q: '1,5', len: '8'}, W3: {type: 'LiYY', q: '0,75', len: '3'}}, pages: [
    page('Titel',
      box('rect', 0, 0, 1200, 675, '#111111', 'none'), box('ellipse', 760, 130, 420, 420, '#e4002b', 'none', A(['fly', 1])),
      text(80, 250, 62, 'Selbsthaltung,\neinfach erklärt', '#ffffff'),
      text(80, 420, 26, 'Schaltplan, Schaltschrank und Klemmplan\naus denselben Daten', '#cfcfcf', A(['fade', 1])),
      lay('M1', 970, 340, A(['fade', 1]))),
    page('Schaltplan und Schrank',
      text(40, 44, 28, 'Schaltplan'), text(660, 44, 28, 'Schaltschrank und Tür'),
      sym('pot', '', 'L+', 50, 90), wire([50, 90], [520, 90]), sym('pot', '', '0V', 50, 560, 0), wire([50, 560], [520, 560]),
      sym('source', 'G1', '24V', 80, 320), sym('fuse', 'F1', '4A', 80, 170),
      wire([80, 90], [80, 140]), wire([80, 200], [80, 290]), wire([80, 350], [80, 560]),
      term('1', 220, 120, 180, 'W1', 'WH'), sym('nc', 'S1', 'Aus', 220, 180, 0, A(['press', 4], ['release', 5])), wire([220, 210], [260, 210]), term('2', 290, 210, 270, 'W1', 'BN'),
      sym('no', 'S2', 'Ein', 220, 240, 0, A(['press', 1], ['release', 2])), term('3', 220, 300, 0, 'W1', 'GN'), wire([220, 330], [220, 430]),
      sym('contact', 'K1', '13/14', 350, 260), wire([320, 210], [350, 210], [350, 230]), wire([350, 290], [350, 360], [220, 360]),
      sym('coil', 'K1', '24V', 220, 460), wire([220, 490], [220, 560]),
      sym('contact', 'K1', '23/24', 420, 260), wire([420, 90], [420, 230]), wire([420, 290], [420, 390]), sym('lamp', 'H1', '24V', 420, 420), term('6', 420, 480, 0, 'W3', 'WH'),
      sym('contact', 'K1', '33/34', 520, 180), wire([520, 90], [520, 150]), wire([520, 210], [520, 270]), term('4', 520, 300, 180, 'W2', 'BN'),
      wire([520, 330], [520, 390]), sym('motor', 'M1', '24V', 520, 420), term('5', 520, 480, 0, 'W2', 'BU', true), wire([520, 510], [520, 560]),
      box('rect', 650, 70, 320, 510, '#f3f3f3', '#9a9a9a', A(['zoom', 3])), box('rect', 990, 70, 180, 510, '#e3e3e3', '#9a9a9a'),
      lay('G1', 720, 170), lay('F1', 800, 170), lay('K1', 895, 170), lay('X1', 810, 430),
      lay('H1', 1080, 150), lay('S1', 1080, 260), lay('S2', 1080, 370), lay('M1', 1080, 500),
      text(40, 606, 20, 'Taster S2 gedrückt: K1 zieht an, der Motor läuft.', '#e4002b', A(['fade', 1])),
      text(40, 632, 20, 'S2 losgelassen: Der Kontakt K1:13/14 hält die Spule.', '#e4002b', A(['fade', 2])),
      text(40, 658, 20, 'S1 öffnet den Kreis: K1 fällt ab.', '#e4002b', A(['fade', 4]))),
    page('Klemmplan',
      text(60, 90, 44, 'Klemmplan X1'), {id: id(), k: 'table', x: 60, y: 140, w: 1080, h: 320, anim: A(['fade', 1])}, text(60, 480, 22, 'W1 geht zur Tür, W2 zum Motor. X1:5 und X1:6 sind gebrückt.', '#e4002b', A(['fade', 1])),
      text(60, 600, 22, 'Die Tabelle folgt dem Schaltplan: Leitung umlegen, und sie stimmt sofort wieder.', '#555555', A(['fade', 2])))]});
  const divider = () => ({v: 1, title: 'Spannungsteiler', pages: [page('Spannungsteiler',
      text(60, 90, 44, 'Spannungsteiler'), text(700, 250, 32, 'Ua = Ue · R2 / (R1 + R2)'), text(700, 320, 24, 'Strom einschalten und Werte ändern:\nDoppelt auf R1 oder R2 tippen.', '#555555', A(['fade', 1])),
      sym('source', 'G1', '10V', 200, 360), sym('res', 'R1', '1k', 440, 270), sym('res', 'R2', '1k5', 440, 450),
      wire([200, 330], [200, 180], [440, 180], [440, 240]), wire([440, 300], [440, 420]), wire([440, 480], [440, 560], [200, 560], [200, 390]),
      wire([440, 360], [560, 360]), {...sym('pot', '', 'Ua', 560, 360)}, {...sym('pot', '', '0V', 320, 560, 180)})]});
  // Slow motion is the point here: the lamps glow with the wave that the diagram draws.
  const rectifier = () => ({v: 1, title: 'Gleichrichter in Zeitlupe', pages: [page('Gleichrichter',
      text(60, 80, 44, 'Gleichrichter in Zeitlupe'),
      sym('ac', 'G1', '12V 50Hz', 120, 330), wire([120, 300], [120, 200], [210, 200]), sym('diode', 'D1', '', 240, 200, 270), wire([270, 200], [500, 200], [500, 300]),
      wire([380, 200], [380, 300]), sym('cap', 'C1', '220u', 380, 330), sym('lamp', 'H2', '12V', 500, 330),
      wire([120, 360], [120, 460], [500, 460], [500, 360]), wire([380, 360], [380, 460]), sym('pot', '', 'Ue', 120, 200), sym('pot', '', 'Ua', 500, 200), sym('pot', '', '0V', 240, 460, 180),
      scope(640, 130, 520, 400, 'Ue, Ua', '60ms', A(['fade', 1], ['slowmo', 1])),
      text(60, 580, 24, 'Die Diode lässt nur eine Richtung durch, der Kondensator überbrückt die Pausen.', '#555555', A(['fade', 2])))]});
  const blinker = () => ({v: 1, title: 'Transistor als Schalter', pages: [page('Transistor',
      text(60, 80, 44, 'Kleiner Strom schaltet großen'),
      sym('source', 'G1', '24V', 480, 330), sym('lamp', 'H1', '24V', 330, 240), sym('npn', 'T1', '200', 330, 380), sym('res', 'R1', '2k2', 200, 380, 270), sym('pulse', 'G2', '5V 2Hz', 100, 430),
      wire([330, 270], [330, 350]), wire([330, 210], [330, 160], [480, 160], [480, 300]), wire([480, 360], [480, 500], [100, 500], [100, 460]), wire([330, 410], [330, 500]), wire([100, 400], [100, 380], [170, 380]), wire([230, 380], [300, 380]),
      sym('pot', '', 'Ua', 330, 310), sym('pot', '', '0V', 210, 500, 180),
      scope(600, 130, 560, 220, 'R1.I', '2s', A(['fade', 1], ['slowmo', 1])), scope(600, 370, 560, 220, 'H1.I', '2s', A(['fade', 1])))]});
  const empty = () => ({v: 1, title: 'Unbenannt', pages: [page('Seite 1')]});
  return {latch: {name: 'Selbsthaltung: Schaltplan, Schrank und Klemmplan als Vorführung', make: latch},
    divider: {name: 'Spannungsteiler: messen und erklären', make: divider}, rectifier: {name: 'Gleichrichter: Zeitverlauf in Zeitlupe', make: rectifier},
    blinker: {name: 'Transistor als Schalter: zwei Diagramme', make: blinker}, empty: {name: 'Leeres Dokument', make: empty}};
})();
if (typeof module !== 'undefined') module.exports = {SAMPLES};
