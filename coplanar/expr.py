"""Small, side-effect-free expression language shared by guards, effects and rules.

One source text is parsed into a JSON-serialisable tree.  The tree is interpreted
three ways: by z3 (reasoning), by Python (runtime) and by the few lines of
JavaScript in the HTML renderer.  Nothing is ever passed to eval().
"""
from __future__ import annotations

import ast
from typing import Any, Callable, Mapping

import z3

Node = list  # ["op", ...]; leaves are ["var", name] and ["lit", value]


class SpecError(ValueError):
    """The specification itself is wrong (typo, unknown name, bad type)."""


_CMP = {ast.Eq: "==", ast.NotEq: "!=", ast.Lt: "<", ast.LtE: "<=", ast.Gt: ">", ast.GtE: ">="}
_BIN = {ast.Add: "+", ast.Sub: "-"}


def parse(src: str | bool | int) -> Node:
    if isinstance(src, (bool, int)):
        return ["lit", src]
    try:
        tree = ast.parse(src.strip(), mode="eval").body
    except SyntaxError as e:
        raise SpecError(f"cannot parse expression {src!r}: {e.msg}") from None

    def go(n: ast.AST) -> Node:
        if isinstance(n, ast.BoolOp):
            return ["and" if isinstance(n.op, ast.And) else "or", *map(go, n.values)]
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.Not):
            return ["not", go(n.operand)]
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.USub):
            return ["-", ["lit", 0], go(n.operand)]
        if isinstance(n, ast.BinOp) and type(n.op) in _BIN:
            return [_BIN[type(n.op)], go(n.left), go(n.right)]
        if isinstance(n, ast.Compare):
            parts, left = [], n.left
            for op, right in zip(n.ops, n.comparators):
                if isinstance(op, (ast.In, ast.NotIn)) and isinstance(right, (ast.Tuple, ast.List)):
                    alt = ["or", *(["==", go(left), go(e)] for e in right.elts)]
                    parts.append(alt if isinstance(op, ast.In) else ["not", alt])
                elif type(op) in _CMP:
                    parts.append([_CMP[type(op)], go(left), go(right)])
                else:
                    raise SpecError(f"unsupported comparison in {src!r}")
                left = right
            return parts[0] if len(parts) == 1 else ["and", *parts]
        if isinstance(n, ast.Name):
            if n.id in ("true", "false"):
                return ["lit", n.id == "true"]
            return ["var", n.id]
        if isinstance(n, ast.Constant) and isinstance(n.value, (bool, int, str)):
            return ["lit", n.value]
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and not n.keywords:
            return ["call", n.func.id, *map(go, n.args)]
        raise SpecError(f"unsupported syntax in expression {src!r}")

    return go(tree)


def evaluate(node: Node, env: Mapping[str, Any]) -> Any:
    op, *a = node
    if op == "lit":
        return a[0]
    if op == "var":
        if a[0] not in env:
            raise SpecError(f"unknown name {a[0]!r}")
        return env[a[0]]
    if op == "and":
        return all(evaluate(x, env) for x in a)
    if op == "or":
        return any(evaluate(x, env) for x in a)
    if op == "not":
        return not evaluate(a[0], env)
    if op == "call":
        if a[0] == "implies" and len(a) == 3:
            return not evaluate(a[1], env) or bool(evaluate(a[2], env))
        raise SpecError(f"unknown function {a[0]!r}")
    x, y = evaluate(a[0], env), evaluate(a[1], env)
    return {"==": lambda: x == y, "!=": lambda: x != y, "<": lambda: x < y, "<=": lambda: x <= y,
            ">": lambda: x > y, ">=": lambda: x >= y, "+": lambda: x + y, "-": lambda: x - y}[op]()


def to_z3(node: Node, var: Callable[[str], Any], enum_of: Callable[[str], list | None],
          call: Callable[[str, list[Node]], Any] | None = None) -> Any:
    """Translate to z3.  Enum values become their index in the declared domain."""

    def go(n: Node, domain: list | None = None) -> Any:
        op, *a = n
        if op == "lit":
            v = a[0]
            if isinstance(v, str):
                if domain is None:
                    raise SpecError(f"text {v!r} is only allowed when compared with an enum")
                if v not in domain:
                    raise SpecError(f"{v!r} is not one of {domain}")
                return z3.IntVal(domain.index(v))
            return z3.BoolVal(v) if isinstance(v, bool) else z3.IntVal(v)
        if op == "var":
            return var(a[0])
        if op in ("and", "or"):
            return (z3.And if op == "and" else z3.Or)(*map(go, a))
        if op == "not":
            return z3.Not(go(a[0]))
        if op == "call":
            if a[0] == "implies" and len(a) == 3:
                return z3.Implies(go(a[1]), go(a[2]))
            if call:
                return call(a[0], a[1:])
            raise SpecError(f"unknown function {a[0]!r}")
        doms = [enum_of(x[1]) if x[0] == "var" else None for x in a]
        dom = doms[0] or doms[1]
        if dom and op not in ("==", "!="):
            raise SpecError(f"enums can only be compared with == and !=, not {op!r}")
        if dom and any(d is None and x[0] != "lit" for d, x in zip(doms, a)):
            raise SpecError("an enum can only be compared with one of its values")
        if dom and any(x[0] == "lit" and not isinstance(x[1], str) for x in a):
            raise SpecError(f"expected one of {dom}")
        if all(doms) and doms[0] != doms[1]:
            raise SpecError("enums with different domains cannot be compared")
        x, y = go(a[0], dom), go(a[1], dom)
        return {"==": lambda: x == y, "!=": lambda: x != y, "<": lambda: x < y, "<=": lambda: x <= y,
                ">": lambda: x > y, ">=": lambda: x >= y, "+": lambda: x + y, "-": lambda: x - y}[op]()

    try:
        return go(node)
    except z3.Z3Exception as e:
        raise SpecError(f"type error in expression: {e}") from None
