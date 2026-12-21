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
 *
 * Off-page connectors (SLD plan phase 4, 21 Dec 2026): a network wire with only one end shown is drawn as a
 * short stub ending in a connector flag, labelled with the far element and the diagram it is shown in
 * (another sub-diagram that has it, else Diagram 1). They are drawn, not stored: the network stays one, so
 * the studies see nothing new. Double-clicking a connector opens that diagram on the far element.
 *
 * Wire routes (21 Dec 2026): a wire's segments can be dragged in a sub-diagram as in Diagram 1. The route is
 * kept in the diagram's layer as a graphics-only cell, `sldWire=<network edge id>`, holding the bends, so
 * the network wire (and Diagram 1) is untouched. Its ends follow the elements; Delete resets it to automatic.
 */

import { PrimaryDiagramSource, shapeOf, styleMap } from './diagramSource.js';
import { findRoute, simplify } from './router.js';

const DIAG_RE = /(?:^|;)\s*sldDiagram=([^;]*)/;
const REF_RE = /(?:^|;)\s*sldRef=([^;]*)/;
const WIRE_RE = /(?:^|;)\s*sldWire=([^;]*)/;
const decode = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };

export const isDiagramLayer = (cell) => !!cell && DIAG_RE.test(String(cell.style || ''));
export const routeOf = (cell) => { const m = WIRE_RE.exec(String(cell && cell.style || '')); return m ? m[1].trim() : null; };
export const refId = (cell) => { const m = REF_RE.exec(String(cell && cell.style || '')); return m ? m[1].trim() : null; };
/** An element's name: its name attribute, else its label, else its type. */
export function elementName(graph, cell) {
    const v = cell && cell.value;
    let n = v && typeof v === 'object' && v.getAttribute ? (v.getAttribute('name') || '') : '';
    if (!n) { try { n = graph.convertValueToString(cell) || ''; } catch (e) { n = ''; } }
    return String(n).trim() || shapeOf(cell) || 'element';
}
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

/** The stored route cell of a network wire in a diagram, or null. */
export function routeCell(model, layer, edgeId) {
    return (model.getChildren(layer) || []).find((c) => routeOf(c) === edgeId) || null;
}

/** Keep a wire's route in a diagram (call inside an update): pts are the whole route, ends included. */
export function storeSubRoute(model, layer, edge, pts) {
    const g = new mxGeometry(0, 0, 0, 0);
    g.points = pts.map((p) => new mxPoint(p.x, p.y));
    const have = routeCell(model, layer, edge.id);
    if (have) { model.setGeometry(have, g); return have; }
    const c = new mxCell('', g, 'sldWire=' + edge.id + ';');
    model.add(layer, c);
    return c;
}

/** Back to the automatic route (call inside an update). Returns true when there was one. */
export function clearSubRoute(model, layer, edge) {
    const have = routeCell(model, layer, edge.id);
    if (have) model.remove(have);
    return !!have;
}

