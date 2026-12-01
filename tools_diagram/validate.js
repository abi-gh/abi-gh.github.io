const HEX = /^#[0-9a-fA-F]{6}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function str(v, max, field, required = false) {
  if (v == null || v === '') {
    if (required) throw new Error(`${field} is required`);
    return '';
  }
  if (typeof v !== 'string') throw new Error(`${field} must be text`);
  if (v.length > max) throw new Error(`${field} is longer than ${max} characters`);
  return v;
}

function num(v, field, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${field} is out of range`);
  return Math.round(n * 100) / 100;
}

function color(v, field) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !HEX.test(v)) throw new Error(`${field} must be a #RRGGBB color`);
  return v.toUpperCase();
}

function uniqueIds(list, field) {
  const seen = new Set();
  for (const item of list) {
    if (typeof item.id !== 'string' || !ID.test(item.id)) throw new Error(`${field} has an invalid id`);
    if (seen.has(item.id)) throw new Error(`${field} has a duplicate id: ${item.id}`);
    seen.add(item.id);
  }
  return seen;
}

export function sanitize(d) {
  if (!d || typeof d !== 'object') throw new Error('Data must be an object');
  for (const key of ['categories', 'edgeTypes', 'nodes', 'edges']) {
    if (!Array.isArray(d[key])) throw new Error(`${key} must be a list`);
  }
  if (d.nodes.length > 2000 || d.edges.length > 10000) throw new Error('Too many items');
  if (!d.categories.length) throw new Error('At least one category is required');
  if (!d.edgeTypes.length) throw new Error('At least one line type is required');

  const catIds = uniqueIds(d.categories, 'Categories');
  const typeIds = uniqueIds(d.edgeTypes, 'Line types');
  const nodeIds = uniqueIds(d.nodes, 'Items');
  uniqueIds(d.edges, 'Connections');

  const out = {
    title: str(d.title, 120, 'Title') || 'Integration Map',
    categories: d.categories.map((c) => ({
      id: c.id,
      name: str(c.name, 80, 'Category name', true),
      color: color(c.color, 'Category color') || '#888888'
    })),
    edgeTypes: d.edgeTypes.map((t) => ({
      id: t.id,
      name: str(t.name, 80, 'Line type name', true),
      color: color(t.color, 'Line type color') || '#8A8A8A',
      dashed: Boolean(t.dashed),
      width: t.width == null ? 1.5 : num(t.width, 'Line width', 0.5, 8)
    })),
    nodes: d.nodes.map((n) => {
      if (!catIds.has(n.category)) throw new Error(`Item "${n.name}" has an unknown category`);
      const url = str(n.url, 500, 'Link');
      if (url && !/^https?:\/\//i.test(url)) throw new Error(`Link for "${n.name}" must start with http:// or https://`);
      return {
        id: n.id,
        name: str(n.name, 80, 'Item name', true),
        category: n.category,
        color: color(n.color, 'Item color'),
        size: n.size == null ? 42 : num(n.size, 'Item size', 20, 120),
        emphasis: Boolean(n.emphasis),
        x: num(n.x, 'X position', -100000, 100000),
        y: num(n.y, 'Y position', -100000, 100000),
        description: str(n.description, 2000, 'Description'),
        url
      };
    }),
    edges: []
  };

  const pairs = new Set();
  for (const e of d.edges) {
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target)) throw new Error('A connection points to an item that does not exist');
    if (e.source === e.target) throw new Error('An item cannot connect to itself');
    if (!typeIds.has(e.type)) throw new Error('A connection has an unknown line type');
    const key = [e.source, e.target].sort().join('|') + '|' + e.type;
    if (pairs.has(key)) continue;
    pairs.add(key);
    out.edges.push({
      id: e.id,
      source: e.source,
      target: e.target,
      type: e.type,
      label: str(e.label, 80, 'Connection label'),
      color: color(e.color, 'Connection color'),
      notes: str(e.notes, 1000, 'Connection notes')
    });
  }
  return out;
}
