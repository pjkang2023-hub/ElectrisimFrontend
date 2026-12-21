/**
 * Live connectivity checks for the new SLD view (SLD plan §4 "must have": floating elements, a bus
 * without a slack in its island, voltage mismatch on a line between buses of different vn_kv).
 *
 * runChecks(view) reads the shared model and returns the problems; drawCheckMarkers(view, issues)
 * puts a marker on each element concerned. Nothing here edits the model.
 */

import { BUS_TYPES, SWITCH_TYPES, CONTROLLER_TYPES } from './ports.js';
import { itemBox } from './editTools.js';

const SVG = 'http://www.w3.org/2000/svg';
/** Elements that can hold an island's voltage (a slack): grid, synchronous generator, sources. */
const SOURCE_TYPES = new Set(['External Grid', 'Generator', 'Source 1ph', 'Source DC']);
const LINE_EDGE_TYPES = new Set(['Line', 'DC Line']);
const MAX_MARKERS = 400;
const MAX_NAMES = 4;

const typeOf = (cell) => {
    const m = /(?:^|;)shapeELXXX=([^;]+)/.exec(String((cell && cell.style) || ''));
    return m ? m[1] : null;
};
const attr = (cell, k) => (cell && cell.value && cell.value.getAttribute ? cell.value.getAttribute(k) : null);
/** Drawing aids, not network elements. */
const DECORATION_TYPES = new Set(['FlowArrow']);
const isNetworkType = (t) => !!t && !/^Result/.test(t) && !DECORATION_TYPES.has(t) && !CONTROLLER_TYPES.has(t) && !/Control(ler)?$/.test(t);

function nameOf(cell, type) {
    const n = attr(cell, 'name') || attr(cell, 'label');
    if (n && String(n).trim()) return String(n).trim();
    return type || 'element';
}

/** The problems in the diagram: [{ level: 'error'|'warn', kind, text, cells: [cell, ...] }]. */
export function runChecks(view) {
    const model = view.model;
    const issues = [];
    const cells = Object.values(model.cells || {});
    const vertices = [], edges = [];
    for (const c of cells) {
        if (!c) continue;
        if (model.isEdge(c)) edges.push(c);
        else if (model.isVertex(c) && isNetworkType(typeOf(c))) vertices.push(c);
    }

    // Wires loose at one end.
    for (const e of edges) {
        if (!isNetworkType(typeOf(e)) && typeOf(e) !== null) continue;
        if (!e.source || !e.target) {
            const end = e.source || e.target;
            const what = LINE_EDGE_TYPES.has(typeOf(e)) ? `${nameOf(e, typeOf(e))}` : 'A wire';
            issues.push({ level: 'error', kind: 'loose', cells: [e],
                text: end ? `${what} from ${nameOf(end, typeOf(end))} is not connected at its other end` : `${what} is not connected at either end` });
        }
    }

    // Elements with a terminal and no wire; buses with no wire at all.
    for (const c of vertices) {
        const t = typeOf(c);
        const wired = (model.getEdges(c) || []).filter((e) => model.isEdge(e)).length;
        if (BUS_TYPES.has(t)) {
            if (!wired) issues.push({ level: 'warn', kind: 'floating', cells: [c], text: `${nameOf(c, t)} has nothing connected` });
            continue;
        }
        const n = view.nodes.get(c.id);
        const e = n && n.item ? view.endOf(n.item) : null;
        const need = e && e.ports ? e.ports.length : 1;
        if (!wired) issues.push({ level: 'warn', kind: 'floating', cells: [c], text: `${nameOf(c, t)} is not connected` });
        else if (wired < need) issues.push({ level: 'warn', kind: 'floating', cells: [c],
            text: `${nameOf(c, t)} has ${need - wired === 1 ? 'a terminal' : (need - wired) + ' terminals'} with no wire` });
    }

    // A line between buses of different voltage.
    for (const e of edges) {
        if (!LINE_EDGE_TYPES.has(typeOf(e)) || !e.source || !e.target) continue;
        const a = e.source, b = e.target;
        if (!BUS_TYPES.has(typeOf(a)) || !BUS_TYPES.has(typeOf(b))) continue;
        const va = parseFloat(attr(a, 'vn_kv')), vb = parseFloat(attr(b, 'vn_kv'));
        if (va > 0 && vb > 0 && Math.abs(va - vb) > 0.01 * Math.max(va, vb)) {
            issues.push({ level: 'error', kind: 'voltage', cells: [e, a, b],
                text: `${nameOf(e, typeOf(e))} joins ${nameOf(a, 'Bus')} (${va} kV) and ${nameOf(b, 'Bus')} (${vb} kV): use a transformer` });
        }
    }

    // Islands (open switches separate them) with buses and no source.
    const parent = new Map();
    const find = (x) => { let r = x; while (parent.get(r) !== r) r = parent.get(r); while (parent.get(x) !== r) { const n = parent.get(x); parent.set(x, r); x = n; } return r; };
    const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
    const isOpen = (c) => SWITCH_TYPES.has(typeOf(c)) && String(attr(c, 'closed')).toLowerCase() === 'false';
    for (const c of vertices) parent.set(c.id, c.id);
    for (const e of edges) {
        const a = e.source, b = e.target;
        if (!a || !b || !parent.has(a.id) || !parent.has(b.id) || isOpen(a) || isOpen(b)) continue;
        union(a.id, b.id);
    }
    const islands = new Map();
    for (const c of vertices) {
        const r = find(c.id);
        if (!islands.has(r)) islands.set(r, { buses: [], source: false });
        const isl = islands.get(r);
        const t = typeOf(c);
        if (BUS_TYPES.has(t)) isl.buses.push(c);
        if (SOURCE_TYPES.has(t) && attr(c, 'in_service') !== 'false') isl.source = true;
    }
    for (const isl of islands.values()) {
        if (!isl.buses.length || isl.source) continue;
        if (isl.buses.length === 1 && !(model.getEdges(isl.buses[0]) || []).length) continue;   // already reported as unconnected
        const names = isl.buses.slice(0, MAX_NAMES).map((b) => nameOf(b, 'Bus')).join(', ') + (isl.buses.length > MAX_NAMES ? ', …' : '');
        issues.push({ level: 'warn', kind: 'island', cells: isl.buses,
            text: `No source for ${isl.buses.length === 1 ? 'bus' : isl.buses.length + ' buses'} ${names}: add an external grid or generator, or close a switch` });
    }
    const rank = { error: 0, warn: 1 };
    issues.sort((p, q) => rank[p.level] - rank[q.level]);
    return issues;
}

