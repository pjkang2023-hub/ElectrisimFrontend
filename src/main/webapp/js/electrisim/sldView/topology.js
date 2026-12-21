/**
 * Topology colouring for the new SLD view (SLD plan phase 4; user's choice 21 Dec 2026: "Topology colouring").
 *
 * Worked out from the network's connections in the shared model, never stored in it:
 *   voltage    - each voltage level its own colour (transformers and converters are the boundaries)
 *   island     - each electrically connected part its own colour (open switches and out-of-service
 *                branches split them); a part with no source is grey
 *   energised  - parts fed by an in-service source vs. dead parts (grey, dashed)
 * computeTopology(view, mode) -> { colour: Map(cellId -> { stroke, dash }), legend: [{ colour, label, dash }] }
 * Only wires and busbars are coloured; symbols keep their own ink, as on a printed SLD.
 */

import { BUS_TYPES, SWITCH_TYPES } from './ports.js';

export const MODES = [
    ['off', 'Own colours'],
    ['voltage', 'Voltage level'],
    ['island', 'Island'],
    ['energised', 'Energised / de-energised'],
];

const SOURCE_TYPES = new Set(['External Grid', 'Generator', 'Source 1ph', 'Source DC']);
/** Elements that join two voltage levels. */
const CONVERTER_TYPES = new Set(['Transformer', 'Three Winding Transformer', 'Solid-State Transformer', 'VSC', 'B2B VSC',
    'PCS', 'DC/DC Converter']);
const LINE_EDGE_TYPES = new Set(['Line', 'DC Line']);

// Voltage levels, highest first: distinct, readable on white, and not the red/amber of overload colouring.
const LEVEL_COLOURS = ['#6639ba', '#0969da', '#1a7f37', '#bf3989', '#9a6700', '#0e7c86', '#953800', '#57606a'];
// Islands: a qualitative set.
const ISLAND_COLOURS = ['#0969da', '#1a7f37', '#8250df', '#bc4c00', '#bf3989', '#0e7c86', '#9a6700', '#cf222e', '#116329', '#4d2d00'];
const DEAD = '#8c959f';
const LIVE = '#1f2328';

const typeOf = (cell) => {
    const m = /(?:^|;)shapeELXXX=([^;]+)/.exec(String((cell && cell.style) || ''));
    return m ? m[1] : null;
};
const attr = (cell, k) => (cell && cell.value && cell.value.getAttribute ? cell.value.getAttribute(k) : null);
const off = (cell) => String(attr(cell, 'in_service')).toLowerCase() === 'false';
const isOpen = (cell) => SWITCH_TYPES.has(typeOf(cell)) && String(attr(cell, 'closed')).toLowerCase() === 'false';
const fmtKv = (v) => (v >= 1 ? `${+v.toFixed(v >= 100 ? 0 : 2)} kV` : `${Math.round(v * 1000)} V`);

/** A drawn line with no element type that wires end on (an older diagram's line, between two line switches). */
const isLineShape = (c) => /(?:^|;)shape=line(?:;|$)/.test(String(c.style || ''));

/** Union-find over cell ids. */
function dsu() {
    const p = new Map();
    const find = (x) => {
        if (!p.has(x)) p.set(x, x);
        let r = x;
        while (p.get(r) !== r) r = p.get(r);
        while (p.get(x) !== r) { const n = p.get(x); p.set(x, r); x = n; }
        return r;
    };
    return { find, union: (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) p.set(ra, rb); } };
}

/** The network's cells: vertices that are network elements, and wires between them (top-level only). */
function network(model) {
    const vertices = [], edges = [];
    for (const c of Object.values(model.cells || {})) {
        if (!c || !c.parent || c.parent.parent !== model.getRoot()) continue;   // top level, in any layer
        const t = typeOf(c);
        if (model.isEdge(c)) { if (!t || !/^Result/.test(t)) edges.push(c); }
        else if (model.isVertex(c) && (t ? !/^Result/.test(t) : isLineShape(c))) vertices.push(c);
    }
    return { vertices, edges };
}

