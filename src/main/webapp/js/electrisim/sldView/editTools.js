/**
 * Editing aids for the new SLD view (SLD plan §4 "must have": grid snapping, alignment guides,
 * distribute/align, rotate and flip).
 *
 * - Guides: while elements are dragged, their centres and terminals (and a bar's line and ends)
 *   snap to those of the other elements in view, and a guide line shows what they lined up with.
 * - Align and distribute the selected elements; flip them horizontally or vertically.
 * Every change goes through the view's moveCells or model.setStyle inside one model update, so it is
 * one undo step and the old canvas follows.
 */

import { portPoint } from './ports.js';
import { autoWiresOf, routeWires } from './router.js';

const BUS_TYPES = new Set(['Bus', 'DC Bus']);
const MAX_TARGET_ITEMS = 3000;
const MAX_MOVING_ITEMS = 40;

const isBusItem = (it) => BUS_TYPES.has(it.type) || (it.style && it.style.shape === 'line');

/** Axis-aligned box of an element item, rotation included. */
export function itemBox(it) {
    const r = (((it.rot || 0) % 180) + 180) % 180;
    if (Math.abs(r - 90) < 1) {
        const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
        return { x: cx - it.h / 2, y: cy - it.w / 2, w: it.h, h: it.w };
    }
    return { x: it.x, y: it.y, w: it.w, h: it.h };
}

/** Points of an element that others line up with: centre and terminals; a bar's line and ends. */
function keyPoints(view, it) {
    const b = itemBox(it);
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    if (isBusItem(it)) {
        return b.w >= b.h
            ? [{ x: b.x, y: cy }, { x: b.x + b.w, y: cy }, { x: cx, y: cy }]
            : [{ x: cx, y: b.y }, { x: cx, y: b.y + b.h }, { x: cx, y: cy }];
    }
    const pts = [{ x: cx, y: cy }];
    const e = view.endOf(it);
    for (const p of (e && e.ports) || []) pts.push(portPoint(it, p));
    return pts;
}

function elementItems(view, filter) {
    const out = [];
    for (const n of view.nodes.values()) {
        const it = n.item;
        if (!it || it.kind !== 'element' || !it.type || /^Result/.test(it.type)) continue;
        if (filter && !filter(it)) continue;
        out.push(it);
    }
    return out;
}

/**
 * Start of a drag: the points the moving elements can snap with, and the points of the elements
 * around them (in view) they can snap to.
 */
export function guideSession(view, movingCells) {
    const ids = new Set(movingCells.map((c) => c.id));
    const vb = view.viewBox ? view.viewBox() : null;
    const inView = (it) => !vb || (it.x < vb.x + vb.w && it.x + it.w > vb.x && it.y < vb.y + vb.h && it.y + it.h > vb.y);
    const moving = elementItems(view, (it) => ids.has(it.id)).slice(0, MAX_MOVING_ITEMS);
    const others = elementItems(view, (it) => !ids.has(it.id) && inView(it)).slice(0, MAX_TARGET_ITEMS);
    const refs = [];
    for (const it of moving) refs.push(...keyPoints(view, it));
    const targets = [];
    for (const it of others) targets.push(...keyPoints(view, it));
    return { refs, targets };
}

/**
 * Snap a drag offset (dx, dy) so a moving point lines up with a target point, per axis, when one is
 * within tol (diagram units). Returns the offset to use and the guide lines to draw.
 */
export function snapToGuides(session, dx, dy, tol) {
    let best = { x: null, y: null };
    for (const r of session.refs) {
        const rx = r.x + dx, ry = r.y + dy;
        for (const t of session.targets) {
            const ex = Math.abs(t.x - rx);
            if (ex <= tol && (!best.x || ex < best.x.err)) best.x = { err: ex, d: t.x - r.x, t, r };
            const ey = Math.abs(t.y - ry);
            if (ey <= tol && (!best.y || ey < best.y.err)) best.y = { err: ey, d: t.y - r.y, t, r };
        }
    }
    const out = { dx, dy, lines: [], snappedX: !!best.x, snappedY: !!best.y };
    if (best.x) out.dx = best.x.d;
    if (best.y) out.dy = best.y.d;
    if (best.x) {
        const x = best.x.t.x;
        // every moving point now on this x, and every target on it, spans the guide
        let y0 = Infinity, y1 = -Infinity;
        for (const r of session.refs) if (Math.abs(r.x + out.dx - x) < 0.5) { y0 = Math.min(y0, r.y + out.dy); y1 = Math.max(y1, r.y + out.dy); }
        for (const t of session.targets) if (Math.abs(t.x - x) < 0.5) { y0 = Math.min(y0, t.y); y1 = Math.max(y1, t.y); }
        out.lines.push({ x1: x, y1: y0, x2: x, y2: y1 });
    }
    if (best.y) {
        const y = best.y.t.y;
        let x0 = Infinity, x1 = -Infinity;
        for (const r of session.refs) if (Math.abs(r.y + out.dy - y) < 0.5) { x0 = Math.min(x0, r.x + out.dx); x1 = Math.max(x1, r.x + out.dx); }
        for (const t of session.targets) if (Math.abs(t.y - y) < 0.5) { x0 = Math.min(x0, t.x); x1 = Math.max(x1, t.x); }
        out.lines.push({ x1: x0, y1: y, x2: x1, y2: y });
    }
    return out;
}