/** One marker per element concerned, sized for the screen at the view's zoom. */
export function drawCheckMarkers(view, issues, layer) {
    layer.textContent = '';
    if (!issues || !issues.length) return;
    const r = 7 / view.scale, sw = 1.5 / view.scale, fs = 10 / view.scale;
    const done = new Set();
    let n = 0;
    const frag = document.createDocumentFragment();
    for (const is of issues) {
        for (const c of is.cells) {
            if (n >= MAX_MARKERS) break;
            if (done.has(c.id)) continue;
            const p = markerPoint(view, c);
            if (!p) continue;
            done.add(c.id);
            n++;
            const g = document.createElementNS(SVG, 'g');
            g.setAttribute('class', 'sldv-check ' + is.level);
            g.setAttribute('data-id', c.id);
            g.innerHTML = `<title>${esc(is.text)}</title><circle cx="${p.x}" cy="${p.y}" r="${r}" stroke-width="${sw}"/>`
                + `<text x="${p.x}" y="${p.y + fs * 0.36}" font-size="${fs}">!</text>`;
            frag.appendChild(g);
        }
    }
    layer.appendChild(frag);
}

/** Top-right corner of an element's symbol; the middle of a wire. */
function markerPoint(view, cell) {
    const n = view.nodes.get(cell.id);
    if (!n || !n.item) return null;
    const it = n.item;
    if (it.kind === 'wire') {
        const pts = it.points || [];
        if (!pts.length) return null;
        let len = 0;
        for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        let half = len / 2;
        for (let i = 1; i < pts.length; i++) {
            const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
            if (d >= half && d > 0) return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * half / d, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * half / d };
            half -= d;
        }
        return pts[0];
    }
    const b = itemBox(it);
    return { x: b.x + b.w, y: b.y };
}

function esc(s) {
    return String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}
