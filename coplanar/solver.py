"""Derive a presentation plan for one app on one device.

Hard constraints are named, so a contradiction is reported as the minimal set
of names that cannot hold together.  Everything else is an expected cost:

    sum over actions  weight * cost of the cheapest channel offered
  + clutter per visible control + percent of canvas lost * canvas weight
  + broken soft rules + changes relative to a previous plan
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from itertools import combinations
from typing import Any

import z3

from .behavior import contexts, entails, exclusive, verify
from .expr import Node, SpecError, evaluate, to_z3
from .model import Action, App, Device, available

OMIT_COST = 8000        # an action that cannot be reached at all
HINT_COST = 60          # an entry in the menu is nearly free, but not quite
SPLIT_COST = 1200       # neighbours of one group in different regions
CHANGE_COST = 3000      # moving something the user has already learned
KINDS = ("bar", "gesture", "alternate", "menu", "shortcut", "palette", "docked")


class Infeasible(Exception):
    def __init__(self, core: list[str], why: dict[str, str]):
        self.core = core
        self.reasons = [why.get(c, c) for c in core]
        super().__init__("diese Forderungen widersprechen sich:\n" +
                         "\n".join(f"  - {c}: {w}" for c, w in zip(core, self.reasons)))


@dataclass
class Plan:
    app: str
    device: str
    cost: int
    optimal: bool
    seconds: float
    placements: dict[str, list[dict]]           # action -> channels, cheapest first
    bars: dict[str, dict]                       # region -> {rows, actions}
    panes: dict[str, str]                       # pane -> variant id | "sheet" | "omitted"
    menu: list[str]
    omitted: list[str]
    contexts: list[list[str]]
    learned: list[str] = field(default_factory=list)   # constraints added by verification

    def channels(self, action: str) -> set[str]:
        return {describe(c) for c in self.placements.get(action, [])}

    def to_dict(self) -> dict[str, Any]:
        return dict(self.__dict__)


def describe(c: dict) -> str:
    extra = c.get("region") or c.get("gesture") or c.get("host") or c.get("variant")
    return f"{c['kind']}:{extra}" if extra else c["kind"]


class _Problem:
    def __init__(self, app: App, dev: Device, previous: Plan | None):
        self.app, self.dev, self.previous = app, dev, previous
        self.hard: list[tuple[str, Any]] = []
        self.soft: list[tuple[Any, int]] = []
        self.why: dict[str, str] = {}
        self.acts = {i: a for i, a in app.actions.items() if available(a, dev)}
        self.missing = [i for i in app.actions if i not in self.acts]
        self.var: dict[str, dict[str, tuple[Any, int, dict]]] = {i: {} for i in self.acts}
        self._channels()
        self.contexts = self._contexts()
        self._space()
        self._reach()
        self._gestures()
        self._rules()
        self._costs()

    def need(self, name: str, formula, why: str):
        self.hard.append((name, formula))
        self.why[name] = why

    def on(self, act: str, *kinds: str) -> list:
        return [v for v, _, c in self.var.get(act, {}).values() if c["kind"] in kinds]

    # -- variables -----------------------------------------------------------
    def _add(self, act: str, cost: float, **ch):
        key = describe(ch)
        self.var[act][key] = (z3.Bool(f"{act}@{key}"), int(cost), {**ch, "cost": int(cost)})

    def _channels(self):
        app, dev = self.app, self.dev
        self.rows = {(r, k): z3.Bool(f"row@{r}{k}") for r, c in dev.regions.items() for k in range(c["rows"])}
        self.more = {r: z3.Bool(f"more@{r}") for r in dev.regions} if dev.menu else {}
        for i, a in self.acts.items():
            for r, c in dev.regions.items():
                self._add(i, c["cost"], kind="bar", region=r)
            for g, fit in a.gestures.items():
                if g in dev.gestures:
                    self._add(i, dev.gestures[g]["cost"] / fit, kind="gesture", gesture=g)
            if dev.menu:
                self._add(i, dev.menu["cost"], kind="menu")
            h = a.alternate_of
            # The host button must be there whenever its second function is needed.
            if dev.alternate_cost and h in self.acts and entails(app, a.guard, self.acts[h].guard):
                self._add(i, dev.alternate_cost, kind="alternate", host=h)
            if a.shortcut and dev.shortcut_cost:
                self._add(i, dev.shortcut_cost, kind="shortcut", keys=a.shortcut)
            if dev.palette_cost:
                self._add(i, dev.palette_cost, kind="palette")
            if a.pane:
                for v in app.panes[a.pane].variants:
                    # A smaller variant shows less, so part of its use still costs a detour.
                    self._add(i, (1 - v.value) * dev.regions[min(dev.regions, key=lambda r: dev.regions[r]["cost"])]["cost"],
                              kind="docked", variant=v.id, edge=v.edge, size=v.size)

    def _contexts(self) -> list[frozenset[str]]:
        # Actions with the same guard behave alike: enumerate distinct guards only.
        classes: dict[str, list[str]] = {}
        for i, a in self.acts.items():
            classes.setdefault(repr(a.guard), []).append(i)
        reps = {k: self.acts[ids[0]].guard for k, ids in classes.items()}
        return [frozenset(i for k in ctx for i in classes[k]) for ctx in contexts(self.app, reps)]

    # -- hard constraints ----------------------------------------------------
    def _space(self):
        dev, app = self.dev, self.app
        slot = dev.slot
        maxrows = {r: c["rows"] for r, c in dev.regions.items()}
        reserve = slot * sum(maxrows.get(r, 0) for r in ("top", "bottom"))
        for r in dev.regions:
            cap = (dev.width if r in ("top", "bottom") else dev.height - reserve) // slot
            for k in range(1, maxrows[r]):
                self.need(f"rows:{r}", z3.Implies(self.rows[r, k], self.rows[r, k - 1]), "Leistenzeilen füllen sich der Reihe nach")
            for n, ctx in enumerate(self.contexts):
                here = [(self.var[i][f"bar:{r}"][0], 1) for i in sorted(ctx)]
                if r in self.more:
                    here.append((self.more[r], 1))
                full = cap * maxrows[r]
                here += [(z3.Not(self.rows[r, k]), cap) for k in range(maxrows[r])]
                self.need(f"capacity:{r}", z3.PbLe(here, full),
                          f"{dev.label}: in die Leiste '{r}' passen höchstens {full} Knöpfe")
            if r in ("left", "right"):
                # Side bars only get the height that horizontal bars and docked panes leave over.
                for ctx in self.contexts:
                    used = [(self.var[i][f"bar:{r}"][0], slot) for i in sorted(ctx)]
                    if r in self.more:
                        used.append((self.more[r], slot))
                    used += [(v, slot * maxrows[r]) for (q, _), v in self.rows.items() if q in ("top", "bottom")]
                    used += [(v, c["size"] * maxrows[r]) for i in sorted(ctx) for v, _, c in self.var[i].values()
                             if c["kind"] == "docked" and c["edge"] in ("top", "bottom")]
                    self.need(f"capacity:{r}", z3.PbLe(used, dev.height * maxrows[r]),
                              f"{dev.label}: in die Leiste '{r}' passen höchstens {full} Knöpfe")
        for name, edges, total, least in (("width", ("left", "right"), dev.width, app.canvas_min[0]),
                                          ("height", ("top", "bottom"), dev.height, app.canvas_min[1])):
            bars = [(v, slot) for (r, _), v in self.rows.items() if r in edges]
            for ctx in self.contexts:
                docks = [(v, c["size"]) for i in sorted(ctx) for v, _, c in self.var[i].values()
                         if c["kind"] == "docked" and c["edge"] in edges]
                self.need(f"canvas:{name}", z3.PbLe(bars + docks + [(z3.BoolVal(False), 1)], total - least),
                          f"die Arbeitsfläche braucht mindestens {least} von {total} px {'Breite' if name == 'width' else 'Höhe'}")
        if self.more:
            menu = [v for i in self.acts for v in self.on(i, "menu")]
            self.need("menu:button", z3.Implies(z3.Or(*menu), z3.Or(*self.more.values())),
                      "ein Menü braucht einen Knopf, der es öffnet")
            self.need("menu:button", z3.AtMost(*self.more.values(), 1), "ein Menüknopf genügt")
            self.need("menu:size", z3.AtMost(*menu, dev.menu["max"]), f"höchstens {dev.menu['max']} Menüeinträge")

    def _reach(self):
        for i, a in self.acts.items():
            real = self.on(i, *KINDS)
            visible = self.on(i, "bar", "menu", "docked")
            if a.importance == "essential":
                self.need(f"essential:{i}", z3.Or(*visible), f"'{a.label}' ist unverzichtbar und muss sichtbar oder im Menü sein")
            elif a.importance not in self.dev.may_omit:
                self.need(f"reachable:{i}", z3.Or(*real), f"'{a.label}' muss auf „{self.dev.label}“ erreichbar sein")
            self.need(f"once:{i}", z3.AtMost(*self.on(i, "bar", "docked"), z3.BoolVal(False), 1),
                      f"'{a.label}' erscheint nur an einer Stelle")
            self.need(f"once:{i}", z3.AtMost(*self.on(i, "alternate"), z3.BoolVal(False), 1),
                      f"'{a.label}' erscheint nur an einer Stelle")
            for v, _, c in self.var[i].values():
                if c["kind"] == "docked":     # a docked pane needs no opener
                    self.need(f"once:{i}", z3.And(*(z3.Implies(v, z3.Not(o)) for o in self.on(i, "menu", "gesture"))),
                              f"'{a.label}' erscheint nur an einer Stelle")
                if c["kind"] == "alternate":
                    self.need(f"alternate:{i}", z3.Implies(v, z3.Or(*self.on(c["host"], "bar"))),
                              f"die Zweitbelegung '{a.label}' braucht einen sichtbaren Knopf")
        for h in self.acts:
            guests = [i for i in self.acts if f"alternate:{h}" in self.var[i]]
            for i, j in combinations(guests, 2):
                if not exclusive(self.app, self.acts[i].guard, self.acts[j].guard):
                    self.need(f"one-alternate:{h}", z3.Not(z3.And(self.var[i][f"alternate:{h}"][0],
                                                                   self.var[j][f"alternate:{h}"][0])),
                              f"Knopf '{self.acts[h].label}' trägt höchstens eine Zweitbelegung zugleich")

    def _gestures(self):
        app, dev = self.app, self.dev
        for g in dev.gestures:
            users = [i for i in self.acts if f"gesture:{g}" in self.var[i]]
            for i, j in combinations(users, 2):
                if not exclusive(app, self.acts[i].guard, self.acts[j].guard):
                    self.need(f"unambiguous:{g}", z3.Not(z3.And(self.var[i][f"gesture:{g}"][0],
                                                                self.var[j][f"gesture:{g}"][0])),
                              f"Geste '{g}' darf in jeder Situation nur eine Bedeutung haben")
            for i in users:
                for res in app.reservations:
                    if g in res.gestures and not exclusive(app, self.acts[i].guard, res.guard):
                        self.need(f"reserved:{g}", z3.Not(self.var[i][f"gesture:{g}"][0]),
                                  f"Geste '{g}' ist schon vergeben: {res.reason}")
        for i, a in self.acts.items():
            for v, _, c in self.var[i].values():
                if c["kind"] != "gesture":
                    continue
                self.need(f"alternative:{i}", z3.Implies(v, z3.Or(*self.on(i, "bar", "menu"))),
                          f"'{a.label}' darf nicht nur per Geste erreichbar sein")
                if a.danger:
                    self.need(f"no-accident:{i}", z3.Not(v), f"'{a.label}' ist gefährlich und darf nicht durch Verwischen auslösen")
                if a.inverse in self.acts:
                    back = dev.gestures[c["gesture"]].get("opposite")
                    mirror = self.var[a.inverse].get(f"gesture:{back}")
                    self.need(f"mirror:{i}", z3.Implies(v, mirror[0] if mirror else z3.BoolVal(False)),
                              f"die Umkehrung von '{a.label}' braucht die Gegengeste")
            self.need(f"one-gesture:{i}", z3.AtMost(*self.on(i, "gesture"), z3.BoolVal(False), 1),
                      f"'{a.label}' nutzt nur eine Geste")
        for ctx in self.contexts:
            # An inverse pair (swipe left/right) is learned as one thing, so it counts once.
            used = [v for i in sorted(ctx) for v in self.on(i, "gesture")
                    if not (self.acts[i].inverse in ctx and self.acts[i].inverse < i)]
            if len(used) > dev.gesture_budget:
                self.need("gesture-budget", z3.AtMost(*used, dev.gesture_budget),
                          f"mehr als {dev.gesture_budget} Gesten (Gegensatzpaare zählen einfach) merkt sich niemand")

    def predicate(self, name: str, args: list[Node]):
        """Vocabulary of the designer's rules, e.g. button(undo), on(next, swipe_left)."""
        names = [a[1] for a in args if a[0] in ("var", "lit")]
        if not names or len(names) != len(args):
            raise SpecError(f"{name}() takes plain names")
        if name == "count":           # count(bar) / count(menu) / count(gesture)
            if names[0] not in KINDS:
                raise SpecError(f"count(): unknown channel {names[0]!r}")
            return z3.Sum([z3.If(v, 1, 0) for i in self.acts for v in self.on(i, names[0])] + [z3.IntVal(0)])
        act = names[0]
        if act not in self.app.actions:
            raise SpecError(f"{name}(): unknown action {act!r}")
        simple = {"button": ("bar",), "menu": ("menu",), "gesture": ("gesture",), "alternate": ("alternate",),
                  "docked": ("docked",), "visible": ("bar", "docked"), "offered": KINDS}
        if name in simple and len(names) == 1:
            return z3.Or(*self.on(act, *simple[name]))
        if name == "on" and len(names) == 2:
            known = {c.get("gesture") or c.get("region") or c.get("variant"): v
                     for v, _, c in self.var.get(act, {}).values()}
            valid = {*self.dev.gestures, *self.dev.regions, *(g for a in self.app.actions.values() for g in a.gestures),
                     *("top", "bottom", "left", "right"), *(v.id for p in self.app.panes.values() for v in p.variants)}
            if names[1] not in valid:
                raise SpecError(f"on(): unknown gesture or region {names[1]!r}")
            return known.get(names[1], z3.BoolVal(False))
        raise SpecError(f"unknown rule function {name}() with {len(names)} argument(s)")

    def _rules(self):
        env = self.dev.env()

        def var(n):
            if n not in env or isinstance(env[n], str):
                raise SpecError(f"unknown name {n!r} in rule")
            return z3.BoolVal(env[n]) if isinstance(env[n], bool) else z3.IntVal(env[n])

        for rule in self.app.rules:
            try:
                active = evaluate(rule.when, env)
                f = to_z3(rule.expr, var, lambda n: None, self.predicate)
            except SpecError as e:
                raise SpecError(f"rule {rule.id!r}: {e}") from None
            if not active:
                continue
            if rule.weight is None:
                self.need(f"rule:{rule.id}", f, rule.because or "Regel des Entwurfs")
            else:
                self.soft.append((f, rule.weight))

    # -- objective -----------------------------------------------------------
    def _costs(self):
        app, dev = self.app, self.dev
        for i, a in self.acts.items():
            entries = sorted(self.var[i].values(), key=lambda t: t[1])
            levels = sorted({c for _, c, _ in entries if c < OMIT_COST}) + [OMIT_COST]
            for lo, hi in zip(levels, levels[1:]):   # pay (hi-lo) unless something costs <= lo
                if a.weight:
                    self.soft.append((z3.Or(*(v for v, c, _ in entries if c <= lo)), a.weight * (hi - lo)))
            for v, _, c in entries:
                price = {"bar": dev.clutter, "alternate": dev.clutter // 3, "gesture": dev.clutter // 2,
                         "menu": HINT_COST}.get(c["kind"], 0)
                if c["kind"] == "docked":
                    total = dev.width if c["edge"] in ("left", "right") else dev.height
                    price = round(100 * c["size"] / total * app.canvas_weight)
                if price:
                    self.soft.append((z3.Not(v), price))
        for r, v in self.more.items():
            self.soft.append((z3.Not(v), dev.clutter + dev.regions[r]["cost"]))
        for (r, _), v in self.rows.items():
            total = dev.width if r in ("left", "right") else dev.height
            self.soft.append((z3.Not(v), round(100 * dev.slot / total * app.canvas_weight)))
        groups: dict[str, list[str]] = {}
        for i, a in self.acts.items():
            groups.setdefault(a.group, []).append(i)
        for members in groups.values():
            for i, j in zip(members, members[1:]):
                split = [z3.And(self.var[i][f"bar:{r}"][0], self.var[j][f"bar:{q}"][0])
                         for r in dev.regions for q in dev.regions if r != q]
                if split:
                    self.soft.append((z3.Not(z3.Or(*split)), SPLIT_COST))
        if self.previous:
            for i in self.acts:
                old = self.previous.channels(i)
                for key, (v, _, c) in self.var[i].items():
                    if c["kind"] in ("bar", "gesture", "alternate", "docked"):
                        if key in old:
                            self.soft.append((v, CHANGE_COST))

    # -- solving -------------------------------------------------------------
    def core(self) -> list[str]:
        s = z3.Solver()
        s.set("core.minimize", True)
        groups: dict[str, list] = {}
        for name, f in self.hard:
            groups.setdefault(name, []).append(f)
        for name, fs in groups.items():
            s.assert_and_track(z3.And(*fs), name)
        if s.check() != z3.unsat:
            raise RuntimeError("solver could not confirm the contradiction")
        return sorted(map(str, s.unsat_core()))

    def cost_of(self, m) -> int:
        return sum(w for f, w in self.soft if not z3.is_true(m.eval(f, model_completion=True)))

    def _optimize(self, seconds: float, fixed: list):
        opt = z3.Optimize()
        opt.set("timeout", max(1, int(seconds * 1000)))
        opt.set("maxsat_engine", "rc2")
        opt.add(*(f for _, f in self.hard), *fixed)
        for f, w in self.soft:
            opt.add_soft(f, w)
        res = opt.check()
        if res == z3.unsat:
            return res, None
        try:                              # on timeout z3 keeps the best model so far, if any
            m = opt.model()
        except z3.Z3Exception:
            return z3.unknown, None
        # A model left over from an interrupted run is only used if it really is one.
        valid = all(z3.is_true(m.eval(f, model_completion=True)) for _, f in self.hard)
        return res, m if valid else None

    def solve(self, timeout: float):
        """Return (model, proven optimal).

        First ask for the exact optimum.  If that takes too long, improve the best
        model by large neighbourhood search: free the controls of two groups, keep
        the rest, let z3 solve that part exactly, repeat until nothing improves.
        """
        end = time.monotonic() + timeout
        res, best = self._optimize(min(2.5, timeout / 4), [])
        if res == z3.unsat:
            raise Infeasible(self.core(), self.why)
        if res == z3.sat:
            return best, True
        if best is None:
            s = z3.Solver()
            s.add(*(f for _, f in self.hard))
            if s.check() != z3.sat:
                raise Infeasible(self.core(), self.why)
            best = s.model()
        cost = self.cost_of(best)
        groups: dict[str, list[str]] = {}
        for i, a in self.acts.items():
            groups.setdefault(a.group, []).append(i)
        moves = [set(groups[g]) | set(groups[h]) for g, h in combinations(groups, 2)] or [set(self.acts)]
        stale, n = 0, 0
        while stale < len(moves) and time.monotonic() < end:
            free = moves[n % len(moves)]
            fixed = [v == best.eval(v, model_completion=True)
                     for i in self.acts if i not in free for v, _, _ in self.var[i].values()]
            _, m = self._optimize(min(2.0, end - time.monotonic()), fixed)
            n, stale = n + 1, stale + 1
            if m is not None and self.cost_of(m) < cost:
                best, cost, stale = m, self.cost_of(m), 0
        return best, False

    def plan(self, m, optimal: bool, seconds: float, learned: list[str]) -> Plan:
        true = lambda v: z3.is_true(m.eval(v, model_completion=True))
        placements, omitted = {}, list(self.missing)
        for i in self.acts:
            chosen = sorted((c for v, _, c in self.var[i].values()
                             if c["kind"] in ("shortcut", "palette") or true(v)), key=lambda c: c["cost"])
            if chosen:
                placements[i] = chosen
            else:
                omitted.append(i)
        order = {g: n for n, g in enumerate(dict.fromkeys(a.group for a in self.app.actions.values()))}
        ids = sorted(placements, key=lambda i: order[self.acts[i].group])      # stable: keeps spec order
        bars = {}
        for r in self.dev.regions:
            items = [i for i in ids if any(c.get("region") == r for c in placements[i])]
            if r in self.more and true(self.more[r]):
                items.append("__menu__")
            if items:
                bars[r] = {"rows": max(1, sum(true(self.rows[r, k]) for k in range(self.dev.regions[r]["rows"]))),
                           "actions": items}
        panes = {}
        for i, a in self.app.actions.items():
            if a.pane:
                docked = [c["variant"] for c in placements.get(i, []) if c["kind"] == "docked"]
                panes[a.pane] = docked[0] if docked else "sheet" if i in placements else "omitted"
        return Plan(self.app.id, self.dev.id, self.cost_of(m), optimal, round(seconds, 2), placements, bars, panes,
                    [i for i in ids if any(c["kind"] == "menu" for c in placements[i])],
                    omitted, [sorted(c) for c in self.contexts], learned)


