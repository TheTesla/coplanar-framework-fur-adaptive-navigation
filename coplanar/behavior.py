"""Reasoning about behaviour: which situations exist, and can the user get out of them?"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable

import z3

from .expr import Node
from .model import Action, App


def _solver(app: App) -> z3.Solver:
    s = z3.Solver()
    s.add(app.domain())
    return s


def exclusive(app: App, a: Node, b: Node) -> bool:
    """True iff the two guards can never hold at the same time."""
    s = _solver(app)
    s.add(app.z3(a), app.z3(b))
    return s.check() == z3.unsat


def entails(app: App, a: Node, b: Node) -> bool:
    s = _solver(app)
    s.add(app.z3(a), z3.Not(app.z3(b)))
    return s.check() == z3.unsat


def contexts(app: App, guards: dict[str, Node]) -> list[frozenset[str]]:
    """All maximal sets of guards that can be true together.

    Space limits only have to be checked for these: every other situation shows
    a subset of the controls of one of them.
    """
    s, z = _solver(app), {k: app.z3(g) for k, g in guards.items()}
    found = []
    while s.check() == z3.sat:
        m = s.model()
        on = {k for k, g in z.items() if z3.is_true(m.eval(g, model_completion=True))}
        for k in z:                                   # grow to a maximal set
            if k not in on and s.check(*(z[i] for i in on), z[k]) == z3.sat:
                on.add(k)
        found.append(frozenset(on))
        s.add(z3.Or(*(z[k] for k in z if k not in on)))
    return found


@dataclass
class Trap:
    state: dict[str, Any]
    trace: list[str]
    escapes: list[str]      # actions missing from the plan that could help

    def __str__(self):
        return (f"no way back home from {self.state} (reached by {' → '.join(self.trace) or 'start'}); "
                f"candidates: {', '.join(self.escapes) or 'none'}")


@dataclass
class Report:
    dead: list[str] = field(default_factory=list)            # can never be enabled
    invalid: list[str] = field(default_factory=list)         # leave the declared state space
    traps: list[Trap] = field(default_factory=list)
    complete: bool = True   # False: a trap region exists, but no path was found within the bound

    @property
    def ok(self):
        return not (self.dead or self.invalid or self.traps) and self.complete


def trap_region(app: App, moves: list[Action]):
    """States from which `home` cannot be reached with `moves` (backward fixpoint)."""
    good = app.z3(app.home)
    while True:
        step = z3.simplify(z3.Or(good, *(z3.And(app.z3(a.guard), app.post(a, good)) for a in moves if a.effects)))
        s = _solver(app)
        s.add(step, z3.Not(good))
        if s.check() == z3.unsat:
            return z3.Not(good)
        good = step


def path_to(app: App, target, moves: list[Action], bound: int):
    """Bounded model checking: a shortest path from the initial state into `target`."""
    moves = [a for a in moves if a.effects]
    names = list(app.state)

    def at(formula, i):
        return z3.substitute(formula, *((app.state[n].z3(), _copy(app, n, i)) for n in names)) if names else formula

    s = z3.Solver()
    s.add(*(_copy(app, n, 0) == app.state[n].value(app.state[n].initial) for n in names))
    for k in range(bound + 1):
        if s.check(at(target, k)) == z3.sat:
            m = s.model()
            state = {n: _read(app.state[n], m.eval(_copy(app, n, k), model_completion=True)) for n in names}
            return state, [moves[m[z3.Int(f"_step{i}")].as_long()].id for i in range(k)]
        if not moves:
            return None
        pick = z3.Int(f"_step{k}")
        s.add(pick >= 0, pick < len(moves))
        for j, a in enumerate(moves):
            nxt = [_copy(app, n, k + 1) == at(app.post(a, app.state[n].z3()), k) for n in names]
            s.add(z3.Implies(pick == j, z3.And(at(app.z3(a.guard), k), *nxt)))
    return None


def _copy(app: App, name: str, i: int):
    v = app.state[name]
    return z3.Bool(f"{name}@{i}") if v.kind == "bool" else z3.Int(f"{name}@{i}")


def _read(var, val):
    if var.kind == "bool":
        return z3.is_true(val)
    return var.domain[val.as_long()] if var.kind == "enum" else val.as_long()


def verify(app: App, kept: Iterable[str] | None = None, bound: int = 12) -> Report:
    """Check the app as it behaves when only the actions `kept` are offered."""
    kept = set(app.actions if kept is None else kept)
    r = Report()
    dom = app.domain()
    offered = [a for a in app.actions.values() if a.id in kept]
    moves = offered + list(app.events.values())

    s = z3.Solver()
    s.add(z3.Not(dom), *(v.z3() == v.value(v.initial) for v in app.state.values()))
    if s.check() == z3.sat:
        r.invalid.append("(initial state)")
    for a in moves:
        g = app.z3(a.guard)
        s = _solver(app)
        s.add(g)
        if s.check() == z3.unsat:
            r.dead.append(a.id)
            continue
        s.add(z3.Not(app.post(a, dom)))
        if s.check() == z3.sat:
            r.invalid.append(a.id)
    if r.invalid:
        return r        # the state space is not closed, further proofs would be meaningless

    region = trap_region(app, moves)
    s = _solver(app)
    s.add(region)
    if s.check() == z3.sat:
        hit = path_to(app, region, moves, bound)
        if hit:
            missing = []
            for a in app.actions.values():
                if a.id not in kept and a.effects:
                    s = _solver(app)
                    s.add(region, app.z3(a.guard))
                    if s.check() == z3.sat:
                        missing.append(a.id)
            r.traps.append(Trap(*hit, missing))
        else:
            r.complete = False
    return r
