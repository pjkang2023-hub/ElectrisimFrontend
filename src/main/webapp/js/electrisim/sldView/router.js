/**
 * Orthogonal wire routing for the new SLD view (SLD plan §4 and Q4: our own grid A* router).
 *
 * A route leaves each terminal at right angles to the symbol (a bus: straight up or down, toward
 * the other end) and goes around every other symbol and bus bar with a margin. The search runs on a
 * sparse grid: the x and y lines through both ends and just outside each obstacle near the wire.
 * Cost is length plus a penalty per bend, so a route is short and has few bends.
 *
 * Routes are stored where the old canvas reads them: the bends as geometry.points with
 * edgeStyle=none, so both canvases draw the same wire. The style key sldRoute says who shaped it:
 *   sldRoute=auto    the router; re-routed when an end moves
 *   sldRoute=manual  a hand edit in the new view; kept until routed again
 * A wire without the key (every existing diagram) is left as it is until the Route command.
 */

import { shapeOf, styleMap } from './diagramSource.js';
import { BUS_TYPES, busPortInLine } from './ports.js';

const GRID = 10;
const MARGIN = 12;      // clearance kept around symbols and bars
const STUB = 20;        // straight run off a terminal before the first bend
const BEND = 40;        // cost of one bend, in px of length
const REACH = 240;      // obstacles further than this outside the two ends' box are ignored
const MAX_OBSTACLES = 200;
const OVERLAP = 3;      // extra cost per px run along another wire (spreads parallel wires)
const LANES = 3;        // lanes on each side of a symbol, GRID apart
const snap = (v) => Math.round(v / GRID) * GRID;

const isBus = (cell) => BUS_TYPES.has(shapeOf(cell)) || /(?:^|;)shape=line(?:;|$)/.test(String(cell?.style || ''));
const isResult = (cell) => /^Result/.test(shapeOf(cell));

export function routeMode(edge) {
    const m = /(?:^|;)\s*sldRoute=([^;]*)/.exec(String(edge?.style || ''));
    return m ? m[1].trim() : '';
}

/** Axis-aligned box of a vertex, rotation included (model units). */
function boxOf(src, cell) {
    const b = src.bounds(cell);
    if (!b) return null;
    const r = ((parseFloat(styleMap(cell.style).rotation) || 0) % 180 + 180) % 180;
    if (Math.abs(r - 90) < 1) {
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        return { x: cx - b.h / 2, y: cy - b.w / 2, w: b.h, h: b.w };
    }
    return b;
}

/** Symbols and bars a wire must go around: top-level element vertices, not result boxes. */
function obstacles(view, skip, area) {
    const model = view.model, src = view.source, out = [];
    const layer = (c) => { const p = model.getParent(c); return p && model.getParent(p) === model.getRoot(); };
    for (const id in model.cells) {
        const c = model.cells[id];
        if (!model.isVertex(c) || skip.has(c) || !layer(c) || !shapeOf(c) || isResult(c)) continue;
        const b = boxOf(src, c);
        if (!b || b.x > area.x1 || b.x + b.w < area.x0 || b.y > area.y1 || b.y + b.h < area.y0) continue;
        out.push({ x0: b.x - MARGIN, y0: b.y - MARGIN, x1: b.x + b.w + MARGIN, y1: b.y + b.h + MARGIN, bus: isBus(c) });
        if (out.length >= MAX_OBSTACLES) break;
    }
    return out;
}

/** One end of a wire: point, direction it leaves in, and whether it is on a bus. */
function endOfWire(view, edge, which, other) {
    const model = view.model, src = view.source;
    const cell = model.getTerminal(edge, which === 'exit');
    if (!cell) return null;
    const st = styleMap(edge.style);
    const p = src.terminalPoint(cell, st, which, other);
    if (!p) return null;
    const b = boxOf(src, cell);
    if (isBus(cell)) {
        const vertical = b && b.h > b.w;
        const dir = vertical ? { x: other && other.x < p.x ? -1 : 1, y: 0 } : { x: 0, y: other && other.y < p.y ? -1 : 1 };
        return { cell, p, dir, bus: true };
    }
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    let dx = p.x - cx, dy = p.y - cy;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && other) { dx = other.x - cx; dy = other.y - cy; }
    const dir = Math.abs(dy) >= Math.abs(dx) ? { x: 0, y: Math.sign(dy) || 1 } : { x: Math.sign(dx) || 1, y: 0 };
    return { cell, p, dir, bus: false };
}

