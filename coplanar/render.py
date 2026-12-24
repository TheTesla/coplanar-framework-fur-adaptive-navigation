"""Write bundles into one self-contained HTML file that behaves like the planned UI."""
from __future__ import annotations

import json
from importlib import resources


def html(entries: list[dict]) -> str:
    """entries: bundles, or {"app", "device", "infeasible": [reasons]}; optional key "answers"."""
    text = resources.files("coplanar").joinpath("data/viewer.html").read_text(encoding="utf-8")
    # "</script>" or "<!--" inside a label must not end the script element.
    data = json.dumps(entries, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    return text.replace("/*DATA*/[]", data, 1)
