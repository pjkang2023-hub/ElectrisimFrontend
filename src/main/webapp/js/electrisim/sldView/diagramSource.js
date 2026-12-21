/**
 * Diagram sources for the new SLD view (SLD plan §2 and decision 2 in §8).
 *
 * The view never walks cells itself: it asks a diagram source for items. Each item names the
 * network cell it stands for, so selection, data windows and results always resolve to the
 * network cell, whichever diagram shows it.
 *
 * PrimaryDiagramSource is diagram 1: the network cells as drawn today. Later sources (one per
 * extra diagram layer of `sldRef` cells) give the same item shapes from their own geometry.
 *
 * Item shapes
 *   element: { kind: 'element', id, cell, type, x, y, w, h, rot, flipH, flipV, style, children: [...] }
 *     child: { kind: 'label' | 'result', id, cell, x, y, w, h, text, visible, style }
 *   wire:    { kind: 'wire', id, cell, type, points: [{x, y}, ...], style }
 * All coordinates are model units (the old canvas at zoom 1, no translate).
 */

export const shapeOf = (cell) => {
    const m = /(?:^|;)\s*shapeELXXX=([^;]*)/.exec(String(cell?.style || ''));
    return m ? m[1].trim() : '';
};

export function styleMap(style) {
    const out = {};
    for (const part of String(style || '').split(';')) {
        const i = part.indexOf('=');
        if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    return out;
}

const num = (v, d = 0) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : d;
};

/** Text of a cell as the old canvas shows it, without HTML. */
function cellText(graph, cell) {
    let t = '';
    try {
        t = graph ? graph.convertValueToString(cell) : '';
    } catch (e) {
        t = '';
    }
    if (t == null) t = '';
    t = String(t);
    if (/<[a-z][\s\S]*>/i.test(t)) {
        t = t.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p)>/gi, '\n').replace(/<[^>]+>/g, '');
        const d = document.createElement('textarea');
        d.innerHTML = t;
        t = d.value;
    }
    return t.split('\n').map((s) => s.trim()).filter((s, i, a) => s || (i > 0 && i < a.length - 1)).join('\n');
}

export class PrimaryDiagramSource {
    constructor(graph) {
        this.graph = graph;
        this.model = graph.getModel();
        this.name = 'Diagram 1';
        this._bounds = new Map();
    }

    /** Absolute bounds of a vertex in model units (children of a vertex are placed in it). */
    bounds(cell) {
        if (!cell) return null;
        const hit = this._bounds.get(cell.id);
        if (hit) return hit;
        const g = this.model.getGeometry(cell);
        const parent = this.model.getParent(cell);
        let ox = 0, oy = 0, pw = 0, ph = 0;
        const pIsShape = parent && this.model.isVertex(parent);
        if (pIsShape) {
            const pb = this.bounds(parent);
            if (pb) { ox = pb.x; oy = pb.y; pw = pb.w; ph = pb.h; }
        }
        let b;
        if (!g) {
            b = { x: ox, y: oy, w: 0, h: 0 };
        } else if (g.relative && pIsShape) {
            const off = g.offset || { x: 0, y: 0 };
            b = { x: ox + g.x * pw + off.x, y: oy + g.y * ph + off.y, w: g.width, h: g.height };
        } else {
            b = { x: ox + g.x, y: oy + g.y, w: g.width, h: g.height };
        }
        this._bounds.set(cell.id, b);
        return b;
    }

    /** Forget cached bounds (call before reading items after a model change). */
    invalidate() {
        this._bounds.clear();
    }

    /** Every top-level element and wire of the diagram. */
    *items() {
        this.invalidate();
        const root = this.model.getRoot();
        for (const layer of this.model.getChildren(root) || []) {
            if (!this.model.isVisible(layer)) continue;
            if (/(?:^|;)\s*sldDiagram=/.test(String(layer.style || ''))) continue;   // extra diagrams (decision 2)
            for (const cell of this.model.getChildren(layer) || []) {
                const item = this.item(cell);
                if (item) yield item;
            }
        }
    }

