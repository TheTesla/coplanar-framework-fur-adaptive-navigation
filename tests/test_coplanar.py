import copy
import json
from pathlib import Path

import pytest

from coplanar import (Infeasible, Session, SpecError, app_from_dict, bundle, design, devices_from_dict, load_app,
                      load_devices, verify, why_not)
from coplanar.behavior import contexts, exclusive
from coplanar.expr import evaluate, parse

APPS = Path(__file__).parent.parent / "apps"
BASE = {
    "id": "t",
    "state": {"mode": {"enum": ["edit", "show"]}, "n": {"int": [0, 2]}},
    "home": "mode == 'edit'",
    "canvas": {"min": [50, 50]},
    "actions": {
        "start": {"when": "mode == 'edit'", "then": {"mode": "show"}, "importance": "essential"},
        "end": {"when": "mode == 'show'", "then": {"mode": "edit"}, "weight": 1},
        "fwd": {"when": "mode == 'show'", "gestures": {"left": 1.0}, "inverse": "rew", "weight": 50},
        "rew": {"when": "mode == 'show'", "gestures": {"right": 1.0}, "inverse": "fwd", "weight": 20},
        "next": {"when": "mode == 'edit'", "gestures": {"left": 1.0}, "weight": 30},
        "kill": {"when": "mode == 'edit'", "gestures": {"tap": 1.0}, "danger": True, "weight": 90},
    },
}
DEV = {"d": {"width": 200, "height": 300, "slot": 50, "inputs": ["touch"],
             "regions": {"bottom": {"rows": 1, "cost": 600}}, "menu": {"cost": 1900, "max": 20},
             "gestures": {"left": {"cost": 300, "opposite": "right"}, "right": {"cost": 300, "opposite": "left"},
                          "tap": {"cost": 300}}}}


def make(app=None, dev=None):
    a, d = copy.deepcopy(BASE), copy.deepcopy(DEV)
    if app:
        app(a)
    if dev:
        dev(d["d"])
    return app_from_dict(a), devices_from_dict(d)["d"]


def test_expression_language():
    e = {"a": 2, "m": "x", "b": True}
    assert evaluate(parse("1 < a <= 2 and m in ('x', 'y') and implies(b, a == 1 + 1)"), e)
    assert not evaluate(parse("m not in ('x', 'y') or not b"), e)
    for bad in ("__import__('os')", "a.b", "[x for x in y]", "a ="):
        with pytest.raises(SpecError):
            evaluate(parse(bad), e)


@pytest.mark.parametrize("change, message", [
    (lambda a: a["actions"]["end"].update(when="mode == 'shwo'"), "shwo"),
    (lambda a: a["actions"]["end"].update(wehn="x"), "wehn"),
    (lambda a: a["actions"]["end"].update(when="mode < 'show'"), "enum"),
    (lambda a: a["actions"]["end"].update(then={"mode": "nope"}), "nope"),
    (lambda a: a["actions"]["end"].update(inverse="ghost"), "ghost"),
    (lambda a: a["actions"]["end"].update(when="n"), "true/false"),
])
def test_mistakes_in_the_spec_are_named(change, message):
    with pytest.raises(SpecError, match=message):
        make(change)


def test_broken_yaml_is_a_spec_error(tmp_path):
    f = tmp_path / "a.yaml"
    f.write_text("actions:\n  a: {when: x in ('b', 'c'), label: d}\n")
    with pytest.raises(SpecError, match="a.yaml"):
        load_app(f)


def test_exclusive_guards_and_contexts():
    app, _ = make()
    g = {i: a.guard for i, a in app.actions.items()}
    assert exclusive(app, g["next"], g["fwd"]) and not exclusive(app, g["rew"], g["fwd"])
    assert set(contexts(app, g)) == {frozenset({"start", "next", "kill"}), frozenset({"end", "fwd", "rew"})}


