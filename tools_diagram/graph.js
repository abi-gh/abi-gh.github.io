const NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

export function uid(prefix) {
  return prefix + '-' + Math.random().toString(36).slice(2, 10);
}

export function wrapLabel(name, max = 12) {
  const words = String(name).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= max) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

export function textColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#1d1d1f' : '#ffffff';
}

export class Graph {
  constructor(svg, opts = {}) {
    this.svg = svg;
    this.opts = {
      editable: false,
      snap: 0,
      onSelect: () => {},
      onHover: () => {},
      onMoveStart: () => {},
      onMoveEnd: () => {},
      onConnect: () => {},
      ...opts
    };
    this.view = { x: 0, y: 0, k: 1 };
    this.data = { categories: [], edgeTypes: [], nodes: [], edges: [] };
    this.selection = null;
    this.hover = null;
    this.hiddenCats = new Set();
    this.mode = 'select';
    this.connectFrom = null;
    this.search = '';
    this.root = el('g', {}, svg);
    this.gEdges = el('g', { class: 'g-edges' }, this.root);
    this.gNodes = el('g', { class: 'g-nodes' }, this.root);
    this._bind();
  }

  setData(d) {
    this.data = d;
    if (this.selection) {
      const list = this.selection.kind === 'node' ? d.nodes : d.edges;
      if (!list.some((x) => x.id === this.selection.id)) this.selection = null;
    }
    this.render();
  }

  category(id) { return this.data.categories.find((c) => c.id === id); }
  edgeType(id) { return this.data.edgeTypes.find((t) => t.id === id) || this.data.edgeTypes[0] || { color: '#888888', dashed: false, width: 1.5 }; }
  node(id) { return this.data.nodes.find((n) => n.id === id); }
  nodeColor(n) { return n.color || this.category(n.category)?.color || '#888888'; }
  isVisible(n) { return !!n && !this.hiddenCats.has(n.category); }

  neighbors(id) {
    const s = new Set();
    for (const e of this.data.edges) {
      if (e.source === id) s.add(e.target);
      if (e.target === id) s.add(e.source);
    }
    return s;
  }

