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
- **Schaltschrank:** „Im Schaltschrank zeigen“ setzt dieselben Bauteile als Geräte daneben. Luftlinien zeigen, was zu
  verdrahten ist. Antippen hebt ein Bauteil in allen Ansichten hervor, Umbenennen wirkt überall.
- **Strom:** Gleichstromrechnung mit Relais samt Selbsthaltung. Taster lassen sich antippen, auch im Schrank.
- **Vorführung:** Animationen pro Schritt, auch „Taster drücken“ und „Kamera fährt heran“. Die Schaltung ist dabei echt.
- **Export:** Klemmplan (CSV), SPICE-Netzliste, Seite als SVG, Dokument als JSON. Der Klemmplan lässt sich auch als
  mitlaufende Tabelle auf eine Folie setzen.

## Aufbau

| Datei | Aufgabe |
|---|---|
| `studio.yaml` | die gesamte Bedienung: was wann möglich ist, wie wichtig, welche Gesten passen |
| `devices.yaml` | vier Mindestgrößen; zur Laufzeit gewinnt der größte Plan, der sicher passt |
| `build.py` | rechnet die Pläne aus und packt alles in eine HTML-Datei |
| `src/model.js` | Netze, Simulation, Klemmplan, Netzliste (ohne Oberfläche, einzeln getestet) |
| `src/draw.js` | Dokument → SVG für Editor, Miniaturen, Vorführung und Export |
| `src/app.js` | führt Befehle aus und meldet den Zustand mit `sync()` zurück |

`src/app.js` legt nirgends fest, welcher Knopf auf welchem Gerät erscheint. Eine neue Funktion braucht einen Eintrag in
`studio.yaml` und eine Funktion gleichen Namens in `COMMANDS`.

## Grenzen

- Simuliert wird nur der Gleichstrom-Arbeitspunkt mit idealisierten Bauteilen (Leuchte 96 Ω, Motor 24 Ω, Spule 480 Ω).
  Kein Zeitverlauf, kein Wechselstrom, keine Halbleiter. Eine Sicherung löst nicht aus, ein Kurzschluss wird gemeldet.
- Der Schaltschrank zeigt Lage und Verbindungen, keine maßstäblichen Geräte und keine verlegten Kabel.
- Der Klemmplan enthält keine Kabel, Querschnitte oder Brücken; er ersetzt keine normgerechte Dokumentation.
- Kein Import oder Export für PowerPoint, Qucs-S oder EPLAN.