def design(app: App, dev: Device, previous: Plan | None = None, timeout: float = 20,
           force: Node | str | None = None) -> Plan:
    """Compute a plan, check its behaviour, and repair it until no trap is left.

    `force` adds one more hard rule, which is how what-if questions are asked.
    """
    from .expr import parse
    start = time.monotonic()
    base = verify(app)
    if base.invalid or base.traps:
        raise SpecError("the application model itself is faulty, independent of any device: " +
                        "; ".join([f"'{a}' leaves the declared state space" for a in base.invalid] +
                                  [str(t) for t in base.traps]))
    p = _Problem(app, dev, previous)
    if force is not None:
        node = parse(force) if isinstance(force, str) else force
        p.need("what-if", to_z3(node, lambda n: z3.BoolVal(False), lambda n: None, p.predicate), "die gestellte Frage")
    learned: list[str] = []
    while True:
        m, optimal = p.solve(timeout)
        plan = p.plan(m, optimal, time.monotonic() - start, learned)
        report = verify(app, plan.placements)
        if not report.traps:
            return plan
        trap = report.traps[0]
        # Necessary for any escape: at least one omitted action that is enabled in the trap.
        name = "escape:" + "/".join(trap.escapes)
        p.need(name, z3.Or(*(z3.Or(*p.on(e, *KINDS)) for e in trap.escapes if e in p.acts)),
               f"sonst sitzt man in {trap.state} fest")
        learned.append(name)


