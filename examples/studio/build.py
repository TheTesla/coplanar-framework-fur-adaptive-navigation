"""Compute the four plans and pack everything into one HTML file.  Usage: python build.py [output]"""
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from coplanar import bundle, design, load_app, load_devices

HERE = Path(__file__).parent
PARTS = ("icons.js", "model.js", "sim.js", "qucs-pins.js", "import.js", "draw.js", "samples.js")


def plan(dev_id):
    app, dev = load_app(HERE / "studio.yaml"), load_devices(HERE / "devices.yaml")[dev_id]
    data = bundle(app, dev, design(app, dev))
    data["plan"].pop("contexts")          # only needed for analysis
    return data


def main(out):
    with ProcessPoolExecutor(4) as pool:
        plans = list(pool.map(plan, load_devices(HERE / "devices.yaml")))
    src = {n: (HERE / "src" / n).read_text(encoding="utf-8") for n in
           ("index.html", "style.css", *PARTS, "app.js")}
    runtime = (HERE.parent.parent / "coplanar/data/coplanar.js").read_text(encoding="utf-8")
    data = json.dumps(plans, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    script = "\n".join([runtime, *(src[n] for n in PARTS),
                        src["app.js"].replace("/*PLANS*/[]", data, 1)])
    html = src["index.html"].replace("/*STYLE*/", src["style.css"]).replace("/*SCRIPT*/", script)
    Path(out).write_text(html, encoding="utf-8")
    print(f"{out}: {len(html) // 1024} KB, plans: {', '.join(p['device']['id'] for p in plans)}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else HERE / "studio.html")