export function computeTopology(view, mode) {
    const colour = new Map(), legend = [];
    if (!mode || mode === 'off') return { colour, legend };
    const model = view.model;
    const { vertices, edges } = network(model);
    const u = dsu();
    for (const v of vertices) u.find(v.id);
    const isVertex = new Set(vertices);

    // Which ends of a wire are joined: never through a converter (voltage mode), never through an open
    // switch or an out-of-service element (island / energised).
    const joins = (cell) => {
        if (!cell) return false;
        const t = typeOf(cell);
        if (mode === 'voltage') return !CONVERTER_TYPES.has(t);
        return !isOpen(cell) && !off(cell);
    };
    // Wires are part of the network too (a line may end on another wire, as the stubs from a switch do):
    // a wire joins each end that lets current through; an out-of-service wire joins nothing.
    const isEdge = new Set(edges);
    for (const e of edges) u.find(e.id);
    for (const e of edges) {
        if (mode !== 'voltage' && off(e)) continue;
        for (const src of [true, false]) {
            const t = model.getTerminal(e, src);
            const end = t && (isVertex.has(t) || isEdge.has(t) ? t : topOf(model, t));
            if (end && (isEdge.has(end) ? (mode === 'voltage' || !off(end)) : joins(end))) u.union(e.id, end.id);
        }
    }

    const parts = new Map();   // root -> { buses: [], kv: [], source: bool }
    const part = (r) => { if (!parts.has(r)) parts.set(r, { buses: [], kv: [], source: false }); return parts.get(r); };
    for (const v of vertices) {
        const p = part(u.find(v.id));
        const t = typeOf(v);
        if (BUS_TYPES.has(t)) { p.buses.push(v); const kv = parseFloat(attr(v, 'vn_kv')); if (kv > 0) p.kv.push(kv); }
        if (SOURCE_TYPES.has(t) && !off(v)) p.source = true;
    }
    // In energised mode a source counts only through closed paths: already so, since open switches split parts.

    let colourOf;   // root -> { stroke, dash }
    if (mode === 'voltage') {
        const level = (p) => (p.kv.length ? Math.max(...p.kv) : null);
        const levels = [...new Set([...parts.values()].map(level).filter((v) => v != null))].sort((a, b) => b - a);
        levels.forEach((kv, i) => legend.push({ colour: LEVEL_COLOURS[Math.min(i, LEVEL_COLOURS.length - 1)], label: fmtKv(kv) }));
        colourOf = (p) => {
            const kv = level(p);
            if (kv == null) return { stroke: DEAD };
            return { stroke: LEVEL_COLOURS[Math.min(levels.indexOf(kv), LEVEL_COLOURS.length - 1)] };
        };
        if ([...parts.values()].some((p) => p.buses.length && level(p) == null)) legend.push({ colour: DEAD, label: 'no voltage set' });
    } else if (mode === 'island') {
        const fed = [...parts.entries()].filter(([, p]) => p.buses.length && p.source).sort((a, b) => b[1].buses.length - a[1].buses.length);
        const idx = new Map(fed.map(([r], i) => [r, i]));
        fed.forEach(([, p], i) => legend.push({ colour: ISLAND_COLOURS[i % ISLAND_COLOURS.length],
            label: `Island ${i + 1} (${p.buses.length} bus${p.buses.length === 1 ? '' : 'es'})` }));
        const dead = [...parts.values()].some((p) => p.buses.length && !p.source);
        if (dead) legend.push({ colour: DEAD, label: 'No source', dash: true });
        colourOf = (p, r) => (idx.has(r) ? { stroke: ISLAND_COLOURS[idx.get(r) % ISLAND_COLOURS.length] } : { stroke: DEAD, dash: true });
    } else {
        legend.push({ colour: LIVE, label: 'Energised' }, { colour: DEAD, label: 'De-energised', dash: true });
        colourOf = (p) => (p.source ? { stroke: LIVE } : { stroke: DEAD, dash: true });
    }

    for (const v of vertices) {
        if (!BUS_TYPES.has(typeOf(v)) && !isLineShape(v)) continue;
        const r = u.find(v.id);
        colour.set(v.id, colourOf(parts.get(r), r));
    }
    for (const e of edges) {
        if (mode !== 'voltage' && off(e)) { colour.set(e.id, { stroke: DEAD, dash: true }); continue; }
        const r = u.find(e.id);
        colour.set(e.id, colourOf(part(r), r));
    }
    return { colour, legend };
}

function topOf(model, cell) {
    let c = cell;
    while (c && c.parent && c.parent.parent && c.parent.parent !== model.getRoot()) c = c.parent;   // up to the top level
    return c;
}

/** Paint the view's wires and busbars (inline styles, so a printed copy keeps them); mode 'off' clears. */
export function paintTopology(view, topo) {
    for (const n of view.nodes.values()) {
        const c = topo.colour.get(n.item.cell ? n.item.cell.id : n.item.id);   // network id (sub-diagrams too)
        const els = n.item.kind === 'wire' ? n.el.querySelectorAll(':scope > .ink') : n.el.querySelectorAll('line.bus');
        for (const el of els) {
            el.style.stroke = c ? c.stroke : '';
            el.style.strokeDasharray = c && c.dash ? (n.item.kind === 'wire' ? '7 5' : '10 6') : '';
        }
    }
}

/** The legend as HTML (view) or SVG (sheet). */
export function legendHtml(title, legend) {
    return `<div class="ttl">${title}</div>` + legend.map((l) => `<div class="row"><svg width="22" height="8"><line x1="1" y1="4" x2="21" y2="4" stroke="${l.colour}" stroke-width="3"${l.dash ? ' stroke-dasharray="5 3"' : ''}/></svg>${l.label.replace(/</g, '&lt;')}</div>`).join('');
}

export function legendSvg(title, legend, x, y) {
    const rowH = 3.6, w = 38, h = 5 + legend.length * rowH;
    let s = `<g class="topo-legend"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#1f2328" stroke-width="0.25"/>`
        + `<text x="${x + 1.5}" y="${y + 3.3}" font-size="2.2" font-weight="700" font-family="Arial,Helvetica,sans-serif" fill="#1f2328">${title}</text>`;
    legend.forEach((l, i) => {
        const yy = y + 6.3 + i * rowH;
        s += `<line x1="${x + 1.5}" y1="${yy - 0.7}" x2="${x + 7.5}" y2="${yy - 0.7}" stroke="${l.colour}" stroke-width="0.6"${l.dash ? ' stroke-dasharray="1.4 0.9"' : ''}/>`
            + `<text x="${x + 9}" y="${yy}" font-size="2" font-family="Arial,Helvetica,sans-serif" fill="#1f2328">${l.label.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`;
    });
    return s + '</g>';
}
