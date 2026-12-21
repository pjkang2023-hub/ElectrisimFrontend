/**
 * Sub-diagrams: one network shown in several diagrams (SLD plan §8 decision 2; phase 4, user's choice
 * 21 Dec 2026: "Sub-diagrams").
 *
 * Diagram 1 is the network cells as drawn. Each further diagram is a layer (`sldDiagram=<name>`) kept
 * hidden, so the old canvas shows diagram 1 only. It holds graphics-only cells, `sldRef=<network cell id>`,
 * each with its own geometry, rotation and flips. They carry no `shapeELXXX` and no edges, so the studies
 * never see them. A diagram draws:
 *   - each referenced element from its network cell (data, results, names), at the reference's place;
 *   - each network wire whose two ends are both shown, routed square between them.
 * Moving, rotating or deleting in a sub-diagram changes only its references; data windows open the
 * network cell, so every diagram updates. Deleting a network cell removes its references everywhere.
 */

import { PrimaryDiagramSource, shapeOf, styleMap } from './diagramSource.js';
import { findRoute } from './router.js';

const DIAG_RE = /(?:^|;)\s*sldDiagram=([^;]*)/;
const REF_RE = /(?:^|;)\s*sldRef=([^;]*)/;
const decode = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };

export const isDiagramLayer = (cell) => !!cell && DIAG_RE.test(String(cell.style || ''));
export const refId = (cell) => { const m = REF_RE.exec(String(cell && cell.style || '')); return m ? m[1].trim() : null; };
export const diagramName = (layer) => { const m = DIAG_RE.exec(String(layer && layer.style || '')); return m ? decode(m[1]) : ''; };

/** The extra diagrams of the file, in order. */
export function listDiagrams(model) {
    return (model.getChildren(model.getRoot()) || []).filter(isDiagramLayer);
}

/** The network cell a cell stands for: itself, or the one a reference names. */
export function netCellOf(model, cell) {
    const id = refId(cell);
    return id ? model.getCell(id) : cell;
}

/** Elements that can be shown in a diagram: top-level network vertices (not result boxes). */
function placeable(model, cells) {
    const out = [];
    for (const c of cells) {
        if (!c || !model.isVertex(c) || refId(c)) continue;
        const t = shapeOf(c);
        if (!t || t === 'Result' || t === 'FlowArrow') continue;
        if (!out.includes(c)) out.push(c);
    }
    return out;
}

/** Add references to cells in a diagram layer, where they are in diagram 1 (call inside an update). */
function addRefs(model, layer, cells) {
    const have = new Set((model.getChildren(layer) || []).map(refId));
    let n = 0;
    for (const c of cells) {
        if (have.has(c.id)) continue;
        const g = c.geometry ? c.geometry.clone() : new mxGeometry(0, 0, 40, 40);
        const st = styleMap(c.style);
        const own = ['rotation', 'flipH', 'flipV'].filter((k) => st[k] != null).map((k) => `${k}=${st[k]}`);
        const ref = new mxCell('', g, ['sldRef=' + c.id, ...own].join(';') + ';');
        ref.setVertex(true);
        model.add(layer, ref);
        n++;
    }
    return n;
}

/** A new diagram showing the given elements (one undo step). Returns the layer, or null. */
export function createDiagram(model, name, cells) {
    const els = placeable(model, cells);
    if (!els.length) return null;
    let layer;
    model.beginUpdate();
    try {
        layer = new mxCell(name, null, 'sldDiagram=' + encodeURIComponent(name) + ';');
        model.add(model.getRoot(), layer);
        model.setVisible(layer, false);
        addRefs(model, layer, els);
    } finally {
        model.endUpdate();
    }
    return layer;
}

/** Show more elements in a diagram (one undo step). Returns how many were added. */
export function addToDiagram(model, layer, cells) {
    let n = 0;
    model.beginUpdate();
    try { n = addRefs(model, layer, placeable(model, cells)); } finally { model.endUpdate(); }
    return n;
}

export function renameDiagram(model, layer, name) {
    model.beginUpdate();
    try {
        model.setValue(layer, name);
        model.setStyle(layer, String(layer.style || '').replace(DIAG_RE, (m) => m.replace(/sldDiagram=[^;]*/, 'sldDiagram=' + encodeURIComponent(name))));
    } finally {
        model.endUpdate();
    }
}

export function deleteDiagram(model, layer) {
    model.beginUpdate();
    try { model.remove(layer); } finally { model.endUpdate(); }
}

/** References to any of these network cells, in every diagram. */
export function refsTo(model, cells) {
    const ids = new Set(cells.map((c) => c.id));
    const out = [];
    for (const layer of listDiagrams(model)) {
        for (const r of model.getChildren(layer) || []) if (ids.has(refId(r))) out.push(r);
    }
    return out;
}