  render() {
    this.gEdges.replaceChildren();
    this.gNodes.replaceChildren();
    this.edgeEls = new Map();
    this.nodeEls = new Map();

    for (const e of this.data.edges) {
      const a = this.node(e.source), b = this.node(e.target);
      if (!this.isVisible(a) || !this.isVisible(b)) continue;
      const t = this.edgeType(e.type);
      const g = el('g', { class: 'edge', 'data-edge': e.id }, this.gEdges);
      el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'edge-hit' }, g);
      el('line', {
        x1: a.x, y1: a.y, x2: b.x, y2: b.y,
        class: 'edge-line',
        stroke: e.color || t.color,
        'stroke-width': t.width || 1.5,
        'stroke-dasharray': t.dashed ? '8 6' : 'none'
      }, g);
      if (e.label) {
        const tx = el('text', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 6, class: 'edge-label', 'text-anchor': 'middle' }, g);
        tx.textContent = e.label;
      }
      this.edgeEls.set(e.id, g);
    }

    for (const n of this.data.nodes) {
      if (!this.isVisible(n)) continue;
      const r = n.size || 42;
      const fill = this.nodeColor(n);
      const g = el('g', {
        class: 'node' + (n.emphasis ? ' emph' : ''),
        'data-node': n.id,
        transform: `translate(${n.x},${n.y})`
      }, this.gNodes);
      el('circle', { r, fill, class: 'node-circle' }, g);
      const lines = wrapLabel(n.name, Math.max(8, Math.round(r / 3.4)));
      const lh = 14;
      const y0 = -((lines.length - 1) * lh) / 2;
      lines.forEach((ln, i) => {
        const t = el('text', {
          y: y0 + i * lh,
          class: 'node-label',
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          fill: textColor(fill)
        }, g);
        t.textContent = ln;
      });
      this.nodeEls.set(n.id, g);
    }
    this.applyHighlight();
  }

  applyHighlight() {
    if (!this.nodeEls) return;
    const sel = this.selection;
    let focusNodes = null, focusEdges = null;
    const fid = this.hover || (sel?.kind === 'node' ? sel.id : null);
    if (fid) {
      focusNodes = this.neighbors(fid);
      focusNodes.add(fid);
      focusEdges = new Set(this.data.edges.filter((e) => e.source === fid || e.target === fid).map((e) => e.id));
    } else if (sel?.kind === 'edge') {
      const e = this.data.edges.find((x) => x.id === sel.id);
      if (e) {
        focusNodes = new Set([e.source, e.target]);
        focusEdges = new Set([e.id]);
      }
    }
    const q = this.search.trim().toLowerCase();
    for (const [id, g] of this.nodeEls) {
      const n = this.node(id);
      const match = !!q && n.name.toLowerCase().includes(q);
      g.classList.toggle('dim', focusNodes ? !focusNodes.has(id) : (!!q && !match));
      g.classList.toggle('selected', sel?.kind === 'node' && sel.id === id);
      g.classList.toggle('connect-from', this.connectFrom === id);
      g.classList.toggle('match', match);
    }
    for (const [id, g] of this.edgeEls) {
      g.classList.toggle('dim', focusEdges ? !focusEdges.has(id) : !!q);
      g.classList.toggle('on', !!focusEdges && focusEdges.has(id));
      g.classList.toggle('selected', sel?.kind === 'edge' && sel.id === id);
    }
  }

  select(s, notify = true) {
    this.selection = s;
    this.applyHighlight();
    if (notify) this.opts.onSelect(s);
  }

  setMode(m) {
    this.mode = m;
    this.connectFrom = null;
    this.svg.classList.toggle('connecting', m === 'connect');
    this.applyHighlight();
  }

  setSearch(q) {
    this.search = q;
    this.applyHighlight();
  }

  toggleCategory(id) {
    if (this.hiddenCats.has(id)) this.hiddenCats.delete(id);
    else this.hiddenCats.add(id);
    this.render();
  }

  _apply() {
    this.root.setAttribute('transform', `translate(${this.view.x},${this.view.y}) scale(${this.view.k})`);
  }

  toWorld(cx, cy) {
    const r = this.svg.getBoundingClientRect();
    return { x: (cx - r.left - this.view.x) / this.view.k, y: (cy - r.top - this.view.y) / this.view.k };
  }

  center() {
    const r = this.svg.getBoundingClientRect();
    return this.toWorld(r.left + r.width / 2, r.top + r.height / 2);
  }

  fit(pad = 50) {
    const ns = this.data.nodes.filter((n) => this.isVisible(n));
    const r = this.svg.getBoundingClientRect();
    if (!ns.length || !r.width || !r.height) {
      this.view = { x: r.width / 2 || 0, y: r.height / 2 || 0, k: 1 };
      this._apply();
      return;
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of ns) {
      const s = n.size || 42;
      x0 = Math.min(x0, n.x - s); y0 = Math.min(y0, n.y - s);
      x1 = Math.max(x1, n.x + s); y1 = Math.max(y1, n.y + s);
    }
    const k = Math.min((r.width - pad * 2) / (x1 - x0), (r.height - pad * 2) / (y1 - y0), 1.6);
    this.view = { k, x: (r.width - (x1 - x0) * k) / 2 - x0 * k, y: (r.height - (y1 - y0) * k) / 2 - y0 * k };
    this._apply();
  }

  focusNode(id) {
    const n = this.node(id);
    if (!n) return;
    const r = this.svg.getBoundingClientRect();
    this.view.x = r.width / 2 - n.x * this.view.k;
    this.view.y = r.height / 2 - n.y * this.view.k;
    this._apply();
  }

  zoomBy(f, cx, cy) {
    const r = this.svg.getBoundingClientRect();
    if (cx == null) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
    const p = this.toWorld(cx, cy);
    const k = Math.min(4, Math.max(0.15, this.view.k * f));
    this.view.k = k;
    this.view.x = cx - r.left - p.x * k;
    this.view.y = cy - r.top - p.y * k;
    this._apply();
  }

  _bind() {
    const svg = this.svg;
    let drag = null;

    svg.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      this.zoomBy(Math.exp(-ev.deltaY * 0.0015), ev.clientX, ev.clientY);
    }, { passive: false });

    svg.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const ng = ev.target.closest('[data-node]');
      const eg = ev.target.closest('[data-edge]');
      drag = {
        sx: ev.clientX, sy: ev.clientY, moved: false, started: false,
        node: ng?.dataset.node || null, edge: eg?.dataset.edge || null,
        vx: this.view.x, vy: this.view.y
      };
      if (drag.node && this.opts.editable && this.mode === 'select') {
        const n = this.node(drag.node);
        const w = this.toWorld(ev.clientX, ev.clientY);
        drag.off = { x: n.x - w.x, y: n.y - w.y };
      }
      svg.setPointerCapture(ev.pointerId);
    });

    svg.addEventListener('pointermove', (ev) => {
      if (!drag) {
        const ng = ev.target.closest ? ev.target.closest('[data-node]') : null;
        const h = ng ? ng.dataset.node : null;
        if (h !== this.hover && ev.pointerType === 'mouse') {
          this.hover = h;
          this.applyHighlight();
          this.opts.onHover(h);
        }
        return;
      }
      const dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      if (!drag.moved) {
        drag.moved = true;
        this.hover = null;
      }
      if (drag.off) {
        const n = this.node(drag.node);
        if (!drag.started) {
          drag.started = true;
          this.opts.onMoveStart(n);
        }
        const w = this.toWorld(ev.clientX, ev.clientY);
        let x = w.x + drag.off.x, y = w.y + drag.off.y;
        const s = this.opts.snap;
        if (s) { x = Math.round(x / s) * s; y = Math.round(y / s) * s; }
        n.x = Math.round(x);
        n.y = Math.round(y);
        this.render();
      } else {
        this.view.x = drag.vx + dx;
        this.view.y = drag.vy + dy;
        this._apply();
        svg.classList.add('panning');
      }
    });

    svg.addEventListener('pointerup', () => {
      if (!drag) return;
      const d = drag;
      drag = null;
      svg.classList.remove('panning');
      if (d.moved) {
        if (d.started) this.opts.onMoveEnd(this.node(d.node));
        return;
      }
      if (d.node) {
        if (this.mode === 'connect') {
          if (!this.connectFrom) {
            this.connectFrom = d.node;
            this.applyHighlight();
          } else if (this.connectFrom !== d.node) {
            const a = this.connectFrom;
            this.connectFrom = null;
            this.opts.onConnect(a, d.node);
          }
          return;
        }
        this.select({ kind: 'node', id: d.node });
      } else if (d.edge) {
        this.select({ kind: 'edge', id: d.edge });
      } else {
        this.connectFrom = null;
        this.select(null);
      }
    });

    svg.addEventListener('pointercancel', () => { drag = null; });
    svg.addEventListener('pointerleave', () => {
      if (!drag && this.hover) {
        this.hover = null;
        this.applyHighlight();
        this.opts.onHover(null);
      }
    });
  }
}
