import { Graph, uid } from './graph.js';
import { sanitize } from './validate.js';

const $ = (s) => document.querySelector(s);

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') Object.assign(e.style, v);
    else if (k === 'value' || k === 'checked' || k === 'selected') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return e;
}

let data = null;
let savedJson = '';
let fileSha = null;
let undoStack = [];
let redoStack = [];
let activeTab = 'inspect';

const graph = new Graph($('#canvas'), {
  editable: true,
  onSelect: (sel) => {
    updateButtons();
    if (sel) activeTab = 'inspect';
    renderSide();
  },
  onMoveStart: () => pushUndo(),
  onMoveEnd: () => { updateButtons(); if (activeTab === 'inspect') renderSide(); },
  onConnect: (a, b) => addEdge(a, b, $('#newEdgeType').value)
});

/* ---------- GitHub ---------- */

const CFG_KEY = 'imap-github';
const TOKEN_KEY = 'imap-github-token';

function guessRepo() {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
  if (!m) return { owner: '', repo: '' };
  const seg = location.pathname.split('/').filter(Boolean)[0];
  return { owner: m[1], repo: seg && !seg.includes('.') ? seg : `${m[1]}.github.io` };
}

function loadCfg() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); } catch {}
  let token = '';
  try { token = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || ''; } catch {}
  return { branch: 'main', path: 'data.json', ...guessRepo(), ...saved, token };
}

let cfg = loadCfg();

function storeCfg(remember) {
  try {
    localStorage.setItem(CFG_KEY, JSON.stringify({ owner: cfg.owner, repo: cfg.repo, branch: cfg.branch, path: cfg.path }));
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
    (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, cfg.token);
  } catch {}
}

function clearToken() {
  cfg.token = '';
  try { sessionStorage.removeItem(TOKEN_KEY); localStorage.removeItem(TOKEN_KEY); } catch {}
}