/** Is the axis-parallel segment (x0,y0)-(x1,y1) clear of every obstacle interior? */
function clear(obs, x0, y0, x1, y1) {
    const lx = Math.min(x0, x1), hx = Math.max(x0, x1), ly = Math.min(y0, y1), hy = Math.max(y0, y1);
    for (const o of obs) {
        if (hx > o.x0 + 0.5 && lx < o.x1 - 0.5 && hy > o.y0 + 0.5 && ly < o.y1 - 0.5) return false;
    }
    return true;
}

/** Drop repeated and collinear points. */
export function simplify(pts) {
    const out = [];
    for (const p of pts) {
        const q = out[out.length - 1];
        if (q && Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5) continue;
        out.push({ x: p.x, y: p.y });
        while (out.length >= 3) {
            const [a, b, c] = out.slice(-3);
            const col = (Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5) || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5);
            if (!col) break;
            out.splice(out.length - 2, 1);
        }
    }
    return out;
}

/**
 * Orthogonal route from a (leaving along da) to z (arriving against dz), around obs.
 * Returns the full point list, ends included. Falls back to a plain dog-leg if boxed in.
 */
export function findRoute(a, da, z, dz, obs, taken = null) {
    const a1 = { x: a.x + da.x * STUB, y: a.y + da.y * STUB };
    const z1 = { x: z.x + dz.x * STUB, y: z.y + dz.y * STUB };
    const xs = new Set([a1.x, z1.x, snap((a1.x + z1.x) / 2)]);
    const ys = new Set([a1.y, z1.y, snap((a1.y + z1.y) / 2)]);
    for (const o of obs) {
        for (let k = 0; k < LANES; k++) { xs.add(o.x0 - k * GRID); xs.add(o.x1 + k * GRID); ys.add(o.y0 - k * GRID); ys.add(o.y1 + k * GRID); }
    }
    const X = [...xs].sort((p, q) => p - q), Y = [...ys].sort((p, q) => p - q);
    const nx = X.length, ny = Y.length;
    const xi = new Map(X.map((v, i) => [v, i])), yi = new Map(Y.map((v, i) => [v, i]));
    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const dirIndex = (d) => DIRS.findIndex(([x, y]) => x === Math.sign(d.x) && y === Math.sign(d.y));
    const start = { i: xi.get(a1.x), j: yi.get(a1.y), d: dirIndex(da) };
    const goal = { i: xi.get(z1.x), j: yi.get(z1.y), d: dirIndex({ x: -dz.x, y: -dz.y }) };
    const fallback = () => {
        const mid = Math.abs(da.y) ? [{ x: a1.x, y: z1.y }] : [{ x: z1.x, y: a1.y }];
        return simplify([a, a1, ...mid, z1, z]);
    };
    // The stubs themselves must be clear; if not, route from the terminal itself.
    if (!clear(obs, a.x, a.y, a1.x, a1.y) || !clear(obs, z.x, z.y, z1.x, z1.y)) return fallback();

    const key = (i, j, d) => (j * nx + i) * 4 + d;
    const cost = new Float64Array(nx * ny * 4).fill(Infinity);
    const prev = new Int32Array(nx * ny * 4).fill(-1);
    const h = (i, j) => Math.abs(X[i] - X[goal.i]) + Math.abs(Y[j] - Y[goal.j]);
    // Binary heap of [f, key].
    const heap = [];
    const push = (f, k) => {
        heap.push([f, k]);
        let n = heap.length - 1;
        while (n > 0) { const p = (n - 1) >> 1; if (heap[p][0] <= heap[n][0]) break; [heap[p], heap[n]] = [heap[n], heap[p]]; n = p; }
    };
    const pop = () => {
        const top = heap[0], last = heap.pop();
        if (heap.length) {
            heap[0] = last;
            let n = 0;
            for (;;) {
                const l = 2 * n + 1, r = l + 1;
                let m = n;
                if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
                if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
                if (m === n) break;
                [heap[m], heap[n]] = [heap[n], heap[m]]; n = m;
            }
        }
        return top;
    };
    const k0 = key(start.i, start.j, start.d);
    cost[k0] = 0;
    push(h(start.i, start.j), k0);
    let found = -1;
    while (heap.length) {
        const [, k] = pop();
        const d = k % 4, cellIdx = (k - d) / 4, i = cellIdx % nx, j = (cellIdx - i) / nx;
        const c = cost[k];
        if (i === goal.i && j === goal.j) {
            const total = c + (d === goal.d ? 0 : BEND);
            if (d === goal.d) { found = k; break; }
            // Arriving from the side: allowed, with a bend, if nothing better turns up.
            const kg = key(i, j, goal.d);
            if (total < cost[kg]) { cost[kg] = total; prev[kg] = k; push(total, kg); }
            continue;
        }
        for (let nd = 0; nd < 4; nd++) {
            const [sx, sy] = DIRS[nd];
            if (sx === -DIRS[d][0] && sy === -DIRS[d][1]) continue;   // no U-turn on the spot
            const ni = i + sx, nj = j + sy;
            if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
            if (!clear(obs, X[i], Y[j], X[ni], Y[nj])) continue;
            const len = Math.abs(X[ni] - X[i]) + Math.abs(Y[nj] - Y[j]);
            const nc = c + len + (nd === d ? 0 : BEND) + (taken ? OVERLAP * taken.overlap(X[i], Y[j], X[ni], Y[nj]) : 0);
            const nk = key(ni, nj, nd);
            if (nc < cost[nk]) { cost[nk] = nc; prev[nk] = k; push(nc + h(ni, nj), nk); }
        }
    }
    if (found < 0) return fallback();
    const mid = [];
    for (let k = found; k >= 0; k = prev[k]) {
        const d = k % 4, cellIdx = (k - d) / 4, i = cellIdx % nx, j = (cellIdx - i) / nx;
        mid.push({ x: X[i], y: Y[j] });
    }
    mid.reverse();
    return simplify([a, ...mid, z]);
}