/**
 * Items of one sub-diagram, in the shapes PrimaryDiagramSource gives. An element item's id is its
 * reference's id (moves, rotations and deletes act on the reference); its cell is the network cell.
 */
export class SubDiagramSource extends PrimaryDiagramSource {
    constructor(graph, layer) {
        super(graph);
        this.layer = layer;
        this.sub = true;
        this.name = diagramName(layer) || 'Diagram';
        this._refOf = new Map();   // network id -> reference cell
    }

    invalidate() {
        super.invalidate();
        this._refOf = new Map();
        for (const r of this.model.getChildren(this.layer) || []) {
            const id = refId(r);
            if (id && this.model.getCell(id)) this._refOf.set(id, r);
        }
    }

    /** A network cell shown here is placed at its reference; its children follow it. */
    bounds(cell) {
        const ref = cell && this._refOf.get(cell.id);
        if (ref) {
            const hit = this._bounds.get(cell.id);
            if (hit) return hit;
            const g = ref.geometry || { x: 0, y: 0, width: 0, height: 0 };
            const b = { x: g.x, y: g.y, w: g.width, h: g.height };
            this._bounds.set(cell.id, b);
            return b;
        }
        return super.bounds(cell);
    }

    /** The network cell's style with the reference's rotation and flips. */
    shownStyle(net, ref) {
        const st = styleMap(net.style), rs = styleMap(ref.style);
        for (const k of ['rotation', 'flipH', 'flipV']) { if (rs[k] != null) st[k] = rs[k]; else delete st[k]; }
        return st;
    }

    *items() {
        if (!this.model.contains(this.layer)) return;
        this.invalidate();
        const shown = new Set();
        for (const [id, ref] of this._refOf) {
            const net = this.model.getCell(id);
            const it = this.element(net);
            const st = this.shownStyle(net, ref);
            Object.assign(it, { id: ref.id, ref, style: st, rot: parseFloat(st.rotation) || 0, flipH: st.flipH === '1', flipV: st.flipV === '1' });
            shown.add(net);
            yield it;
        }
        // wires between two shown elements, routed square around the others
        const boxes = [...this._refOf.keys()].map((id) => this.bounds(this.model.getCell(id)));
        const seen = new Set();
        for (const net of shown) {
            for (const e of this.model.getEdges(net) || []) {
                if (seen.has(e.id) || !this.model.isVisible(e)) continue;
                seen.add(e.id);
                const s = this.top(this.model.getTerminal(e, true)), t = this.top(this.model.getTerminal(e, false));
                if (!s || !t || !shown.has(s) || !shown.has(t) || shapeOf(e) === 'Result') continue;
                const w = this.subWire(e, s, t, boxes);
                if (w) yield w;
            }
        }
    }

    /** The top-level network cell a terminal belongs to. */
    top(cell) {
        let c = cell;
        while (c && this.model.isVertex(this.model.getParent(c))) c = this.model.getParent(c);
        return c;
    }

    /** One wire: its ends as on diagram 1 (the same terminal), its route its own. */
    subWire(edge, s, t, boxes) {
        const st = styleMap(edge.style);
        const proxy = (net) => ({ id: net.id, style: Object.entries(this.shownStyle(net, this._refOf.get(net.id))).map(([k, v]) => `${k}=${v}`).join(';') });
        const cs = this.centre(s), ct = this.centre(t);
        const a = this.terminalPoint(proxy(s), st, 'exit', ct), z = this.terminalPoint(proxy(t), st, 'entry', cs);
        if (!a || !z) return null;
        const da = this.leave(s, a, z), dz = this.leave(t, z, a);
        const bs = this.bounds(s), bt = this.bounds(t);
        const obs = boxes.filter((b) => b && b !== bs && b !== bt && b.w && b.h).map((b) => ({ x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h }));
        let points;
        if ((Math.abs(a.x - z.x) < 0.5 || Math.abs(a.y - z.y) < 0.5)) points = [a, z];
        else {
            try { points = findRoute(a, da, z, dz, obs); } catch (e) { points = null; }
            if (!points || points.length < 2) points = [a, { x: a.x, y: z.y }, z];
        }
        return { kind: 'wire', id: 'sub:' + edge.id, cell: edge, type: shapeOf(edge), points, style: st, children: this.wireChildren(edge, points) };
    }

    /** Direction a wire leaves an element's terminal: away from its centre, or across a bus toward the other end. */
    leave(cell, p, other) {
        const t = shapeOf(cell);
        if (t === 'Bus' || t === 'DC Bus' || styleMap(cell.style).shape === 'line') return { x: 0, y: other.y < p.y ? -1 : 1 };
        const c = this.centre(cell);
        const dx = p.x - c.x, dy = p.y - c.y;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return { x: 0, y: other.y < p.y ? -1 : 1 };
        return Math.abs(dy) >= Math.abs(dx) ? { x: 0, y: Math.sign(dy) } : { x: Math.sign(dx), y: 0 };
    }
}
