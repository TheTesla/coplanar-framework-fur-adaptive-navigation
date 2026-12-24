"""Declarative model: what the application can do, and what the device offers."""
from __future__ import annotations

from dataclasses import dataclass, field, replace
from importlib import resources
from pathlib import Path
from typing import Any

import yaml
import z3

from .expr import Node, SpecError, evaluate, parse, to_z3

IMPORTANCE = ("essential", "normal", "optional")


def _take(kind: str, name: str, raw: dict, allowed: set[str]) -> dict:
    unknown = set(raw) - allowed
    if unknown:
        raise SpecError(f"{kind} {name!r}: unknown field(s) {sorted(unknown)}; allowed: {sorted(allowed)}")
    return raw


@dataclass(frozen=True)
class StateVar:
    name: str
    kind: str            # enum | bool | int
    domain: tuple        # enum values, or (low, high) for int
    initial: Any

    def z3(self):
        return z3.Bool(self.name) if self.kind == "bool" else z3.Int(self.name)

    def in_domain(self, v):
        if self.kind == "bool":
            return z3.BoolVal(True)
        lo, hi = (0, len(self.domain) - 1) if self.kind == "enum" else self.domain
        return z3.And(v >= lo, v <= hi)

    def value(self, v):
        """Python value -> z3 value."""
        if self.kind == "bool":
            return z3.BoolVal(v)
        return z3.IntVal(self.domain.index(v) if self.kind == "enum" else v)

    def read(self, model):
        v = model.eval(self.z3(), model_completion=True)
        if self.kind == "bool":
            return z3.is_true(v)
        return self.domain[v.as_long()] if self.kind == "enum" else v.as_long()


@dataclass(frozen=True)
class Action:
    """Something the user can do.  Says nothing about *how* it is triggered."""
    id: str
    label: str
    icon: str = "•"
    group: str = "misc"
    weight: int = 5                          # relative frequency of use, 0..100
    importance: str = "normal"
    guard: Node = field(default_factory=lambda: ["lit", True])
    effects: dict[str, Node] = field(default_factory=dict)
    gestures: dict[str, float] = field(default_factory=dict)  # name -> semantic fit (0..1]
    inverse: str | None = None
    alternate_of: str | None = None
    danger: bool = False
    shortcut: str | None = None
    native: str | None = None
    available: Node = field(default_factory=lambda: ["lit", True])  # over device variables
    pane: str | None = None                  # set for synthesised "open pane" actions


@dataclass(frozen=True)
class Variant:
    id: str
    edge: str
    size: int
    value: float = 1.0


@dataclass(frozen=True)
class Pane:
    id: str
    label: str
    variants: tuple[Variant, ...]
    weight: int
    guard: Node


@dataclass(frozen=True)
class Reservation:
    gestures: tuple[str, ...]
    guard: Node
    reason: str


@dataclass(frozen=True)
class Rule:
    id: str
    expr: Node
    when: Node
    weight: int | None      # None = hard
    because: str


@dataclass(frozen=True)
class App:
    id: str
    label: str
    state: dict[str, StateVar]
    home: Node
    invariant: Node
    actions: dict[str, Action]
    events: dict[str, Action]     # direct manipulation: changes state, needs no control
    panes: dict[str, Pane]
    reservations: tuple[Reservation, ...]
    rules: tuple[Rule, ...]
    canvas_min: tuple[int, int]
    canvas_weight: int            # cost of losing one percent of the canvas

    # -- symbolic view -----------------------------------------------------
    def z3(self, node: Node):
        def var(n):
            if n not in self.state:
                raise SpecError(f"unknown state variable {n!r}; known: {sorted(self.state)}")
            return self.state[n].z3()

        def enum_of(n):
            v = self.state.get(n)
            return list(v.domain) if v and v.kind == "enum" else None

        return to_z3(node, var, enum_of)

    def domain(self):
        return z3.And(self.z3(self.invariant), *(v.in_domain(v.z3()) for v in self.state.values()))

    def post(self, act: Action, formula):
        """Weakest precondition: `formula` as it holds after `act`."""
        subst = []
        for name, node in act.effects.items():
            v = self.state[name]
            val = v.value(node[1]) if node[0] == "lit" else self.z3(node)
            subst.append((v.z3(), val))
        return z3.substitute(formula, *subst) if subst else formula

    def initial(self) -> dict[str, Any]:
        return {n: v.initial for n, v in self.state.items()}