/**
 * Route one wire and store it (call inside a model update). For a wire between a terminal and a
 * bus, the tap first slides along the bar to sit straight in line with the terminal when it can.
 */
export function routeEdge(view, edge, mode = 'auto', taken = null) {
    const model = view.model;
    const s = model.getTerminal(edge, true), t = model.getTerminal(edge, false);
    if (!s || !t) return false;
    alignBusTap(view, edge);
    let a = endOfWire(view, edge, 'exit', view.source.centre(t));
    let z = a && endOfWire(view, edge, 'entry', a.p);
    if (!a || !z) return false;
    a = endOfWire(view, edge, 'exit', z.p) || a;
    if (a.bus) a.dir = busDir(a, z.p);
    if (z.bus) z.dir = busDir(z, a.p);
    const area = {
        x0: Math.min(a.p.x, z.p.x) - REACH, x1: Math.max(a.p.x, z.p.x) + REACH,
        y0: Math.min(a.p.y, z.p.y) - REACH, y1: Math.max(a.p.y, z.p.y) + REACH,
    };
    const obs = obstacles(view, new Set([s, t]), area);
    const pts = (Math.abs(a.p.x - z.p.x) < 0.5 || Math.abs(a.p.y - z.p.y) < 0.5) && straightOk(a, z, obs)
        ? [a.p, z.p]
        : findRoute(a.p, a.dir, z.p, z.dir, obs, taken || takenFromView(view, edge.id));
    storeRoute(view, edge, pts, mode);
    if (taken) taken.add(edge.id, pts);
    return true;
}

function busDir(end, toward) {
    return Math.abs(end.dir.y) ? { x: 0, y: toward.y < end.p.y ? -1 : 1 } : { x: toward.x < end.p.x ? -1 : 1, y: 0 };
}