    /** The item for one top-level cell, or null when it is not drawn by the view. */
    item(cell) {
        if (!cell || !this.model.isVisible(cell)) return null;
        if (this.model.isEdge(cell)) return this.wire(cell);
        if (this.model.isVertex(cell)) {
            // the old canvas's flow-arrow cells: the view draws its own arrows (flowResults.js)
            if (/(?:^|;)\s*shapeELXXX=FlowArrow(?:;|$)/.test(String(cell.style || ''))) return null;
            return this.element(cell);
        }
        return null;
    }

    element(cell) {
        const type = shapeOf(cell);
        const st = styleMap(cell.style);
        const b = this.bounds(cell);
        const children = [];
        for (const ch of this.model.getChildren(cell) || []) {
            if (!this.model.isVertex(ch)) continue;
            const t = shapeOf(ch);
            if (t && t !== 'Result' && t !== 'FaultMarker') continue;   // nested elements are not drawn as text
            const cb = this.bounds(ch);
            const cs = styleMap(ch.style);
            // A name pinned to a point beside its element (bus names: the bar's left end, align=right) reads
            // away from that point and is centred on it vertically, as the old canvas draws it.
            const side = !cb.w && !cb.h && (cs.align === 'right' ? 'end' : cs.align === 'left' ? 'start' : null);
            children.push({
                kind: t === 'Result' ? 'result' : (t === 'FaultMarker' ? 'fault' : 'label'),
                id: ch.id,
                cell: ch,
                x: cb.x, y: cb.y, w: cb.w, h: cb.h,
                text: cellText(this.graph, ch),
                visible: this.model.isVisible(ch),
                style: cs,
                anchor: side || null,
            });
        }
        return {
            kind: 'element',
            id: cell.id,
            cell,
            type: type || (st.shape === 'line' ? 'Bus' : ''),
            x: b.x, y: b.y, w: b.w, h: b.h,
            rot: num(st.rotation),
            flipH: st.flipH === '1',
            flipV: st.flipV === '1',
            style: st,
            text: type ? '' : cellText(this.graph, cell),
            resultText: type === 'Result' ? cellText(this.graph, cell) : '',
            children,
        };
    }