@dataclass
class Answer:
    possible: bool
    text: str
    plan: Plan | None = None
    core: list[str] = field(default_factory=list)


def why_not(app: App, dev: Device, plan: Plan, question: str, timeout: float = 20) -> Answer:
    """Explain why `question` (e.g. "button(save)") does not hold in `plan`."""
    try:
        alt = design(app, dev, timeout=timeout, force=question)
    except Infeasible as e:
        lines = [f"  - {c}: {w}" for c, w in zip(e.core, e.reasons) if c != "what-if"]
        if not lines:
            return Answer(False, f"{question} ist unmöglich: Der Weg ist im App-Modell oder im Geräteprofil "
                                 "gar nicht vorgesehen.", core=e.core)
        return Answer(False, f"{question} ist unmöglich, denn:\n" + "\n".join(lines), core=e.core)
    if plan.optimal and alt.cost <= plan.cost:
        return Answer(True, f"{question} kostet nichts extra: Es gilt schon oder ist gleich gut.", alt)
    diff = []
    for i in app.actions:
        a, b = plan.channels(i), alt.channels(i)
        if a != b:
            diff.append(f"  - {i}: {', '.join(sorted(a - b)) or '–'}  →  {', '.join(sorted(b - a)) or '–'}")
    pct = 100 * (alt.cost - plan.cost) / max(1, plan.cost)
    return Answer(True, f"{question} ist möglich, die Bedienkosten ändern sich um {pct:+.1f} %. Unterschiede:\n" +
                  "\n".join(diff), alt)