/** A straight wire is fine if it leaves both ends the right way and hits nothing. */
function straightOk(a, z, obs) {
    const dx = Math.sign(z.p.x - a.p.x), dy = Math.sign(z.p.y - a.p.y);
    if (a.dir.x !== dx || a.dir.y !== dy) return false;
    if (z.dir.x !== -dx || z.dir.y !== -dy) return false;
    return clear(obs, a.p.x, a.p.y, z.p.x, z.p.y);
}

/**
 * Segments already used by other wires, by line: vertical runs keyed by x, horizontal by y.
 * overlap() gives how many px of a new segment would lie on top of one of them.
 */
export class Taken {
    constructor() { this.v = new Map(); this.h = new Map(); this.byWire = new Map(); }
    static key(n) { return Math.round(n); }
    add(id, pts) {
        this.remove(id);
        const segs = [];
        for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1], b = pts[i];
            if (Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) >= 0.5) segs.push(['v', Taken.key(a.x), Math.min(a.y, b.y), Math.max(a.y, b.y)]);
            else if (Math.abs(a.y - b.y) < 0.5 && Math.abs(a.x - b.x) >= 0.5) segs.push(['h', Taken.key(a.y), Math.min(a.x, b.x), Math.max(a.x, b.x)]);
        }
        for (const sg of segs) {
            const m = sg[0] === 'v' ? this.v : this.h;
            if (!m.has(sg[1])) m.set(sg[1], []);
            m.get(sg[1]).push({ lo: sg[2], hi: sg[3], id });
        }
        this.byWire.set(id, segs);
    }
    remove(id) {
        for (const sg of this.byWire.get(id) || []) {
            const m = sg[0] === 'v' ? this.v : this.h;
            const list = m.get(sg[1]);
            if (list) m.set(sg[1], list.filter((r) => r.id !== id));
        }
        this.byWire.delete(id);
    }
    overlap(x0, y0, x1, y1) {
        const vert = Math.abs(x0 - x1) < 0.5;
        const list = (vert ? this.v : this.h).get(Taken.key(vert ? x0 : y0));
        if (!list || !list.length) return 0;
        const lo = vert ? Math.min(y0, y1) : Math.min(x0, x1), hi = vert ? Math.max(y0, y1) : Math.max(x0, x1);
        let n = 0;
        for (const r of list) n += Math.max(0, Math.min(hi, r.hi) - Math.max(lo, r.lo));
        return n;
    }
}

/** Routes of the other wires as drawn now (view items), for a single re-route. */
function takenFromView(view, except) {
    const t = new Taken();
    for (const [id, n] of view.nodes) {
        if (id === except || !n.item || n.item.kind !== 'wire' || n.item.type === 'Result' || !n.item.points) continue;
        t.add(id, n.item.points);
    }
    return t;
}

/** Write the bends of pts (ends excluded) as the wire's waypoints, with edgeStyle=none. */
export function storeRoute(view, edge, pts, mode) {
    const model = view.model;
    const g = model.getGeometry(edge);
    if (!g) return;
    const inner = simplify(pts).slice(1, -1);
    const ng = g.clone();
    ng.points = inner.length ? inner.map((p) => new mxPoint(p.x, p.y)) : null;
    model.setGeometry(edge, ng);
    let st = String(edge.style || '');
    st = mxUtils.setStyle(st, 'edgeStyle', 'none');
    st = mxUtils.setStyle(st, 'rounded', '0');
    st = mxUtils.setStyle(st, 'sldRoute', mode);
    if (st !== edge.style) model.setStyle(edge, st);
}