/** Move stored routes whose two ends both move by (dx, dy) (call inside an update). */
export function shiftSubRoutes(model, layer, movingNetIds, dx, dy) {
    for (const c of model.getChildren(layer) || []) {
        const id = routeOf(c), e = id && model.getCell(id);
        if (!e || !c.geometry || !c.geometry.points) continue;
        const top = (x) => { while (x && model.isVertex(model.getParent(x))) x = model.getParent(x); return x; };
        const s = top(model.getTerminal(e, true)), t = top(model.getTerminal(e, false));
        if (!s || !t || !movingNetIds.has(s.id) || !movingNetIds.has(t.id)) continue;
        const g = c.geometry.clone();
        g.points = g.points.map((p) => new mxPoint(p.x + dx, p.y + dy));
        model.setGeometry(c, g);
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
        this._routeOf = new Map();
        for (const r of this.model.getChildren(this.layer) || []) {
            const id = refId(r);
            if (id && this.model.getCell(id)) this._refOf.set(id, r);
            const w = routeOf(r);
            if (w && r.geometry && r.geometry.points && r.geometry.points.length >= 2) this._routeOf.set(w, r.geometry.points);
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
        const seen = new Set(), offs = [], used = [];
        for (const net of shown) {
            for (const e of this.model.getEdges(net) || []) {
                if (seen.has(e.id) || !this.model.isVisible(e)) continue;
                seen.add(e.id);
                const s = this.top(this.model.getTerminal(e, true)), t = this.top(this.model.getTerminal(e, false));
                if (!s || !t || shapeOf(e) === 'Result') continue;
                if (shown.has(s) && shown.has(t)) {
                    const w = this.subWire(e, s, t, boxes);
                    if (w) { used.push(w.points[0], w.points[w.points.length - 1]); yield w; }
                } else offs.push([e, shown.has(s) ? s : t, shown.has(s) ? t : s, shown.has(s)]);
            }
        }
        // off-page connectors last, each slid clear of the wires already there
        for (const [e, here, far, src] of offs) {
            const o = this.offPage(e, here, far, src, used);
            if (o) { used.push(o.points[0]); yield o; }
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
        const kept = this._routeOf && this._routeOf.get(edge.id);
        if (kept) {
            const points = fitRoute(kept, a, z);
            return { kind: 'wire', id: 'sub:' + edge.id, cell: edge, type: shapeOf(edge), points, style: st, children: this.wireChildren(edge, points), kept: true };
        }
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

    /** Where a far element is shown: another sub-diagram that has it, else Diagram 1 (layer null). */
    whereShown(cell) {
        for (const layer of listDiagrams(this.model)) {
            if (layer === this.layer) continue;
            const ref = (this.model.getChildren(layer) || []).find((r) => refId(r) === cell.id);
            if (ref) return { layer, ref, name: diagramName(layer) || 'Diagram' };
        }
        return { layer: null, ref: null, name: 'Diagram 1' };
    }

    /** A wire leaving this diagram: a stub from the shown terminal to an off-page connector. */
    offPage(edge, here, far, hereIsSource, used = []) {
        const st = styleMap(edge.style);
        const ref = this._refOf.get(here.id);
        const proxy = { id: here.id, style: Object.entries(this.shownStyle(here, ref)).map(([k, v]) => `${k}=${v}`).join(';') };
        const c = this.centre(here);
        if (!c) return null;
        // toward the far element where Diagram 1 has it (references start where Diagram 1 has them)
        const fb = super.bounds(far);
        const toward = fb ? { x: fb.x + fb.w / 2, y: fb.y + fb.h / 2 } : { x: c.x, y: c.y + 400 };
        if (Math.abs(toward.y - c.y) < 1) toward.y = c.y + 400;
        let a = this.terminalPoint(proxy, st, hereIsSource ? 'exit' : 'entry', toward);
        if (!a) return null;
        const b0 = this.bounds(here), isBus = ['Bus', 'DC Bus'].includes(shapeOf(here)) || styleMap(here.style).shape === 'line';
        const clash = (p) => used.some((u) => Math.abs(u.x - p.x) < 14 && Math.abs(u.y - p.y) < 14);
        if (isBus && b0 && clash(a)) {
            // slide along the bus, nearest free place first
            for (let k = 1; k < 40; k++) {
                const x = a.x + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 16;
                if (x < b0.x + 4 || x > b0.x + b0.w - 4) continue;
                if (!clash({ x, y: a.y })) { a = { x, y: a.y }; break; }
            }
        }
        const d = this.leave(here, a, toward.y === a.y ? { x: a.x, y: a.y + 400 } : toward);
        const len = 36;
        const b = { x: a.x + d.x * len, y: a.y + d.y * len };
        const name = elementName(this.graph, far);
        const where = this.whereShown(far);
        return {
            kind: 'wire', id: 'off:' + edge.id, cell: edge, type: shapeOf(edge), points: [a, b], style: st, children: [],
            offpage: { x: b.x, y: b.y, dx: d.x, dy: d.y, label: `${name}\n\u2192 ${where.name}`, far: far.id, layer: where.layer ? where.layer.id : null, ref: where.ref ? where.ref.id : null },
        };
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

/** A kept route with its ends moved to where the terminals are now, its first and last legs kept square. */
function fitRoute(kept, a, z) {
    const p = kept.map((q) => ({ x: q.x, y: q.y }));
    const fix = (end, nb, to) => {
        if (p.length === 2) return;
        if (Math.abs(p[end].x - p[nb].x) < 0.5) p[nb].x = to.x; else p[nb].y = to.y;
        p[end] = { x: to.x, y: to.y };
    };
    if (p.length === 2) {
        if (Math.abs(a.x - z.x) < 0.5 || Math.abs(a.y - z.y) < 0.5) return [a, z];
        return [a, { x: a.x, y: z.y }, z];
    }
    fix(0, 1, a);
    fix(p.length - 1, p.length - 2, z);
    return simplify(p);
}
