// Reference runtime for COPLANAR bundles in the browser (same semantics as coplanar/runtime.py).
class CoplanarSession {
  constructor(bundle, onCommand) {
    if (bundle.format !== 1) throw new Error('unsupported bundle format ' + bundle.format);
    this.data = bundle; this.onCommand = onCommand;
    this.state = Object.fromEntries(Object.entries(bundle.state).map(([k, v]) => [k, v.initial]));
  }
  static eval(node, env) {
    const [op, ...a] = node, v = i => CoplanarSession.eval(a[i], env);
    switch (op) {
      case 'lit': return a[0];
      case 'var': if (!(a[0] in env)) throw new Error('unknown name ' + a[0]); return env[a[0]];
      case 'and': return a.every((_, i) => v(i));
      case 'or': return a.some((_, i) => v(i));
      case 'not': return !v(0);
      case 'call': if (a[0] === 'implies') return !v(1) || !!v(2); break;
      case '==': return v(0) === v(1);
      case '!=': return v(0) !== v(1);
      case '<': return v(0) < v(1);
      case '<=': return v(0) <= v(1);
      case '>': return v(0) > v(1);
      case '>=': return v(0) >= v(1);
      case '+': return v(0) + v(1);
      case '-': return v(0) - v(1);
    }
    throw new Error('unknown operator ' + op);
  }
  action(id) { return this.data.actions[id] || this.data.events[id]; }
  enabled(id) { const a = this.action(id); return !!a && !!CoplanarSession.eval(a.when, this.state); }
  visible(region) {
    const b = this.data.plan.bars[region];
    return b ? b.actions.filter(i => i === '__menu__' || this.enabled(i)) : [];
  }
  menu() { return this.data.plan.menu.filter(i => this.enabled(i)); }
  panes(edge) {
    return Object.entries(this.data.panes)
      .filter(([, p]) => p.edge === edge && CoplanarSession.eval(p.when, this.state)).map(([id, p]) => ({id, ...p}));
  }
  resolve(kind, value) {
    const key = {gesture: 'gesture', shortcut: 'keys', alternate: 'host'}[kind];
    return Object.keys(this.data.plan.placements).find(i =>
      this.data.plan.placements[i].some(c => c.kind === kind && c[key] === value) && this.enabled(i)) || null;
  }
  run(id) {
    if (!this.enabled(id)) return false;
    const a = this.action(id), next = {...this.state};
    for (const k in a.then) next[k] = CoplanarSession.eval(a.then[k], this.state);
    this.state = next;
    if (this.onCommand && this.data.actions[id]) this.onCommand(id, a.native);
    return true;
  }
  trigger(kind, value) { const id = this.resolve(kind, value); return id && this.run(id) ? id : null; }
  sync(state) {
    for (const [k, v] of Object.entries(state)) {
      const s = this.data.state[k];
      const ok = s && (s.kind === 'enum' ? s.domain.includes(v) : s.kind === 'bool' ? typeof v === 'boolean'
        : v >= s.domain[0] && v <= s.domain[1]);
      if (!ok) throw new Error(`${k}=${v} is outside the declared domain`);
    }
    Object.assign(this.state, state);
  }
}
if (typeof module !== 'undefined') module.exports = {CoplanarSession};