/** Slide a wire's bus tap so the wire can drop straight from the terminal at its other end. */
function alignBusTap(view, edge) {
    const model = view.model;
    for (const [side, other] of [['entry', 'exit'], ['exit', 'entry']]) {
        const bus = model.getTerminal(edge, side === 'exit');
        const far = model.getTerminal(edge, other === 'exit');
        if (!bus || !far || !isBus(bus) || isBus(far)) continue;
        const st = styleMap(edge.style);
        if (st[other + 'X'] == null) continue;   // the far end has no fixed terminal
        const q = view.source.terminalPoint(far, st, other, null);
        const b = view.source.bounds(bus);
        if (!q || !b) continue;
        const item = { x: b.x, y: b.y, w: b.w, h: b.h, rot: parseFloat(styleMap(bus.style).rotation) || 0 };
        const port = busPortInLine(item, q);
        if (!port) continue;
        let s = String(edge.style || '');
        s = mxUtils.setStyle(s, side + 'X', port.fx);
        s = mxUtils.setStyle(s, side + 'Y', port.fy);
        if (s !== edge.style) model.setStyle(edge, s);
        view.source.invalidate && view.source.invalidate();
    }
}

/** Wires on these vertices that the router owns (sldRoute=auto). */
export function autoWiresOf(view, vertices) {
    const out = new Set();
    for (const v of vertices) for (const e of view.model.getEdges(v) || []) {
        if (routeMode(e) === 'auto' && !isResult(e)) out.add(e);
    }
    return [...out];
}

/** Wires to route for the Route command: the selected wires, wires of selected elements, else all. */
export function wiresForRouteCommand(view) {
    const model = view.model, graph = view.graph;
    const isWire = (c) => model.isEdge(c) && !isResult(c) && model.getTerminal(c, true) && model.getTerminal(c, false);
    const sel = graph.getSelectionCells().map((c) => view.topLevel(c));
    const out = new Set();
    if (sel.length) {
        for (const c of sel) {
            if (isWire(c)) out.add(c);
            else if (model.isVertex(c)) for (const e of model.getEdges(c) || []) if (isWire(e)) out.add(e);
        }
    } else {
        for (const id in model.cells) if (isWire(model.cells[id])) out.add(model.cells[id]);
    }
    return [...out];
}

/** Route many wires as one undo step. Returns how many were routed. */
export function routeWires(view, edges) {
    let n = 0;
    const taken = takenFromView(view, null);
    for (const e of edges) taken.remove(e.id);     // these get new routes
    // Shortest first: they take the direct lanes, longer wires go around them.
    const span = (e) => { const s = view.source.centre(view.model.getTerminal(e, true)), t = view.source.centre(view.model.getTerminal(e, false)); return s && t ? Math.abs(s.x - t.x) + Math.abs(s.y - t.y) : 0; };
    const order = edges.slice().sort((p, q) => span(p) - span(q));
    view.model.beginUpdate();
    try {
        for (const e of order) {
            view.source.invalidate && view.source.invalidate();
            if (routeEdge(view, e, 'auto', taken)) n++;
        }
    } finally {
        view.model.endUpdate();
    }
    return n;
}

/**
 * Move segment i of a route (points incl. ends) sideways by d (model units) and return the new
 * point list. An end segment gets a short stub at the terminal first, so the terminal stays put
 * and the wire still leaves it straight.
 */
export function dragSegment(points, i, d) {
    let pts = points.map((p) => ({ x: p.x, y: p.y }));
    const last = pts.length - 2;
    const horiz = Math.abs(pts[i].y - pts[i + 1].y) < 0.5;
    const off = horiz ? { x: 0, y: d } : { x: d, y: 0 };
    const stubPoint = (from, to) => {
        const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
        const k = Math.min(len / 2, Math.max(GRID, Math.min(STUB, snap(len / 3)))) / len;
        return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
    };
    if (i === last) {
        const c = stubPoint(pts[i + 1], pts[i]);
        pts.splice(i + 1, 0, { ...c }, { ...c });
        // segment i is now (pts[i], pts[i+1]=c), still the same line
    }
    if (i === 0) {
        const c = stubPoint(pts[0], pts[1]);
        pts.splice(1, 0, { ...c }, { ...c });
        i = 2;
    }
    pts[i] = { x: pts[i].x + off.x, y: pts[i].y + off.y };
    pts[i + 1] = { x: pts[i + 1].x + off.x, y: pts[i + 1].y + off.y };
    return simplify(pts);
}
