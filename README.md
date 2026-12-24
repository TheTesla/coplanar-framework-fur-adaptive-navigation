# COPLANAR

**C**onstraint-**O**riented **P**resentation **L**ayer **A**daptive **NA**vigation a**R**chitecture

Eine Anwendung beschreibt, *was* man tun kann. COPLANAR leitet daraus mit dem SMT-Solver z3 ab, *wie* man
es auf Uhr, Handy, Tablet oder Desktop bedient: als Knopf, Geste, Zweitbelegung, Menüeintrag oder
Tastenkürzel. Passt etwas nicht, nennt es den Grund.

```sh
pip install -e .[test]
coplanar check apps/impress.yaml                          # Sackgassen? unmögliche Aktionen?
coplanar plan  apps/impress.yaml phone -o phone.json      # Oberfläche berechnen
coplanar plan  apps/impress.yaml phone --size 760x390 --previous phone.json   # gedreht, möglichst ähnlich
coplanar why   apps/impress.yaml phone "button(next_slide)"                   # Warum ist das kein Knopf?
make demo      # demo.html mit allen Beispielen zum Ausprobieren
make test
```

## Aufbau

```
 App-Modell (YAML)          Geräteprofil (YAML)
 Zustand, Aktionen,         Größe, Leisten, Gesten,
 Bereiche, Regeln           Kosten je Bedienweg
          └────────────┬────────────┘
   behavior.py   welche Situationen gibt es, was schließt sich aus?
   solver.py     Plan mit den geringsten Bedienkosten
   behavior.py   führt der Plan in eine Sackgasse?  → Bedingung ergänzen, neu lösen
                       │
              JSON-Bundle (Plan + Bedingungen)
                       │
   runtime.py    Eingabe → gerade gültiger Befehl der Anwendung (ohne z3)
```

z3 läuft beim Bauen oder einmalig beim Gerätewechsel. Zur Laufzeit genügt das JSON. Der Interpreter dafür ist
klein: `runtime.py` in Python, `data/coplanar.js` in JavaScript.

## Beispielanwendung

[`examples/studio`](examples/studio) ist ein vollständiger kleiner Editor, dessen Bedienung ganz aus COPLANAR kommt:
Folien, Schaltplan mit Simulation und Zeitverlauf, Schaltschrank, Klemm- und Kabelplan auf einem Blatt, dazu Import aus
PowerPoint, Qucs-S und Verbindungslisten. `make studio` baut ihn als eine
HTML-Datei. `coplanar/data/coplanar.js` ist die Laufzeit für eigene Web-Oberflächen.

## Wofür der Solver gebraucht wird

| Frage | Verfahren |
|---|---|
| Dürfen zwei Aktionen dieselbe Geste haben? | Nur wenn ihre Bedingungen nie zugleich gelten (SMT, unerfüllbar) |
| Passt alles auf den Schirm? | Pseudo-Boolesche Grenzen, geprüft für alle maximalen Situationen |
| Was wird Knopf, was Menü? | Gewichtetes MaxSAT über die erwarteten Bedienkosten |
| Kommt man überall wieder heraus? | Rückwärts-Fixpunkt plus Bounded Model Checking |
| Warum geht das nicht? | Minimaler Widerspruchskern mit benannten Bedingungen |

Beispiel Uhr: Rein nach Kosten fiele „Präsentation beenden“ weg. Die Prüfung findet die Sackgasse, ergänzt die
Bedingung `escape:end_show`, und der zweite Lauf behält den Knopf.

## App-Modell

```yaml
state:
  mode: {enum: [edit, show], initial: edit}      # auch {bool: true} und {int: [0, 9]}
home: mode == 'edit'                             # hierhin muss man immer zurückkommen
actions:
  next:
    label: Weiter
    when: mode == 'show'            # wann möglich
    then: {mode: show}              # Wirkung auf den Zustand
    weight: 90                      # Häufigkeit 0..100
    importance: essential           # essential | normal | optional
    gestures: {swipe_left: 1.0}     # passende Gesten, 1.0 = natürlich
    inverse: prev                   # bekommt die Gegengeste
    native: ".uno:NextSlide"        # wird unverändert durchgereicht
```