async function gh(method, path, body) {
  const res = await fetch('https://api.github.com' + path, {
    method,
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      Authorization: 'Bearer ' + cfg.token,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) {
    clearToken();
    showLogin('Your token was rejected or has expired. Enter a new one.');
  }
  if (!res.ok) throw Object.assign(new Error(json.message || res.statusText), { status: res.status });
  return json;
}

const repoPath = () => `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
const filePath = () => `${repoPath()}/contents/${cfg.path.split('/').map(encodeURIComponent).join('/')}`;

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fromBase64(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

async function readFile(ref) {
  const f = await gh('GET', `${filePath()}?ref=${encodeURIComponent(ref)}`);
  if (f.content == null || f.encoding !== 'base64') {
    throw new Error('The map file is too large to read through the GitHub contents API.');
  }
  return { sha: f.sha, json: JSON.parse(fromBase64(f.content)) };
}

/* ---------- UI helpers ---------- */

let toastTimer;
function toast(msg, isError = false) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div', { class: 'toast' + (isError ? ' error' : '') }, msg);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), isError ? 5000 : 2200);
}

function field(label, control, hint) {
  return h('div', { class: 'field' }, h('label', {}, label), control, hint ? h('div', { class: 'hint' }, hint) : null);
}

function categorySelect(value, onchange) {
  return h('select', { onchange }, data.categories.map((c) => h('option', { value: c.id, selected: c.id === value }, c.name)));
}

function typeSelect(value, onchange) {
  return h('select', { onchange }, data.edgeTypes.map((t) => h('option', { value: t.id, selected: t.id === value }, t.name)));
}

function nodeSelect(value, onchange, excludeId) {
  const nodes = [...data.nodes].sort((a, b) => a.name.localeCompare(b.name));
  return h('select', { onchange },
    value ? null : h('option', { value: '' }, 'Choose an item…'),
    nodes.filter((n) => n.id !== excludeId).map((n) => h('option', { value: n.id, selected: n.id === value }, n.name)));
}

function swatch(color) {
  return h('span', { class: 'swatch', style: { background: color } });
}

const nodeById = (id) => data.nodes.find((n) => n.id === id);
const edgeById = (id) => data.edges.find((e) => e.id === id);
const nodeName = (id) => nodeById(id)?.name || '(missing)';

function newId(prefix, list) {
  let id;
  do { id = uid(prefix); } while (list.some((x) => x.id === id));
  return id;
}

/* ---------- State / undo ---------- */

function pushUndo() {
  undoStack.push(JSON.stringify(data));
  if (undoStack.length > 150) undoStack.shift();
  redoStack = [];
}

function mutate(fn) {
  pushUndo();
  fn();
  refresh();
}

function refresh() {
  graph.setData(data);
  updateButtons();
  renderSide();
}

function isDirty() {
  return JSON.stringify(data) !== savedJson;
}

function updateButtons() {
  const dirty = data && isDirty();
  $('#save').disabled = !dirty;
  $('#undo').disabled = !undoStack.length;
  $('#redo').disabled = !redoStack.length;
  $('#deleteSel').disabled = !graph.selection;
  const st = $('#status');
  st.textContent = !data ? 'Loading…' : dirty ? 'Unsaved changes' : 'All changes saved';
  st.classList.toggle('dirty', !!dirty);
  const sel = $('#newEdgeType');
  const cur = sel.value;
  sel.replaceChildren(...(data ? data.edgeTypes : []).map((t) => h('option', { value: t.id }, 'New: ' + t.name)));
  if (data && data.edgeTypes.some((t) => t.id === cur)) sel.value = cur;
}

function undo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.stringify(data));
  data = JSON.parse(undoStack.pop());
  refresh();
}

function redo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.stringify(data));
  data = JSON.parse(redoStack.pop());
  refresh();
}

/* ---------- Mutations ---------- */

function addNode() {
  const c = graph.center();
  const id = newId('n', data.nodes);
  mutate(() => {
    data.nodes.push({
      id, name: 'New item', category: data.categories[0].id, color: null, size: 42, emphasis: false,
      x: Math.round(c.x + (Math.random() * 60 - 30)), y: Math.round(c.y + (Math.random() * 60 - 30)),
      description: '', url: ''
    });
  });
  graph.select({ kind: 'node', id });
  setTimeout(() => { const f = $('#f-name'); if (f) { f.focus(); f.select(); } }, 0);
}

function edgeExists(a, b, type, ignoreId) {
  return data.edges.some((e) => e.id !== ignoreId && e.type === type &&
    ((e.source === a && e.target === b) || (e.source === b && e.target === a)));
}

function addEdge(a, b, type) {
  if (!a || !b) return toast('Pick two items', true);
  if (a === b) return toast('An item cannot connect to itself', true);
  if (edgeExists(a, b, type)) return toast(`${nodeName(a)} and ${nodeName(b)} already have that connection`, true);
  const id = newId('e', data.edges);
  mutate(() => data.edges.push({ id, source: a, target: b, type, label: '', color: null, notes: '' }));
  toast(`Connected ${nodeName(a)} ↔ ${nodeName(b)}`);
  if (graph.mode !== 'connect') graph.select({ kind: 'edge', id });
  updateBanner();
}

function deleteNode(id) {
  const n = nodeById(id);
  if (!n) return;
  const count = data.edges.filter((e) => e.source === id || e.target === id).length;
  mutate(() => {
    data.nodes = data.nodes.filter((x) => x.id !== id);
    data.edges = data.edges.filter((e) => e.source !== id && e.target !== id);
  });
  graph.select(null);
  toast(`Deleted ${n.name}${count ? ` and ${count} connection${count === 1 ? '' : 's'}` : ''} (Undo to restore)`);
}

function deleteEdge(id) {
  mutate(() => { data.edges = data.edges.filter((e) => e.id !== id); });
  if (graph.selection?.kind === 'edge' && graph.selection.id === id) graph.select(null);
  else renderSide();
  toast('Connection deleted (Undo to restore)');
}

function deleteSelection() {
  const s = graph.selection;
  if (!s) return;
  if (s.kind === 'node') deleteNode(s.id);
  else deleteEdge(s.id);
}

/* ---------- Side panel ---------- */

function renderSide() {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === activeTab));
  const body = $('#tabbody');
  body.replaceChildren();
  if (!data) return;
  const views = { inspect: renderInspect, items: renderItems, connections: renderConnections, categories: renderCategories, types: renderTypes, settings: renderSettings };
  views[activeTab](body);
}

function renderInspect(body) {
  const s = graph.selection;
  if (!s) {
    body.append(
      h('p', { class: 'hint' }, 'Click an item or a connection on the map to edit it.'),
      h('div', { class: 'section-title' }, 'Quick reference'),
      h('div', { class: 'hint' },
        h('div', {}, '• Drag items to move them. Drag the background to pan, scroll to zoom.'),
        h('div', {}, '• Connect (C): click one item, then another. Stays on until you press Esc.'),
        h('div', {}, '• Delete removes the selected item or connection. Undo restores it.'),
        h('div', {}, '• Changes are not live until you click Save (Ctrl+S).'))
    );
    return;
  }
  if (s.kind === 'node') return inspectNode(body, nodeById(s.id));
  return inspectEdge(body, edgeById(s.id));
}

function inspectNode(body, n) {
  if (!n) return;
  const catColor = data.categories.find((c) => c.id === n.category)?.color || '#888888';

  body.append(field('Name', h('input', {
    id: 'f-name', type: 'text', value: n.name, maxlength: 80,
    onchange: (e) => {
      const v = e.target.value.trim();
      if (!v) { toast('Name is required', true); e.target.value = n.name; return; }
      mutate(() => { n.name = v; });
    }
  })));

  body.append(field('Category', categorySelect(n.category, (e) => mutate(() => { n.category = e.target.value; }))));

  const colorInput = h('input', { type: 'color', value: n.color || catColor, onchange: (e) => mutate(() => { n.color = e.target.value.toUpperCase(); }) });
  body.append(field('Color', h('div', { class: 'row' },
    colorInput,
    h('label', { class: 'check' }, h('input', {
      type: 'checkbox', checked: !n.color,
      onchange: (e) => mutate(() => { n.color = e.target.checked ? null : colorInput.value.toUpperCase(); })
    }), 'Use category color'))));

  body.append(field(`Size (${n.size || 42})`, h('input', {
    type: 'range', min: 24, max: 90, step: 2, value: n.size || 42, style: { width: '100%' },
    onchange: (e) => mutate(() => { n.size = Number(e.target.value); })
  })));

  body.append(h('div', { class: 'field' }, h('label', { class: 'check' }, h('input', {
    type: 'checkbox', checked: n.emphasis, onchange: (e) => mutate(() => { n.emphasis = e.target.checked; })
  }), 'Emphasize as a hub (thick border)')));

  body.append(field('Description', h('textarea', {
    maxlength: 2000, onchange: (e) => mutate(() => { n.description = e.target.value; })
  }, n.description || ''), 'Shown in the viewer when someone clicks this item.'));

  body.append(field('Link', h('input', {
    type: 'url', value: n.url || '', placeholder: 'https://…', maxlength: 500,
    onchange: (e) => {
      const v = e.target.value.trim();
      if (v && !/^https?:\/\//i.test(v)) { toast('Link must start with http:// or https://', true); e.target.value = n.url || ''; return; }
      mutate(() => { n.url = v; });
    }
  })));

  const conns = data.edges.filter((e) => e.source === n.id || e.target === n.id)
    .map((e) => ({ e, other: nodeById(e.source === n.id ? e.target : e.source) }))
    .filter((x) => x.other)
    .sort((a, b) => a.other.name.localeCompare(b.other.name));

  body.append(h('div', { class: 'section-title' }, `Connections (${conns.length})`));
  for (const { e, other } of conns) {
    body.append(h('div', { class: 'listrow' },
      swatch(graph.nodeColor(other)),
      h('div', { class: 'grow name' }, h('button', { class: 'linkbtn', title: 'Edit this connection', onclick: () => graph.select({ kind: 'edge', id: e.id }) }, other.name)),
      h('div', { style: { width: '120px' } }, typeSelect(e.type, (ev) => {
        if (edgeExists(e.source, e.target, ev.target.value, e.id)) { toast('That connection already exists', true); ev.target.value = e.type; return; }
        mutate(() => { e.type = ev.target.value; });
      })),
      h('button', { class: 'small danger', title: 'Remove connection', onclick: () => deleteEdge(e.id) }, '✕')));
  }

  const target = nodeSelect('', null, n.id);
  const ttype = typeSelect($('#newEdgeType').value || data.edgeTypes[0].id);
  body.append(h('div', { class: 'field', style: { marginTop: '10px' } },
    h('label', {}, 'Add connection'),
    h('div', { class: 'row' }, target, h('div', { style: { width: '120px', flex: 'none' } }, ttype),
      h('button', { onclick: () => addEdge(n.id, target.value, ttype.value) }, 'Add'))));

  body.append(h('div', { class: 'section-title' }, 'Danger zone'));
  body.append(h('button', { class: 'danger', onclick: () => deleteNode(n.id) }, `Delete ${n.name}`));
}

function inspectEdge(body, e) {
  if (!e) return;
  const t = data.edgeTypes.find((x) => x.id === e.type) || data.edgeTypes[0];
  body.append(h('h3', { style: { margin: '0 0 12px', fontSize: '16px' } }, `${nodeName(e.source)} ↔ ${nodeName(e.target)}`));

  const setEnd = (key) => (ev) => {
    const v = ev.target.value;
    const other = key === 'source' ? e.target : e.source;
    if (v === other) { toast('An item cannot connect to itself', true); ev.target.value = e[key]; return; }
    const a = key === 'source' ? v : e.source, b = key === 'target' ? v : e.target;
    if (edgeExists(a, b, e.type, e.id)) { toast('That connection already exists', true); ev.target.value = e[key]; return; }
    mutate(() => { e[key] = v; });
  };

  body.append(field('From', nodeSelect(e.source, setEnd('source'))));
  body.append(field('To', nodeSelect(e.target, setEnd('target'))));
  body.append(h('div', { class: 'field' }, h('button', { class: 'small', onclick: () => mutate(() => { [e.source, e.target] = [e.target, e.source]; }) }, '⇅ Swap ends')));

  body.append(field('Line type', typeSelect(e.type, (ev) => {
    if (edgeExists(e.source, e.target, ev.target.value, e.id)) { toast('That connection already exists', true); ev.target.value = e.type; return; }
    mutate(() => { e.type = ev.target.value; });
  })));

  body.append(field('Label', h('input', {
    type: 'text', value: e.label || '', maxlength: 80, placeholder: 'Optional, shown on the line',
    onchange: (ev) => mutate(() => { e.label = ev.target.value.trim(); })
  })));

  const colorInput = h('input', { type: 'color', value: e.color || t.color, onchange: (ev) => mutate(() => { e.color = ev.target.value.toUpperCase(); }) });
  body.append(field('Color', h('div', { class: 'row' }, colorInput,
    h('label', { class: 'check' }, h('input', {
      type: 'checkbox', checked: !e.color,
      onchange: (ev) => mutate(() => { e.color = ev.target.checked ? null : colorInput.value.toUpperCase(); })
    }), 'Use line type color'))));

  body.append(field('Notes', h('textarea', {
    maxlength: 1000, placeholder: 'What syncs, which direction, API key location…',
    onchange: (ev) => mutate(() => { e.notes = ev.target.value; })
  }, e.notes || '')));

  body.append(h('div', { class: 'section-title' }, 'Danger zone'));
  body.append(h('button', { class: 'danger', onclick: () => deleteEdge(e.id) }, 'Delete connection'));
}

function renderItems(body) {
  const list = h('div');
  const draw = (q = '') => {
    list.replaceChildren();
    const ql = q.trim().toLowerCase();
    const nodes = data.nodes.filter((n) => n.name.toLowerCase().includes(ql)).sort((a, b) => a.name.localeCompare(b.name));
    for (const n of nodes) {
      const count = data.edges.filter((e) => e.source === n.id || e.target === n.id).length;
      list.append(h('div', { class: 'listrow' },
        swatch(graph.nodeColor(n)),
        h('div', { class: 'grow name' }, h('button', { class: 'linkbtn', onclick: () => { graph.select({ kind: 'node', id: n.id }); graph.focusNode(n.id); } }, n.name)),
        h('span', { class: 'count' }, `${count} conn.`),
        h('button', { class: 'small danger', title: 'Delete item', onclick: () => deleteNode(n.id) }, '✕')));
    }
    if (!nodes.length) list.append(h('div', { class: 'empty' }, 'No matching items'));
  };
  body.append(h('div', { class: 'row', style: { marginBottom: '10px' } },
    h('input', { type: 'search', placeholder: 'Filter items…', oninput: (e) => draw(e.target.value) }),
    h('button', { class: 'primary', onclick: addNode }, '+ Item')));
  body.append(h('div', { class: 'hint', style: { marginBottom: '6px' } }, `${data.nodes.length} items`), list);
  draw();
}

function renderConnections(body) {
  const list = h('div');
  const draw = (q = '') => {
    list.replaceChildren();
    const ql = q.trim().toLowerCase();
    const rows = data.edges.map((e) => ({ e, a: nodeName(e.source), b: nodeName(e.target), t: data.edgeTypes.find((x) => x.id === e.type) }))
      .filter((r) => `${r.a} ${r.b} ${r.t?.name || ''} ${r.e.label}`.toLowerCase().includes(ql))
      .sort((x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
    for (const r of rows) {
      list.append(h('div', { class: 'listrow' },
        h('span', { class: 'linesample' + (r.t?.dashed ? ' dashed' : ''), style: { borderTopColor: r.e.color || r.t?.color } }),
        h('div', { class: 'grow name' }, h('button', { class: 'linkbtn', onclick: () => graph.select({ kind: 'edge', id: r.e.id }) }, `${r.a} ↔ ${r.b}`)),
        h('span', { class: 'count' }, r.t?.name || ''),
        h('button', { class: 'small danger', title: 'Delete connection', onclick: () => deleteEdge(r.e.id) }, '✕')));
    }
    if (!rows.length) list.append(h('div', { class: 'empty' }, 'No matching connections'));
  };

  const a = nodeSelect('', null), b = nodeSelect('', null);
  const t = typeSelect($('#newEdgeType').value || data.edgeTypes[0].id);
  body.append(h('div', { class: 'section-title', style: { marginTop: 0 } }, 'Add connection'),
    field('From', a), field('To', b),
    h('div', { class: 'row', style: { marginBottom: '8px' } }, t, h('button', { class: 'primary', onclick: () => addEdge(a.value, b.value, t.value) }, 'Add')));
  body.append(h('div', { class: 'section-title' }, `All connections (${data.edges.length})`),
    h('input', { type: 'search', placeholder: 'Filter by item or type…', style: { marginBottom: '6px' }, oninput: (e) => draw(e.target.value) }),
    list);
  draw();
}

function renderCategories(body) {
  body.append(h('p', { class: 'hint', style: { marginTop: 0 } }, 'Categories set the default color of items and appear in the viewer legend.'));
  for (const c of data.categories) {
    const count = data.nodes.filter((n) => n.category === c.id).length;
    body.append(h('div', { class: 'listrow' },
      h('input', { type: 'color', value: c.color, onchange: (e) => mutate(() => { c.color = e.target.value.toUpperCase(); }) }),
      h('div', { class: 'grow' }, h('input', {
        type: 'text', value: c.name, maxlength: 80,
        onchange: (e) => { const v = e.target.value.trim(); if (!v) { e.target.value = c.name; return; } mutate(() => { c.name = v; }); }
      })),
      h('span', { class: 'count' }, String(count)),
      h('button', {
        class: 'small danger', title: 'Delete category',
        onclick: () => {
          if (data.categories.length === 1) return toast('At least one category is required', true);
          const fallback = data.categories.find((x) => x.id !== c.id);
          if (count && !confirm(`${count} item(s) use "${c.name}". Move them to "${fallback.name}" and delete this category?`)) return;
          mutate(() => {
            data.nodes.forEach((n) => { if (n.category === c.id) n.category = fallback.id; });
            data.categories = data.categories.filter((x) => x.id !== c.id);
          });
        }
      }, '✕')));
  }
  const name = h('input', { type: 'text', placeholder: 'New category name', maxlength: 80 });
  const col = h('input', { type: 'color', value: '#4FBFA8' });
  body.append(h('div', { class: 'section-title' }, 'Add category'),
    h('div', { class: 'row' }, col, name, h('button', {
      class: 'primary',
      onclick: () => {
        const v = name.value.trim();
        if (!v) return toast('Enter a name', true);
        mutate(() => data.categories.push({ id: newId('c', data.categories), name: v, color: col.value.toUpperCase() }));
      }
    }, 'Add')));
}

function renderTypes(body) {
  body.append(h('p', { class: 'hint', style: { marginTop: 0 } }, 'Line types describe what a connection means (API sync, deployment, SSO…). Each connection uses one type.'));
  for (const t of data.edgeTypes) {
    const count = data.edges.filter((e) => e.type === t.id).length;
    body.append(h('div', { class: 'listrow' },
      h('input', { type: 'color', value: t.color, onchange: (e) => mutate(() => { t.color = e.target.value.toUpperCase(); }) }),
      h('div', { class: 'grow' }, h('input', {
        type: 'text', value: t.name, maxlength: 80,
        onchange: (e) => { const v = e.target.value.trim(); if (!v) { e.target.value = t.name; return; } mutate(() => { t.name = v; }); }
      })),
      h('label', { class: 'check', title: 'Dashed line' }, h('input', { type: 'checkbox', checked: t.dashed, onchange: (e) => mutate(() => { t.dashed = e.target.checked; }) }), 'Dash'),
      h('select', { style: { width: '62px' }, title: 'Line width', onchange: (e) => mutate(() => { t.width = Number(e.target.value); }) },
        [1, 1.5, 2, 3, 4].map((w) => h('option', { value: w, selected: (t.width || 1.5) === w }, `${w}px`))),
      h('span', { class: 'count' }, String(count)),
      h('button', {
        class: 'small danger', title: 'Delete line type',
        onclick: () => {
          if (data.edgeTypes.length === 1) return toast('At least one line type is required', true);
          const fallback = data.edgeTypes.find((x) => x.id !== t.id);
          if (count && !confirm(`${count} connection(s) use "${t.name}". Change them to "${fallback.name}" and delete this type?`)) return;
          mutate(() => {
            data.edges.forEach((e) => { if (e.type === t.id) e.type = fallback.id; });
            const seen = new Set();
            data.edges = data.edges.filter((e) => {
              const k = [e.source, e.target].sort().join('|') + '|' + e.type;
              if (seen.has(k)) return false;
              seen.add(k);
              return true;
            });
            data.edgeTypes = data.edgeTypes.filter((x) => x.id !== t.id);
          });
        }
      }, '✕')));
  }
  const name = h('input', { type: 'text', placeholder: 'New line type name', maxlength: 80 });
  const col = h('input', { type: 'color', value: '#8A8A8A' });
  const dash = h('input', { type: 'checkbox' });
  body.append(h('div', { class: 'section-title' }, 'Add line type'),
    h('div', { class: 'row' }, col, name, h('label', { class: 'check' }, dash, 'Dash'), h('button', {
      class: 'primary',
      onclick: () => {
        const v = name.value.trim();
        if (!v) return toast('Enter a name', true);
        mutate(() => data.edgeTypes.push({ id: newId('t', data.edgeTypes), name: v, color: col.value.toUpperCase(), dashed: dash.checked, width: 1.5 }));
      }
    }, 'Add')));
}

function renderSettings(body) {
  body.append(field('Map title', h('input', {
    type: 'text', value: data.title || '', maxlength: 120,
    onchange: (e) => mutate(() => { data.title = e.target.value.trim() || 'Integration Map'; })
  })));

  body.append(h('div', { class: 'section-title' }, 'Export / import'));
  body.append(h('div', { class: 'row', style: { flexWrap: 'wrap' } },
    h('button', {
      onclick: () => {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const a = h('a', { href: URL.createObjectURL(blob), download: `integration-map-${new Date().toISOString().slice(0, 10)}.json` });
        document.body.append(a); a.click(); a.remove();
      }
    }, 'Export JSON'),
    h('label', { class: 'btn' }, 'Import JSON…', h('input', {
      type: 'file', accept: 'application/json,.json', class: 'hidden',
      onchange: async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          const obj = JSON.parse(await file.text());
          for (const k of ['categories', 'edgeTypes', 'nodes', 'edges']) if (!Array.isArray(obj[k])) throw new Error(`Missing "${k}" list`);
          if (!confirm(`Replace the current map with "${file.name}" (${obj.nodes.length} items, ${obj.edges.length} connections)? You can Undo before saving.`)) return;
          mutate(() => { obj.updatedAt = data.updatedAt; data = obj; });
          graph.fit();
          toast('Imported. Review, then Save.');
        } catch (err) {
          toast('Import failed: ' + err.message, true);
        }
      }
    }))));
  body.append(h('div', { class: 'hint', style: { marginTop: '6px' } }, 'Import replaces the map in the editor only. Nothing goes live until you Save.'));

  body.append(h('div', { class: 'section-title' }, 'Version history'));
  body.append(h('div', { class: 'hint', style: { marginBottom: '8px' } }, 'Every save is a commit in GitHub. Load an earlier version into the editor, review it, then Save to make it live again.'));
  const box = h('div');
  body.append(h('button', {
    onclick: async () => {
      try {
        const commits = await gh('GET', `${repoPath()}/commits?path=${encodeURIComponent(cfg.path)}&sha=${encodeURIComponent(cfg.branch)}&per_page=40`);
        box.replaceChildren();
        if (!commits.length) return box.append(h('div', { class: 'empty' }, 'No history yet'));
        const sel = h('select', {}, commits.map((c) => h('option', { value: c.sha },
          `${new Date(c.commit.author.date).toLocaleString()} · ${c.commit.author.name} · ${c.sha.slice(0, 7)}`)));
        box.append(h('div', { class: 'row', style: { marginTop: '8px' } }, sel, h('button', {
          onclick: async () => {
            try {
              const f = await readFile(sel.value);
              mutate(() => { f.json.updatedAt = data.updatedAt; data = f.json; });
              graph.fit();
              toast('Older version loaded into the editor. Save to make it live, or Undo to cancel.');
            } catch (err) { toast(err.message, true); }
          }
        }, 'Load')));
      } catch (err) { if (err.status !== 401) toast(err.message, true); }
    }
  }, 'Show history'), box);
  body.append(h('div', { class: 'section-title' }, 'Repository'));
  body.append(h('div', { class: 'hint' }, `${cfg.owner}/${cfg.repo} · ${cfg.branch} · ${cfg.path}`));

  body.append(h('div', { class: 'section-title' }, 'Keyboard shortcuts'));
  body.append(h('div', { class: 'hint' },
    ['N  add item', 'C  connect mode', 'Del  delete selection', 'Esc  cancel / deselect', 'Ctrl+Z  undo', 'Ctrl+Shift+Z  redo', 'Ctrl+S  save', 'F  fit to screen']
      .map((s) => h('div', {}, s))));
}

/* ---------- Connect mode banner ---------- */

function updateBanner() {
  const b = $('#modeBanner');
  if (graph.mode !== 'connect') { b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  b.textContent = graph.connectFrom
    ? `From ${nodeName(graph.connectFrom)}: now click the item to connect to (Esc to stop)`
    : 'Connect mode: click the first item (Esc to stop)';
}

function setConnectMode(on) {
  graph.setMode(on ? 'connect' : 'select');
  $('#connectMode').classList.toggle('active', on);
  updateBanner();
}

/* ---------- Load / save / connect ---------- */

async function load() {
  const f = await readFile(cfg.branch);
  data = f.json;
  fileSha = f.sha;
  savedJson = JSON.stringify(data);
  undoStack = [];
  redoStack = [];
  graph.select(null, false);
  graph.setData(data);
  graph.fit();
  updateButtons();
  renderSide();
}

let saving = false;
async function save(force = false) {
  if (!data || saving || (!isDirty() && !force)) return;
  let clean;
  try {
    clean = sanitize(data);
  } catch (err) {
    toast('Cannot save: ' + err.message, true);
    return;
  }
  clean.updatedAt = new Date().toISOString();
  saving = true;
  $('#status').textContent = 'Saving…';
  try {
    let sha = fileSha;
    if (force) sha = (await gh('GET', `${filePath()}?ref=${encodeURIComponent(cfg.branch)}`)).sha;
    const r = await gh('PUT', filePath(), {
      message: `Update integration map (${new Date().toLocaleString()})`,
      content: toBase64(JSON.stringify(clean, null, 2) + '\n'),
      sha,
      branch: cfg.branch
    });
    fileSha = r.content.sha;
    data = clean;
    savedJson = JSON.stringify(data);
    saving = false;
    refresh();
    toast('Saved to GitHub. The public page updates when GitHub Pages finishes publishing (usually about a minute).');
  } catch (err) {
    saving = false;
    updateButtons();
    if (err.status === 409 || (err.status === 422 && /sha/i.test(err.message))) {
      if (confirm('Someone else saved the map after you opened it. Overwrite their version with yours? (Theirs stays in the commit history.)')) return save(true);
    } else if (err.status === 403 || err.status === 404) {
      toast('Save failed: this token cannot write to the repository. Check that it has Contents: Read and write on this repo.', true);
    } else if (err.status !== 401) {
      toast('Save failed: ' + err.message, true);
    }
  }
}

function showLogin(message = '') {
  $('#ghOwner').value = cfg.owner || '';
  $('#ghRepo').value = cfg.repo || '';
  $('#ghBranch').value = cfg.branch || 'main';
  $('#ghPath').value = cfg.path || 'data.json';
  $('#loginErr').textContent = message;
  $('#loginOverlay').classList.remove('hidden');
  setTimeout(() => (cfg.owner ? $('#ghToken') : $('#ghOwner')).focus(), 0);
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#loginErr').textContent = 'Checking access…';
  cfg = {
    owner: $('#ghOwner').value.trim(),
    repo: $('#ghRepo').value.trim(),
    branch: $('#ghBranch').value.trim() || 'main',
    path: $('#ghPath').value.trim().replace(/^\/+/, '') || 'data.json',
    token: $('#ghToken').value.trim()
  };
  try {
    const repo = await gh('GET', repoPath());
    if (!repo.permissions?.push) throw new Error('This token can read the repository but cannot write to it. Give it Contents: Read and write.');
    storeCfg($('#ghRemember').checked);
    $('#ghToken').value = '';
    $('#loginOverlay').classList.add('hidden');
    await load();
  } catch (err) {
    $('#loginErr').textContent = err.status === 404
      ? 'Repository not found, or the token has no access to it.'
      : err.status === 401 ? 'GitHub rejected this token.' : err.message;
  }
});

$('#logout').addEventListener('click', () => {
  if (isDirty() && !confirm('You have unsaved changes. Disconnect anyway?')) return;
  clearToken();
  savedJson = JSON.stringify(data);
  location.href = './';
});

/* ---------- Toolbar & keyboard ---------- */

document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => { activeTab = b.dataset.tab; renderSide(); }));
$('#addNode').addEventListener('click', addNode);
$('#connectMode').addEventListener('click', () => setConnectMode(graph.mode !== 'connect'));
$('#deleteSel').addEventListener('click', deleteSelection);
$('#undo').addEventListener('click', undo);
$('#redo').addEventListener('click', redo);
$('#save').addEventListener('click', () => save());
$('#zoomIn').addEventListener('click', () => graph.zoomBy(1.25));
$('#zoomOut').addEventListener('click', () => graph.zoomBy(0.8));
$('#fit').addEventListener('click', () => graph.fit());
$('#canvas').addEventListener('pointerup', () => setTimeout(updateBanner, 0));

const snapBox = $('#snap');
try { snapBox.checked = localStorage.getItem('imap-snap') === '1'; } catch {}
graph.opts.snap = snapBox.checked ? 20 : 0;
snapBox.addEventListener('change', () => {
  graph.opts.snap = snapBox.checked ? 20 : 0;
  try { localStorage.setItem('imap-snap', snapBox.checked ? '1' : '0'); } catch {}
});

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (typing) return;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (mod) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); }
  else if (e.key === 'Escape') { if (graph.mode === 'connect') setConnectMode(false); else graph.select(null); }
  else if (e.key.toLowerCase() === 'c') setConnectMode(graph.mode !== 'connect');
  else if (e.key.toLowerCase() === 'n') { e.preventDefault(); addNode(); }
  else if (e.key.toLowerCase() === 'f') graph.fit();
});

window.addEventListener('beforeunload', (e) => {
  if (data && isDirty()) { e.preventDefault(); e.returnValue = ''; }
});

/* ---------- Start ---------- */

updateButtons();
if (cfg.token && cfg.owner && cfg.repo) {
  load().catch((err) => { if (err.status !== 401) showLogin(err.status === 404 ? 'Map file or repository not found. Check the settings below.' : err.message); });
} else {
  showLogin();
}