def test_same_gesture_is_reused_only_across_exclusive_situations():
    plan = design(*make())
    assert "gesture:left" in plan.channels("fwd") and "gesture:left" in plan.channels("next")
    assert "gesture:right" in plan.channels("rew")          # inverse uses the opposite direction
    clash = lambda a: a["actions"]["next"].update(when=True)
    plan = design(*make(clash))
    assert not {"gesture:left"} <= plan.channels("fwd") & plan.channels("next")


def test_gesture_safety():
    plan = design(*make())
    assert "gesture:tap" not in plan.channels("kill")
    for i, ch in plan.placements.items():
        kinds = {c["kind"] for c in ch}
        assert "gesture" not in kinds or kinds & {"bar", "menu"}
    reserved = lambda a: a.update(reserves=[{"gestures": ["left"], "when": "mode == 'edit'"}])
    plan = design(*make(reserved))
    assert "gesture:left" not in plan.channels("next") and "gesture:left" in plan.channels("fwd")


def test_inverse_pair_counts_once_against_the_gesture_budget():
    one = design(*make(None, lambda d: d.update(gesture_budget=1)))
    assert "gesture:left" in one.channels("fwd") and "gesture:right" in one.channels("rew")
    none = design(*make(None, lambda d: d.update(gesture_budget=0)))
    assert not any(c["kind"] == "gesture" for cs in none.placements.values() for c in cs)


def test_capacity_holds_in_every_context():
    app, dev = make()
    plan = design(app, dev)
    for ctx in plan.contexts:
        assert len([i for i in plan.bars["bottom"]["actions"] if i in ctx or i == "__menu__"]) <= 4


def test_contradiction_yields_minimal_core():
    def crowd(d):
        d.update(width=50, menu=None)
    app = lambda a: a["actions"]["next"].update(importance="essential")
    with pytest.raises(Infeasible) as e:
        design(*make(app, crowd))
    assert "capacity:bottom" in e.value.core
    # Several minimal cores exist: any two controls needed at the same time suffice.
    demands = {c.split(":")[1] for c in e.value.core if c.startswith(("essential:", "reachable:"))}
    assert len(demands) == 2
    assert demands <= {"start", "next", "kill"} or demands <= {"end", "fwd", "rew"}


def test_trap_is_found_and_repaired():
    app, _ = make()
    r = verify(app, set(app.actions) - {"end"})
    assert r.traps[0].trace == ["start"] and r.traps[0].escapes == ["end"]
    # One slot, no menu, everything may be dropped: cost alone would drop "end".
    tight = lambda d: d.update(width=50, menu=None, gestures={}, may_omit=["normal", "optional"])
    plan = design(*make(None, tight))
    assert "end" in plan.placements and plan.learned == ["escape:end"]


def test_model_errors_are_reported_before_planning():
    app, dev = make(lambda a: a["actions"].update(inc={"then": {"n": "n + 1"}}))
    assert verify(app).invalid == ["inc"]
    with pytest.raises(SpecError, match="inc"):
        design(app, dev)
    app, _ = make(lambda a: a["actions"].update(never={"when": "n > 2"}))
    assert verify(app).dead == ["never"]


def test_rules_hard_soft_and_unknown():
    rule = lambda **r: lambda a: a.update(rules=[{"id": "r", **r}])
    assert "bar:bottom" in design(*make(rule(expr="button(end)"))).channels("end")
    assert "bar:bottom" not in design(*make(rule(expr="button(end)", when="width > 500"))).channels("end")
    assert design(*make(rule(expr="count(bar) <= 2"))).bars["bottom"]["actions"].__len__() <= 3
    for bad in ("button(ghost)", "on(end, wiggle)", "foo(end)", "count(bars) < 3"):
        with pytest.raises(SpecError):
            design(*make(rule(expr=bad)))


def test_pane_is_docked_or_gets_an_opener():
    pane = lambda a: a.update(panes={"p": {"weight": 40, "variants": {"full": {"edge": "right", "size": 100}}}})
    wide = design(*make(pane, lambda d: d.update(width=1200)))
    narrow = design(*make(pane, lambda d: d.update(width=120)))
    assert wide.panes["p"] == "full" and narrow.panes["p"] == "sheet"
    assert {c["kind"] for c in narrow.placements["open_p"]} & {"bar", "menu"}