@dataclass(frozen=True)
class Device:
    id: str
    label: str
    width: int
    height: int
    slot: int                               # edge length of one target incl. spacing
    inputs: tuple[str, ...]
    regions: dict[str, dict[str, int]]      # top/bottom/left/right -> {rows, cost}
    gestures: dict[str, dict[str, Any]]     # name -> {cost, opposite}
    gesture_budget: int                     # how many gestures at once a user can remember
    menu: dict[str, int] | None             # {cost, max}
    alternate_cost: int | None              # long press / split button
    shortcut_cost: int | None
    palette_cost: int | None
    clutter: int                            # cost of each additional visible control
    may_omit: tuple[str, ...]

    def env(self) -> dict[str, Any]:
        return {"width": self.width, "height": self.height, "device": self.id,
                **{i: i in self.inputs for i in ("touch", "mouse", "keyboard", "pen")}}

    def resized(self, width: int, height: int) -> "Device":
        return replace(self, width=width, height=height)


# -- loading -----------------------------------------------------------------

def _state(name: str, raw: dict) -> StateVar:
    _take("state", name, raw, {"enum", "int", "bool", "initial"})
    if "enum" in raw:
        dom = tuple(raw["enum"])
        init = raw.get("initial", dom[0])
        if init not in dom:
            raise SpecError(f"state {name!r}: initial value {init!r} not in {list(dom)}")
        return StateVar(name, "enum", dom, init)
    if "int" in raw:
        lo, hi = raw["int"]
        init = raw.get("initial", lo)
        if not lo <= init <= hi:
            raise SpecError(f"state {name!r}: initial value {init} not in {lo}..{hi}")
        return StateVar(name, "int", (lo, hi), init)
    return StateVar(name, "bool", (), bool(raw.get("initial", False)))


_ACTION = {"label", "icon", "group", "weight", "importance", "when", "then", "gestures", "inverse",
           "alternate_of", "danger", "shortcut", "native", "available"}


def _action(name: str, raw: dict, state: dict[str, StateVar]) -> Action:
    _take("action", name, raw, _ACTION)
    effects = {}
    for var, val in (raw.get("then") or {}).items():
        if var not in state:
            raise SpecError(f"action {name!r}: effect on unknown state variable {var!r}")
        v = state[var]
        if v.kind == "enum" and val in v.domain:
            effects[var] = ["lit", val]
        elif v.kind == "enum":
            raise SpecError(f"action {name!r}: {val!r} is not one of {list(v.domain)}")
        else:
            effects[var] = parse(val)
    imp = raw.get("importance", "normal")
    if imp not in IMPORTANCE:
        raise SpecError(f"action {name!r}: importance must be one of {IMPORTANCE}")
    weight = raw.get("weight", 5)
    if not isinstance(weight, int) or not 0 <= weight <= 100:
        raise SpecError(f"action {name!r}: weight must be an integer from 0 to 100")
    gestures = dict(raw.get("gestures") or {})
    if any(not 0 < f <= 1 for f in gestures.values()):
        raise SpecError(f"action {name!r}: gesture fit must be in (0, 1]")
    return Action(name, raw.get("label", name), str(raw.get("icon", "•")), raw.get("group", "misc"),
                  weight, imp, parse(raw.get("when", True)), effects, gestures, raw.get("inverse"),
                  raw.get("alternate_of"), bool(raw.get("danger")), raw.get("shortcut"),
                  raw.get("native"), parse(raw.get("available", True)))