/** Selected top-level elements (not wires, labels or result boxes) with their view items. */
function selectedElements(view) {
    const out = [];
    const seen = new Set();
    for (const c of view.graph.getSelectionCells()) {
        const top = view.topLevel(c);
        if (!top || seen.has(top.id) || !view.model.isVertex(top)) continue;
        seen.add(top.id);
        const n = view.nodes.get(top.id);
        if (n && n.item && n.item.kind === 'element' && n.item.type && !/^Result/.test(n.item.type)) out.push({ cell: top, it: n.item });
    }
    return out;
}

/** Moves of single cells as one undo step (each through the view's moveCells, wires included). */
function moveEach(view, moves) {
    const todo = moves.filter((m) => Math.abs(m.dx) > 0.01 || Math.abs(m.dy) > 0.01);
    if (!todo.length) return 0;
    view.model.beginUpdate();
    try {
        for (const m of todo) { view.source.invalidate(); view.moveCells([m.cell], m.dx, m.dy); }
    } finally {
        view.model.endUpdate();
    }
    return todo.length;
}

/**
 * Align the selected elements: left, center, right (x) or top, middle, bottom (y), to the
 * selection's own extreme or middle. Returns how many moved, or -1 if fewer than two are selected.
 */
export function alignSelection(view, how) {
    const sel = selectedElements(view);
    if (sel.length < 2) return -1;
    const boxes = sel.map((s) => ({ ...s, b: itemBox(s.it) }));
    const minX = Math.min(...boxes.map((s) => s.b.x)), maxX = Math.max(...boxes.map((s) => s.b.x + s.b.w));
    const minY = Math.min(...boxes.map((s) => s.b.y)), maxY = Math.max(...boxes.map((s) => s.b.y + s.b.h));
    // centre/middle: line up on the first-selected element, the way a column is usually built
    const anchor = boxes[0].b;
    const moves = boxes.map(({ cell, b }) => {
        let dx = 0, dy = 0;
        if (how === 'left') dx = minX - b.x;
        else if (how === 'right') dx = maxX - (b.x + b.w);
        else if (how === 'center') dx = (anchor.x + anchor.w / 2) - (b.x + b.w / 2);
        else if (how === 'top') dy = minY - b.y;
        else if (how === 'bottom') dy = maxY - (b.y + b.h);
        else if (how === 'middle') dy = (anchor.y + anchor.h / 2) - (b.y + b.h / 2);
        return { cell, dx: Math.round(dx), dy: Math.round(dy) };
    });
    return moveEach(view, moves);
}

/**
 * Distribute the selected elements so the gaps between them are equal, along x ('h') or y ('v'),
 * keeping the two outermost in place. Returns how many moved, or -1 if fewer than three are selected.
 */
export function distributeSelection(view, axis) {
    const sel = selectedElements(view);
    if (sel.length < 3) return -1;
    const h = axis === 'h';
    const boxes = sel.map((s) => ({ ...s, b: itemBox(s.it) }))
        .sort((p, q) => (h ? p.b.x + p.b.w / 2 - (q.b.x + q.b.w / 2) : p.b.y + p.b.h / 2 - (q.b.y + q.b.h / 2)));
    const lo = (b) => (h ? b.x : b.y), size = (b) => (h ? b.w : b.h);
    const first = boxes[0].b, last = boxes[boxes.length - 1].b;
    const span = lo(last) + size(last) - lo(first);
    const total = boxes.reduce((s, x) => s + size(x.b), 0);
    const gap = (span - total) / (boxes.length - 1);
    let at = lo(first);
    const moves = boxes.map(({ cell, b }) => {
        const d = Math.round(at - lo(b));
        at += size(b) + gap;
        return h ? { cell, dx: d, dy: 0 } : { cell, dx: 0, dy: d };
    });
    return moveEach(view, moves);
}

/** Flip the selected elements (not bars) horizontally ('h') or vertically ('v'); re-route their wires. */
export function flipSelection(view, axis) {
    const sel = selectedElements(view).filter((s) => !isBusItem(s.it));
    if (!sel.length) return 0;
    const key = axis === 'h' ? 'flipH' : 'flipV';
    view.model.beginUpdate();
    try {
        for (const { cell } of sel) {
            const st = String(cell.style || '');
            const on = new RegExp('(?:^|;)\\s*' + key + '=1').test(st);
            view.model.setStyle(cell, mxUtils.setStyle(st, key, on ? null : 1));
        }
        view.source.invalidate();
        const wires = autoWiresOf(view, sel.map((s) => s.cell));
        if (wires.length) routeWires(view, wires);
    } finally {
        view.model.endUpdate();
    }
    return sel.length;
}
