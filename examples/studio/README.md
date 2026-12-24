# Studio

Folien, Stromlaufplan, Schaltschrank-Layout und Klemmplan in **einer** Anwendung, auf demselben Blatt und aus
denselben Daten. Ein Beispiel dafür, wie man mit COPLANAR eine echte Oberfläche baut.

```sh
make studio          # erzeugt examples/studio/studio.html, eine Datei, läuft ohne Server
make test-studio     # braucht Node und Playwright; ngspice wird genutzt, wenn vorhanden
```

## Was es kann

- **Schaltplan:** Bauteil wählen, auf die Seite tippen. Auf einer Leitung abgelegt, fügt es sich selbst ein.
  Leitungen von Anschluss zu Anschluss ziehen; beim Verschieben bleiben sie dran.
- **Schaltschrank:** „Im Schaltschrank zeigen“ setzt dieselben Bauteile als Geräte daneben. Zugeordnete Adern liegen in
  ihrer echten Farbe, fehlende Verdrahtung ist gestrichelt. Umbenennen wirkt überall.
- **Klemmen, Brücken, Kabel:** Taste `B` brückt ausgewählte Nachbarklemmen, sie sind dann auch elektrisch verbunden.
  Taste `K` legt ein Kabel je Gerät an (oder eines für die Auswahl) und vergibt die Adern nach DIN 47100. Doppelt belegte
  Adern werden gemeldet.
- **Strom:** Arbeitspunkt mit Relais samt Selbsthaltung. Taster lassen sich antippen, auch im Schrank.
- **Diagramme:** Zeitverlauf von Spannungen und Strömen, für Schaltungen mit Wechsel- und Pulsquelle, Kondensator,
  Drossel, Diode und Transistor. Bei eingeschaltetem Strom führt der Zeiger im Diagramm die ganze Schaltung durch die Zeit:
  darüberfahren oder ziehen für einen Zeitpunkt, antippen für Zeitlupe.
- **Vorführung:** Animationen pro Schritt, auch „Taster drücken“, „Kamera fährt heran“ und „Zeitlupe abspielen“.
- **Export:** Klemmplan und Kabelplan (CSV, auch als mitlaufende Tabelle auf der Folie), SPICE-Netzliste, SVG, JSON.

## Import

„Datei öffnen“ oder Datei ins Fenster ziehen. Eine Studio-Datei ersetzt das Dokument, alles andere kommt als neue Seiten
dazu und lässt sich rückgängig machen. Doppelte Kennzeichen werden umbenannt; was fehlt, steht im Hinweisfenster.

| Quelle | übernommen | nicht übernommen |
|---|---|---|
| PowerPoint `.pptx` | Texte, Formen, Linien, Gruppen, Bilder, Tabellen, Platzhalter und Farben der Vorlage, Klick-Animationen | Diagramme, SmartArt, Formeln, Ton, Film; besondere Formen werden Rechtecke |
| Qucs-S `.sch` | Lage, Leitungen, Netznamen, Werte, Texte, rechtwinklige Diagramme, Dauer aus `.TR` | Rechenmodelle unbekannter Bauteile (sie erscheinen als Kasten mit richtigen Anschlüssen), Bibliotheken, Gleichungen |
| Verbindungsliste `.csv`, etwa aus EPLAN | Spalten Quelle und Ziel (`=A1+S1-K1:13`), dazu Potenzial, Kabel, Ader, Querschnitt, Länge | die Zeichnung selbst: Geräte werden neu angeordnet und über Netznamen verbunden |
| Bilder | PNG, JPEG, GIF, WebP, auf 1600 Pixel verkleinert | SVG |

EPLAN-Projekte (`.elk`, `.zw1`, `.epdz`) sind nicht offengelegt; der Weg führt über die Verbindungsliste.

## Aufbau

| Datei | Aufgabe |
|---|---|
| `studio.yaml` | die gesamte Bedienung: was wann möglich ist, wie wichtig, welche Gesten passen |
| `devices.yaml` | vier Mindestgrößen; zur Laufzeit gewinnt der größte Plan, der sicher passt |
| `build.py` | rechnet die Pläne aus und packt alles in eine HTML-Datei |
| `src/model.js` | Netze, Brücken, Klemm- und Kabelplan (ohne Oberfläche, einzeln getestet) |
| `src/sim.js` | Arbeitspunkt, Zeitverlauf, SPICE-Netzliste; die Tests vergleichen beides mit ngspice |
| `src/import.js`, `src/qucs-pins.js` | PowerPoint, Qucs-S, Verbindungslisten; Anschlusslagen der Qucs-S-Bauteile |
| `src/draw.js` | Dokument → SVG für Editor, Miniaturen, Vorführung und Export |
| `src/app.js` | führt Befehle aus und meldet den Zustand mit `sync()` zurück |

`src/app.js` legt nirgends fest, welcher Knopf auf welchem Gerät erscheint. Eine neue Funktion braucht einen Eintrag in
`studio.yaml` und eine Funktion gleichen Namens in `COMMANDS`.

## Grenzen

- Gerechnet wird mit einfachen Modellen: Leuchte 96 Ω, Motor 24 Ω, Relaisspule 480 Ω, eine Standarddiode, ein
  NPN-Transistor mit einstellbarer Verstärkung. Eine Sicherung löst nicht aus, ein Kurzschluss wird gemeldet.
- Der Zeitverlauf beginnt mit leeren Kondensatoren und stromlosen Drosseln und hat 600 Bildpunkte. Mehr als 300 Perioden
  in einem Diagramm werden abgelehnt. Kein Frequenzgang (AC), kein Parameter-Sweep.
- Ohne Zeiger im Diagramm zeigt der Schaltplan Wechselquellen mit dem Effektivwert und Pulsquellen mit der vollen Höhe,
  jeweils als Gleichstrom.
- Der Schaltschrank zeigt Lage und Verbindungen, keine maßstäblichen Geräte. Klemm- und Kabelplan ersetzen keine
  normgerechte Dokumentation.
- Kein Export nach PowerPoint, Qucs-S oder EPLAN.