def app_from_dict(d: dict) -> App:
    _take("app", d.get("id", "?"), d, {"id", "label", "state", "home", "invariant", "actions", "events",
                                      "panes", "reserves", "rules", "canvas"})
    state = {n: _state(n, r or {}) for n, r in (d.get("state") or {}).items()}
    actions = {n: _action(n, r or {}, state) for n, r in d["actions"].items()}
    events = {n: _action(n, r or {}, state) for n, r in (d.get("events") or {}).items()}
    for a in actions.values():
        for ref in filter(None, (a.inverse, a.alternate_of)):
            if ref not in actions:
                raise SpecError(f"action {a.id!r} refers to unknown action {ref!r}")
    panes = {}
    for n, r in (d.get("panes") or {}).items():
        _take("pane", n, r, {"label", "variants", "weight", "when", "icon", "importance", "native"})
        vs = tuple(Variant(k, v["edge"], v["size"], v.get("value", 1.0)) for k, v in r["variants"].items())
        if any(v.edge not in ("left", "right", "top", "bottom") for v in vs):
            raise SpecError(f"pane {n!r}: edge must be left, right, top or bottom")
        p = panes[n] = Pane(n, r.get("label", n), vs, r.get("weight", 10), parse(r.get("when", True)))
        actions[f"open_{n}"] = Action(f"open_{n}", p.label, str(r.get("icon", "▤")), "panes", p.weight,
                                      r.get("importance", "normal"), p.guard, native=r.get("native"), pane=n)
    reserves = tuple(Reservation(tuple(r["gestures"]), parse(r.get("when", True)), r.get("reason", "reserved"))
                     for r in d.get("reserves") or [])
    rules = tuple(Rule(r["id"], parse(r["expr"]), parse(r.get("when", True)), r.get("weight"), r.get("because", ""))
                  for r in d.get("rules") or [])
    canvas = d.get("canvas") or {}
    app = App(d["id"], d.get("label", d["id"]), state, parse(d.get("home", True)),
              parse(d.get("invariant", True)), actions, events, panes, reserves, rules,
              tuple(canvas.get("min", (0, 0))), canvas.get("weight", 400))
    # Type-check every state expression now, so that errors name their origin.
    for what, node in [("home", app.home), ("invariant", app.invariant),
                       *((f"action {a.id!r}", a.guard) for a in [*actions.values(), *events.values()]),
                       *((f"reservation {r.reason!r}", r.guard) for r in reserves)]:
        try:
            if not z3.is_bool(app.z3(node)):
                raise SpecError("condition is not true/false")
        except SpecError as e:
            raise SpecError(f"{what}: {e}") from None
    for a in [*actions.values(), *events.values()]:
        try:
            app.post(a, app.domain())
        except (SpecError, z3.Z3Exception) as e:
            raise SpecError(f"action {a.id!r}, effect: {e}") from None
    return app


def _yaml(text: str, origin: str) -> dict:
    try:
        data = yaml.safe_load(text)
    except yaml.YAMLError as e:
        raise SpecError(f"{origin} is not valid YAML (texts containing commas need quotes): {e}") from None
    if not isinstance(data, dict):
        raise SpecError(f"{origin} does not contain a mapping")
    return data


def load_app(path: str | Path) -> App:
    return app_from_dict(_yaml(Path(path).read_text(encoding="utf-8"), str(path)))


def devices_from_dict(d: dict) -> dict[str, Device]:
    out = {}
    for n, r in d.items():
        out[n] = Device(n, r.get("label", n), r["width"], r["height"], r["slot"], tuple(r["inputs"]),
                        r["regions"], r.get("gestures") or {}, r.get("gesture_budget", 99), r.get("menu"),
                        r.get("alternate_cost"), r.get("shortcut_cost"), r.get("palette_cost"),
                        r.get("clutter", 1500), tuple(r.get("may_omit") or ("optional",)))
    return out


def load_devices(path: str | Path | None = None) -> dict[str, Device]:
    text = Path(path).read_text(encoding="utf-8") if path else \
        resources.files("coplanar").joinpath("data/devices.yaml").read_text(encoding="utf-8")
    return devices_from_dict(_yaml(text, str(path or "devices.yaml")))


def available(a: Action, dev: Device) -> bool:
    return bool(evaluate(a.available, dev.env()))