    /** Point where a wire meets a terminal: the style's exit/entry fraction, else the box edge. */
    terminalPoint(cell, st, prefix, toward) {
        const b = this.bounds(cell);
        if (!b) return null;
        const tst = styleMap(cell.style);
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        let p;
        const fx = st[prefix + 'X'], fy = st[prefix + 'Y'];
        if (fx != null && fy != null && fx !== '' && fy !== '') {
            let px = num(fx), py = num(fy);
            if (tst.flipH === '1') px = 1 - px;
            if (tst.flipV === '1') py = 1 - py;
            p = { x: b.x + px * b.w + num(st[prefix + 'Dx']), y: b.y + py * b.h + num(st[prefix + 'Dy']) };
        } else if (tst.shape === 'line' || shapeOf(cell) === 'Bus' || shapeOf(cell) === 'DC Bus') {
            const x = toward ? Math.min(b.x + b.w, Math.max(b.x, toward.x)) : cx;
            p = { x, y: cy };
        } else if (toward) {
            const dx = toward.x - cx, dy = toward.y - cy;
            if (!dx && !dy) p = { x: cx, y: cy };
            else {
                const sx = dx ? (b.w / 2) / Math.abs(dx) : Infinity;
                const sy = dy ? (b.h / 2) / Math.abs(dy) : Infinity;
                const s = Math.min(sx, sy, 1);
                p = { x: cx + dx * s, y: cy + dy * s };
            }
        } else {
            p = { x: cx, y: cy };
        }
        const r = num(tst.rotation);
        if (r) {
            const a = (r * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
            const dx = p.x - cx, dy = p.y - cy;
            p = { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
        }
        return p;
    }

    /** Route as the old canvas computed it, in model units (exact while both views are open). */
    legacyRoute(cell) {
        const view = this.graph.view;
        const state = view && view.getState(cell);
        if (!state || !state.absolutePoints || state.absolutePoints.length < 2) return null;
        const s = view.scale || 1, t = view.translate || { x: 0, y: 0 };
        const pts = [];
        for (const p of state.absolutePoints) {
            if (!p) return null;
            pts.push({ x: p.x / s - t.x, y: p.y / s - t.y });
        }
        return pts;
    }

    wire(cell) {
        const st = styleMap(cell.style);
        let points = this.legacyRoute(cell);
        if (!points) {
            const g = this.model.getGeometry(cell);
            const way = (g && g.points ? g.points : []).map((p) => ({ x: p.x, y: p.y }));
            const src = this.model.getTerminal(cell, true), trg = this.model.getTerminal(cell, false);
            const a = src ? this.terminalPoint(src, st, 'exit', way[0] || (trg && this.centre(trg)))
                : (g && g.sourcePoint ? { x: g.sourcePoint.x, y: g.sourcePoint.y } : null);
            const z = trg ? this.terminalPoint(trg, st, 'entry', way[way.length - 1] || (src && this.centre(src)))
                : (g && g.targetPoint ? { x: g.targetPoint.x, y: g.targetPoint.y } : null);
            if (!a || !z) return null;
            points = orthogonal([a, ...way, z], st.edgeStyle === 'orthogonalEdgeStyle' || !st.edgeStyle);
        }
        const type = shapeOf(cell);
        const item = { kind: 'wire', id: cell.id, cell, type, points, style: st, children: this.wireChildren(cell, points) };
        if (type === 'Result') {
            // A line's result box is an invisible edge along the line, its text the edge label.
            const g = this.model.getGeometry(cell);
            const mid = midpoint(points);
            const off = (g && g.offset) || { x: 0, y: 0 };
            item.resultText = cellText(this.graph, cell);
            item.labelAt = { x: mid.x + off.x, y: mid.y + off.y };
        }
        return item;
    }

    /**
     * Labels and result boxes hung on a wire. A relative child of an edge sits at fraction
     * (x + 1) / 2 along the route, y units across it, plus its offset (as on the old canvas).
     */
    wireChildren(edge, points) {
        const out = [];
        for (const ch of this.model.getChildren(edge) || []) {
            if (!this.model.isVertex(ch)) continue;
            const t = shapeOf(ch);
            if (t && t !== 'Result') continue;
            const g = this.model.getGeometry(ch);
            if (!g) continue;
            let x, y;
            if (g.relative) {
                const at = pointAlong(points, (g.x + 1) / 2);
                const off = g.offset || { x: 0, y: 0 };
                x = at.x + at.nx * g.y + off.x;
                y = at.y + at.ny * g.y + off.y;
            } else {
                x = g.x; y = g.y;
            }
            out.push({
                kind: t === 'Result' ? 'result' : 'label', id: ch.id, cell: ch,
                x, y, w: g.width || 0, h: g.height || 0,
                text: cellText(this.graph, ch), visible: this.model.isVisible(ch),
                style: styleMap(ch.style), centred: true,
            });
        }
        return out;
    }

    centre(cell) {
        const b = this.bounds(cell);
        return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : null;
    }
}

/** Point at fraction f (0..1) of a polyline's length, with the unit normal of that segment. */
export function pointAlong(points, f) {
    let total = 0;
    for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    let left = total * Math.min(1, Math.max(0, f));
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (d > 0 && (d >= left || i === points.length - 1)) {
            const k = Math.min(1, left / d);
            return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, nx: -(b.y - a.y) / d, ny: (b.x - a.x) / d };
        }
        left -= d;
    }
    const p = points[0] || { x: 0, y: 0 };
    return { x: p.x, y: p.y, nx: 0, ny: 0 };
}

/** Point halfway along a polyline (where the old canvas centres an edge label). */
export function midpoint(points) {
    let total = 0;
    for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    let left = total / 2;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (d >= left && d > 0) return { x: a.x + (b.x - a.x) * (left / d), y: a.y + (b.y - a.y) * (left / d) };
        left -= d;
    }
    return points[0] || { x: 0, y: 0 };
}

/** Insert elbows so every segment is horizontal or vertical (vertical first off a terminal). */
export function orthogonal(points, on = true) {
    if (!on || points.length < 2) return points;
    const out = [points[0]];
    for (let i = 1; i < points.length; i++) {
        const a = out[out.length - 1], b = points[i];
        if (Math.abs(a.x - b.x) > 0.5 && Math.abs(a.y - b.y) > 0.5) {
            out.push(i === 1 ? { x: a.x, y: b.y } : { x: b.x, y: a.y });
        }
        out.push(b);
    }
    return out;
}
