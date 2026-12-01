import { Graph, textColor } from './graph.js';

const $ = (s) => document.querySelector(s);

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return e;
}

let data = null;
const graph = new Graph($('#canvas'), { onSelect: showDetails });

function formatUpdated(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return 'Updated ' + d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function renderLegend() {
  const box = $('#legend');
  box.replaceChildren();
  box.append(h('h3', {}, 'Categories'));
  for (const c of data.categories) {
    const count = data.nodes.filter((n) => n.category === c.id).length;
    if (!count) continue;
    box.append(h('div', {
      class: 'item' + (graph.hiddenCats.has(c.id) ? ' off' : ''),
      title: 'Click to show or hide',
      onclick: () => { graph.toggleCategory(c.id); renderLegend(); }
    }, h('span', { class: 'swatch', style: { background: c.color } }), `${c.name} (${count})`));
  }
  const usedTypes = data.edgeTypes.filter((t) => data.edges.some((e) => e.type === t.id));
  if (usedTypes.length) {
    box.append(h('h3', {}, 'Connections'));
    for (const t of usedTypes) {
      box.append(h('div', { class: 'item static' },
        h('span', { class: 'linesample' + (t.dashed ? ' dashed' : ''), style: { borderTopColor: t.color } }), t.name));
    }
  }
}

function connectionsOf(id) {
  return data.edges
    .filter((e) => e.source === id || e.target === id)
    .map((e) => ({ e, other: graph.node(e.source === id ? e.target : e.source), type: graph.edgeType(e.type) }))
    .filter((x) => x.other)
    .sort((a, b) => a.other.name.localeCompare(b.other.name));
}

function safeUrl(u) {
  return /^https?:\/\//i.test(u || '') ? u : null;
}

function showDetails(sel) {
  const p = $('#details');
  p.replaceChildren();
  if (!sel) { p.classList.add('hidden'); return; }
  p.classList.remove('hidden');
  p.append(h('button', { class: 'close', title: 'Close', onclick: () => graph.select(null) }, '×'));

  if (sel.kind === 'node') {
    const n = graph.node(sel.id);
    if (!n) return;
    const cat = graph.category(n.category);
    const col = graph.nodeColor(n);
    p.append(h('h2', {}, n.name));
    if (cat) p.append(h('span', { class: 'pill', style: { background: col, color: textColor(col) } }, cat.name));
    if (n.description) p.append(h('p', {}, n.description));
    const url = safeUrl(n.url);
    if (url) p.append(h('p', {}, h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, 'Open link ↗')));
    const conns = connectionsOf(n.id);
    p.append(h('h4', {}, `Connections (${conns.length})`));
    if (!conns.length) p.append(h('div', { class: 'empty' }, 'No connections'));
    for (const { e, other, type } of conns) {
      p.append(h('button', {
        class: 'conn',
        title: e.notes || '',
        onclick: () => { graph.select({ kind: 'node', id: other.id }); graph.focusNode(other.id); }
      },
        h('span', { class: 'swatch', style: { background: graph.nodeColor(other) } }),
        other.name,
        h('small', {}, e.label ? `${type.name} · ${e.label}` : type.name)));
    }
  } else {
    const e = data.edges.find((x) => x.id === sel.id);
    if (!e) return;
    const a = graph.node(e.source), b = graph.node(e.target);
    const t = graph.edgeType(e.type);
    p.append(h('h2', {}, `${a.name} ↔ ${b.name}`));
    p.append(h('span', { class: 'pill', style: { background: e.color || t.color, color: textColor(e.color || t.color) } }, t.name));
    if (e.label) p.append(h('p', {}, e.label));
    if (e.notes) p.append(h('p', {}, e.notes));
  }
}

async function load(first) {
  const res = await fetch('data.json?v=' + Date.now(), { cache: 'no-store' });
  const next = await res.json();
  if (!first && data && next.updatedAt === data.updatedAt) return;
  data = next;
  document.title = data.title || 'Integration Map';
  $('#title').textContent = data.title || 'Integration Map';
  $('#updated').textContent = formatUpdated(data.updatedAt);
  graph.setData(data);
  renderLegend();
  if (first) graph.fit();
  showDetails(graph.selection);
}

$('#search').addEventListener('input', (ev) => graph.setSearch(ev.target.value));
$('#search').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  const q = ev.target.value.trim().toLowerCase();
  const hit = data.nodes.find((n) => n.name.toLowerCase().includes(q));
  if (hit) { graph.select({ kind: 'node', id: hit.id }); graph.focusNode(hit.id); }
});
$('#zoomIn').addEventListener('click', () => graph.zoomBy(1.25));
$('#zoomOut').addEventListener('click', () => graph.zoomBy(0.8));
$('#fit').addEventListener('click', () => graph.fit());
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') graph.select(null); });

await load(true);
setInterval(() => load(false).catch(() => {}), 60000);