def test_side_bar_leaves_room_for_docked_panes():
    pane = lambda a: a.update(panes={"p": {"weight": 100, "variants": {"strip": {"edge": "bottom", "size": 120}}}})
    app, dev = make(pane, lambda d: d.update(regions={"left": {"rows": 1, "cost": 600}}, clutter=1, menu=None))
    plan = design(app, dev, force="docked(open_p)")
    for ctx in plan.contexts:
        assert sum(i in ctx for i in plan.bars["left"]["actions"]) * dev.slot + 120 <= dev.height
    with pytest.raises(Infeasible):         # three controls of 50 px and 160 px of pane do not fit into 300 px
        tall = lambda a: a.update(panes={"p": {"variants": {"strip": {"edge": "bottom", "size": 160}}}})
        design(*make(tall, lambda d: d.update(regions={"left": {"rows": 1, "cost": 600}}, menu=None, gestures={})),
               force="docked(open_p)")


def test_previous_plan_keeps_positions():
    two = lambda d: d["regions"].update(top={"rows": 1, "cost": 600})
    app, dev = make(None, two)
    first = design(app, dev)
    swapped = copy.deepcopy(first)
    for ch in swapped.placements.values():
        for c in ch:
            if c["kind"] == "bar":
                c["region"] = {"top": "bottom", "bottom": "top"}[c["region"]]
    again = design(app, dev, previous=swapped)
    bars = lambda p: {i: c["region"] for i, cs in p.placements.items() for c in cs if c["kind"] == "bar"}
    assert bars(again) == bars(swapped)


def test_why_not():
    app, dev = make()
    plan = design(app, dev)
    no = why_not(app, dev, plan, "gesture(kill)")
    assert not no.possible and "no-accident:kill" in no.core
    never = why_not(app, dev, plan, "gesture(start)")
    assert not never.possible and "vorgesehen" in never.text
    yes = why_not(app, dev, plan, "not button(kill)")
    assert yes.possible and yes.plan.cost > plan.cost and "kill" in yes.text


def test_session_resolves_input_by_situation():
    app, dev = make()
    data = json.loads(json.dumps(bundle(app, dev, design(app, dev))))
    sent = []
    s = Session(data, lambda a, native: sent.append(a))
    assert s.trigger("gesture", "left") == "next"
    assert s.run("start") and s.trigger("gesture", "left") == "fwd"
    assert not s.run("start") and s.trigger("gesture", "tap") is None
    s.sync(mode="edit")
    assert s.trigger("gesture", "left") == "next"
    assert sent == ["next", "start", "fwd", "next"]
    with pytest.raises(ValueError):
        s.sync(mode="nope")


@pytest.mark.parametrize("name", ["impress", "inkscape", "qucs-s"])
def test_example_models_are_sound(name):
    assert verify(load_app(APPS / f"{name}.yaml")).ok


@pytest.mark.parametrize("name", ["impress", "inkscape", "qucs-s"])
def test_examples_on_desktop_and_phone(name):
    app, devs = load_app(APPS / f"{name}.yaml"), load_devices()
    desk, phone = design(app, devs["desktop"]), design(app, devs["phone"], timeout=6)
    n = lambda p: max(sum(i in ctx for b in p.bars.values() for i in b["actions"]) for ctx in p.contexts)
    assert n(phone) <= 14 < n(desk)
    assert any(c["kind"] == "gesture" for cs in phone.placements.values() for c in cs)
    assert not verify(app, phone.placements).traps


def test_watch_remote_control_can_be_left_and_inkscape_is_refused():
    devs = load_devices()
    plan = design(load_app(APPS / "impress.yaml"), devs["watch"])
    assert "end_show" in plan.placements and "gesture:swipe_left" in plan.channels("next_step")
    with pytest.raises(Infeasible):
        design(load_app(APPS / "inkscape.yaml"), devs["watch"])
