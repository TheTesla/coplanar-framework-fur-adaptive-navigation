"""Everything needed while the application runs.  Does not call the solver.

`bundle` is the exchange format: plain JSON that a C++/Qt, GTK, UNO or web
front end can load.  `Session` is the reference interpreter for it.
"""
from __future__ import annotations

from typing import Any, Callable

from .expr import evaluate
from .model import App, Device
from .solver import Plan

FORMAT = 1


def bundle(app: App, dev: Device, plan: Plan) -> dict[str, Any]:
    def act(a):
        return {"label": a.label, "icon": a.icon, "group": a.group, "native": a.native, "danger": a.danger,
                "when": a.guard, "then": a.effects, "pane": a.pane, "weight": a.weight}
    return {
        "format": FORMAT,
        "app": {"id": app.id, "label": app.label},
        "device": {"id": dev.id, "label": dev.label, "width": dev.width, "height": dev.height, "slot": dev.slot},
        "state": {n: {"kind": v.kind, "domain": list(v.domain), "initial": v.initial} for n, v in app.state.items()},
        "actions": {i: act(a) for i, a in app.actions.items() if i in plan.placements},
        "events": {i: act(a) for i, a in app.events.items()},
        "panes": {p.id: {"label": p.label, "when": p.guard, "variant": plan.panes[p.id],
                         **next(({"edge": v.edge, "size": v.size} for v in p.variants if v.id == plan.panes[p.id]), {})}
                  for p in app.panes.values()},
        "plan": plan.to_dict(),
    }


class Session:
    """Turns raw input (a gesture, a key, a button) into the native command that is valid right now."""

    def __init__(self, data: dict[str, Any], on_command: Callable[[str, str | None], None] | None = None):
        if data.get("format") != FORMAT:
            raise ValueError(f"unsupported bundle format {data.get('format')!r}")
        self.data, self.on_command = data, on_command
        self.state = {n: v["initial"] for n, v in data["state"].items()}

    def enabled(self, action: str) -> bool:
        a = self.data["actions"].get(action) or self.data["events"].get(action)
        return bool(a) and bool(evaluate(a["when"], self.state))

    def visible(self, region: str) -> list[str]:
        bar = self.data["plan"]["bars"].get(region, {"actions": []})
        return [i for i in bar["actions"] if i == "__menu__" or self.enabled(i)]

    def menu(self) -> list[str]:
        return [i for i in self.data["plan"]["menu"] if self.enabled(i)]

    def resolve(self, kind: str, value: str) -> str | None:
        """kind: gesture | shortcut | alternate (value = host button)."""
        key = {"gesture": "gesture", "shortcut": "keys", "alternate": "host"}[kind]
        for i, chans in self.data["plan"]["placements"].items():
            if any(c["kind"] == kind and c[key] == value for c in chans) and self.enabled(i):
                return i
        return None

    def run(self, action: str) -> bool:
        if not self.enabled(action):
            return False
        a = self.data["actions"].get(action) or self.data["events"][action]
        self.state.update({n: evaluate(e, self.state) for n, e in a["then"].items()})
        if self.on_command and action in self.data["actions"]:
            self.on_command(action, a["native"])
        return True

    def trigger(self, kind: str, value: str) -> str | None:
        action = self.resolve(kind, value)
        return action if action and self.run(action) else None

    def sync(self, **state: Any) -> None:
        """Report what really happened in the application (selection, mode, ...)."""
        for n, v in state.items():
            spec = self.data["state"].get(n)
            if spec is None:
                raise KeyError(n)
            ok = (v in spec["domain"] if spec["kind"] == "enum" else isinstance(v, bool) if spec["kind"] == "bool"
                  else spec["domain"][0] <= v <= spec["domain"][1])
            if not ok:
                raise ValueError(f"{n}={v!r} is outside the declared domain")
        self.state.update(state)