Weitere Felder: `alternate_of` (Zweitbelegung per langem Druck), `danger` (nie per Geste), `shortcut`,
`available` (Bedingung an das Gerät, z. B. `width >= 300`), `icon`, `group`. Auf oberster Ebene außerdem:
`invariant` (gilt in jedem Zustand), `canvas` (`min: [Breite, Höhe]`, `weight`), `panes` (Seitenbereiche in
mehreren Größen; passt keine, entsteht automatisch ein Öffnen-Knopf), `events` (direkte Eingaben auf der
Arbeitsfläche) und `reserves` (Gesten, die die Arbeitsfläche selbst braucht).

Eigene Regeln, hart oder mit `weight` als Wunsch:

```yaml
rules:
  - {id: delete-visible, expr: button(delete), when: not keyboard, because: keine Entf-Taste}
  - {id: calm, expr: count(bar) <= 8, weight: 20000}
```

Prädikate: `button`, `menu`, `gesture`, `alternate`, `docked`, `visible`, `offered`, `on(aktion, ort)`,
`count(kanal)`, `implies(a, b)`. Dieselben Ausdrücke versteht `coplanar why`.

## Fest eingebaute Regeln

- Keine Funktion ist nur per Geste erreichbar; es gibt immer Knopf oder Menü.
- Gefährliches liegt nie auf einer Geste.
- Umkehrfunktionen nutzen Gegengesten.
- Pro Situation gibt es höchstens `gesture_budget` Gesten; ein Gegensatzpaar zählt einfach.
- Unverzichtbares wird nie weggelassen.

## In eine Anwendung einbauen

```python
from coplanar import Session
s = Session(json.load(open("phone.json")), on_command=lambda action, native: app.execute(native))
s.sync(mode="show")               # die Anwendung meldet ihren echten Zustand
s.trigger("gesture", "swipe_left")
s.visible("bottom")               # Knöpfe, die jetzt zu zeichnen sind
```

| Anwendung | `native` enthält | Anschluss (noch zu schreiben) |
|---|---|---|
| LibreOffice Impress | `.uno:`-Befehle | UNO-Dispatcher, Zustand über Selection-Listener |
| Inkscape | GActions (`win.`, `app.`, `doc.`) | `activate_action` im Hauptfenster |
| Qucs-S | Slots von `QucsApp` | Tabelle Name → `QAction` in C++ |

Die IDs wurden gegen die Quelltexte der drei Projekte abgeglichen. Aktionen ohne `native` haben dort keinen
passenden Einzelbefehl; darum muss sich der Anschluss kümmern.

## Grenzen

- Anschlüsse an die drei Programme sind **nicht** enthalten; getestet ist bis zum JSON und zur HTML-Vorschau.
- Häufigkeiten und Kosten sind geschätzt, nicht gemessen. Für echte Produkte Nutzungsdaten einsetzen.
- Volle Handy- und Tablet-Leisten sind ein Rucksackproblem. Dort beweist z3 das Optimum oft nicht in der Zeit
  (`optimal: false`); dann verbessert eine Nachbarschaftssuche den Plan. Bei den Beispielen traf sie das mit einem
  separaten MILP-Solver bestimmte Optimum, garantiert ist das nicht.
- Jeder Knopf belegt genau einen quadratischen Platz; Beschriftungen in Leisten werden nicht berechnet.
- Die App-Modelle decken jeweils eine Auswahl von rund 30 bis 40 Funktionen ab, nicht den ganzen Umfang.

## Lizenz

GNU Affero General Public License, Version 3 oder (nach Wahl) jede spätere Version
(`AGPL-3.0-or-later`), siehe [LICENSE](LICENSE).
