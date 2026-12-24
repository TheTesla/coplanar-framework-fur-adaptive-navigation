"""coplanar check|plan|why|demo"""
from __future__ import annotations

import argparse
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from .behavior import verify
from .expr import SpecError
from .model import load_app, load_devices
from .runtime import bundle
from .render import html
from .solver import Infeasible, Plan, describe, design, why_not


def _device(args):
    devs = load_devices(args.devices)
    if args.device not in devs:
        raise SpecError(f"unknown device {args.device!r}; known: {', '.join(devs)}")
    dev = devs[args.device]
    if args.size:
        try:
            w, h = map(int, args.size.lower().split("x"))
        except ValueError:
            raise SpecError("--size expects WIDTHxHEIGHT, e.g. 800x360") from None
        dev = dev.resized(w, h)
    return dev


def _entry(job):
    """One cell of the demo matrix; runs in its own process."""
    path, devices, dev_id, timeout, questions = job
    app, dev = load_app(path), load_devices(devices)[dev_id]
    try:
        plan = design(app, dev, timeout=timeout)
    except Infeasible as e:
        return {"app": {"id": app.id, "label": app.label}, "infeasible": e.reasons,
                "device": {"id": dev.id, "label": dev.label, "width": dev.width, "height": dev.height, "slot": dev.slot}}
    out = bundle(app, dev, plan)
    out["answers"] = [{"q": q, "a": why_not(app, dev, plan, q, timeout).text} for q in questions]
    return out


def _show(plan: Plan):
    print(f"{plan.app} / {plan.device}: Kosten {plan.cost}, "
          f"{'bewiesen optimal' if plan.optimal else 'beste gefundene Lösung (Optimalität nicht bewiesen)'}, {plan.seconds} s")
    for region, bar in plan.bars.items():
        print(f"  {region:<8}{' '.join(bar['actions'])}")
    for kind in ("gesture", "alternate"):
        items = [f"{describe(c).split(':')[1]}→{i}" for i, cs in plan.placements.items() for c in cs if c["kind"] == kind]
        if items:
            print(f"  {kind:<10}{', '.join(sorted(items))}")
    print(f"  panes     {', '.join(f'{k}={v}' for k, v in plan.panes.items())}")
    for name in ("menu", "omitted", "learned"):
        if getattr(plan, name):
            print(f"  {name:<10}{', '.join(getattr(plan, name))}")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="coplanar", description="Derive adaptive user interfaces from constraints.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check", help="verify the behaviour of an app model")
    c.add_argument("app")
    p = sub.add_parser("plan", help="compute a plan for one device")
    w = sub.add_parser("why", help='explain or test a wish, e.g. "button(save)"')
    for q in (p, w):
        q.add_argument("app")
        q.add_argument("device")
        q.add_argument("--size", help="override the screen size, WIDTHxHEIGHT")
    w.add_argument("question")
    p.add_argument("-o", "--output", help="write the JSON bundle here")
    p.add_argument("--previous", help="bundle to stay close to (stable layout)")
    d = sub.add_parser("demo", help="render several apps and devices into one HTML file")
    d.add_argument("apps", nargs="+")
    d.add_argument("-o", "--output", default="demo.html")
    d.add_argument("--ask", action="append", default=[], metavar="APP:DEVICE:QUESTION")
    for q in (p, w, d):
        q.add_argument("--devices", help="own device file (YAML)")
        q.add_argument("--timeout", type=float, default=20, help="seconds per optimisation (default 20)")
    args = ap.parse_args(argv)
    try:
        if args.cmd == "check":
            r = verify(load_app(args.app))
            print("ok: jede Aktion ist einmal möglich, keine Sackgassen" if r.ok else "\n".join(
                [f"nie möglich: {a}" for a in r.dead] + [f"verlässt den deklarierten Zustandsraum: {a}" for a in r.invalid] +
                [f"Sackgasse: {t}" for t in r.traps] +
                ([] if r.complete else ["unentschieden: Es gibt Sackgassen, aber keine wurde innerhalb der Suchtiefe erreicht"])))
            return 0 if r.ok else 1
        if args.cmd == "demo":
            ask = [q.split(":", 2) for q in args.ask]
            if any(len(q) != 3 for q in ask):
                raise SpecError("--ask expects APP:DEVICE:QUESTION")
            jobs = [(a, args.devices, dev, args.timeout, [q[2] for q in ask if q[:2] == [load_app(a).id, dev]])
                    for a in args.apps for dev in load_devices(args.devices)]
            with ProcessPoolExecutor(max_workers=min(len(jobs), os.cpu_count() or 1)) as pool:
                entries = list(pool.map(_entry, jobs))
            Path(args.output).write_text(html(entries), encoding="utf-8")
            print(f"{args.output}: {len(entries)} combinations")
            return 0
        app, dev = load_app(args.app), _device(args)
        if args.cmd == "why":
            print(why_not(app, dev, design(app, dev, timeout=args.timeout), args.question, args.timeout).text)
            return 0
        old = Plan(**json.loads(Path(args.previous).read_text(encoding="utf-8"))["plan"]) if args.previous else None
        plan = design(app, dev, previous=old, timeout=args.timeout)
        _show(plan)
        if args.output:
            Path(args.output).write_text(json.dumps(bundle(app, dev, plan), ensure_ascii=False, indent=1), encoding="utf-8")
        return 0
    except (Infeasible, SpecError, OSError) as e:
        print(f"coplanar: {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
