/**
 * Optimal Arrange: a textbook single-line diagram.
 *
 *  - The buses form a tree from the grid (or the highest-voltage bus). Each bus is a horizontal bar on its
 *    depth's row. Subtrees pack row by row against each other's outline, so nothing crosses and a short
 *    branch tucks in beside a long feeder. A feeder that goes on for several buses runs straight down
 *    (its spine), each bus's loads hanging to the right of it, instead of stepping right at every bus.
 *  - Every wire is one straight vertical segment: the bar end of a wire is set to the exact x of the
 *    element under (or above) it, and waypoints are removed.
 *  - Elsewhere the feeder from above lands in the middle of its bar, between the drops below, so each
 *    level is balanced under the one above. Devices hang in columns wide enough for their result boxes.
 *  - Branches that close a ring run in a channel between rows, with right-angle bends only.
 *
 * Only cells move and edge ends change; what connects to what, and so every study's input, does not.
 * One model update: Edit > Undo takes the whole arrange back.
 */
import {
    readNetwork, shapeOf, pinAt, pinOf, setStyleKeys, point, attr,
    placeResultBoxesBeside, tidyResultBoxes, installResultBoxTidy, DEVICE_RANK,
} from './sldAutoLayout.js';
import { uniformSld } from './sldStyle.js';

const COL = 170;        // a hanging device and its result boxes
const RING_COL = 70;    // the drop of a ring branch
const PAD_L = 130;      // left end of a bar: its name above, its result box below
const PAD_R = 50;
const BAR_MIN = 280;
const GAP = 90;         // between sibling subtrees
const DROP = 80;        // bar to a device's pin
const ROW = 360;        // bar to bar under a row with a transformer or switches
const ROW_DEV = 250;    // ... with devices hanging, no transformer
const ROW_LINE = 170;   // ... with only lines to the row below
const TRACK = 16;       // ring channel to ring channel, under the row of its deeper end
const X0 = 180;       // room left of the first bar for its name
const Y0 = 260;         // room above the first bar for the grid

export const rotOf = (c) => { const m = /(?:^|;)rotation=([-0-9.]+)/.exec(String(c.style || '')); return m ? parseFloat(m[1]) : 0; };
const vnOf = (b) => { const v = parseFloat(attr(b, 'vn_kv')); return Number.isFinite(v) ? v : 0; };

/** The page position of a pin of a cell, at its present geometry and a rotation. */
export const pinPos = (cell, pin, rot) => pinAt(cell.geometry, pin.fx, pin.fy, rot === undefined ? rotOf(cell) : rot);

/** Move a vertex so that its pin lands on (x, y). */
export function moveTo(model, cell, pin, x, y) {
    const p = pinPos(cell, pin);
    const g = cell.geometry.clone();
    g.x += x - p.x;
    g.y += y - p.y;
    model.setGeometry(cell, g);
}

/** Turn a two-pin cell so that pin a is on top and pin b straight below it. */
export function orientVertical(model, cell, a, b) {
    const r0 = rotOf(cell);
    let best = null;
    // square angles only: a symbol saved at a slant (an imported network's 50.4 degrees) comes out straight
    for (const r of [0, 90, 180, 270]) {
        const pa = pinPos(cell, a, r), pb = pinPos(cell, b, r);
        const score = (pa.y < pb.y ? 0 : 1000) + Math.abs(pa.x - pb.x);
        if (!best || score < best.score) best = { r: ((r % 360) + 360) % 360, score };
    }
    if (best.r !== ((r0 % 360) + 360) % 360) model.setStyle(cell, setStyleKeys(cell.style, { rotation: best.r || null }));
}

/** A one-terminal device (grid, load, generator) wired from the side of its symbol: its wire moves to the
 * top or bottom centre, whichever faces its bus, so it can drop straight onto the bar. Symbols turned with
 * 'direction' (which the pin maths, reading only rotation, cannot follow) are set upright first. */
function centrePins(model, net) {
    model.beginUpdate();
    try {
        // elements between bars (transformers ...) turned with 'direction': upright; the layout turns them by rotation
        net.branches.forEach((br) => {
            if (br.cell.vertex && /(?:^|;)direction=(north|south|west)/.test(String(br.cell.style || ''))) {
                model.setStyle(br.cell, setStyleKeys(br.cell.style, { direction: null }));
            }
        });
        net.devices.forEach((d) => {
            const leg = d.term.legs[0];
            const p = pinOf(leg, d.cell);
            // direction=north/south/west turns the symbol's pin frame (an imported grid drawn 'north'): set it upright
            const turned = /(?:^|;)direction=(north|south|west)/.test(String(d.cell.style || ''));
            if (!p || !turned && (p.fy <= 0.1 || p.fy >= 0.9) && Math.abs(p.fx - 0.5) < 0.2) return;
            const r = ((rotOf(d.cell) % 180) + 180) % 180;
            if (r > 1 && r < 179) return;     // a turned symbol: its side pin may face the bar already
            if (turned) model.setStyle(d.cell, setStyleKeys(d.cell.style, { direction: null }));
            const bus = d.term.bus.geometry, g = d.cell.geometry;
            const above = g.y + g.height / 2 < bus.y + bus.height / 2;
            const side = leg.source === d.cell ? 'exit' : 'entry';
            model.setStyle(leg, setStyleKeys(leg.style, {
                [side + 'X']: 0.5, [side + 'Y']: above ? 1 : 0, [side + 'Dx']: 0, [side + 'Dy']: 0, [side + 'Perimeter']: 0,
            }));
        });
    } finally { model.endUpdate(); }
}

/** After a layout: a wire still drawn on a slant (a path the layout does not route, or bends left over from
 * the old drawing) is squared off: down from its first end, across halfway, down onto its other end.
 * Reads the drawn wires, so call it after the layout's model update has ended. Returns how many it squared. */
export function squareUp(graph, parent) {
    const model = graph.getModel(), view = graph.view;
    const k = view.scale, tr = view.translate;
    const toModel = (p) => ({ x: p.x / k - tr.x, y: p.y / k - tr.y });
    const slanted = (pts) => pts.some((p, i) => i > 0 && p && pts[i - 1]
        && Math.abs(p.x - pts[i - 1].x) > 2 && Math.abs(p.y - pts[i - 1].y) > 2);
    const todo = [];
    (graph.getChildCells(parent, false, true) || []).forEach((e) => {
        if (/(?:^|;)shapeELXXX=Result/.test(String(e.style || ''))) return;
        const st = view.getState(e);
        const pts = st && st.absolutePoints;
        if (!pts || pts.length < 2 || pts.some((p) => !p) || !slanted(pts)) return;
        const a = toModel(pts[0]), b = toModel(pts[pts.length - 1]);
        const my = (a.y + b.y) / 2;
        todo.push([e, Math.abs(a.y - b.y) < 4
            ? [point((a.x + b.x) / 2, a.y)]                      // ends level: a plain straight run
            : [point(a.x, my), point(b.x, my)]]);
    });
    if (!todo.length) return 0;
    model.beginUpdate();
    try {
        todo.forEach(([e, pts]) => {
            const g = e.geometry.clone();
            g.points = pts;
            model.setGeometry(e, g);
            if (!/(?:^|;)edgeStyle=none/.test(String(e.style || ''))) model.setStyle(e, setStyleKeys(e.style, { edgeStyle: 'none' }));
        });
    } finally { model.endUpdate(); }
    return todo.length;
}
window.squareUpSld = squareUp;

/** A wire's end on a bar, at page x; its other end keeps its pin. No waypoints. */
export function setBarEnd(model, edge, bus, x, points) {
    const g = bus.geometry;
    const side = edge.source === bus ? 'exit' : 'entry';
    const fx = Math.min(1, Math.max(0, (x - g.x) / g.width));
    model.setStyle(edge, setStyleKeys(edge.style, {
        [side + 'X']: +fx.toFixed(5), [side + 'Y']: 0.5, [side + 'Dx']: 0, [side + 'Dy']: 0, [side + 'Perimeter']: 0,
        edgeStyle: 'none', rounded: 0,
    }));
    const eg = (edge.geometry || new mxGeometry()).clone();
    eg.points = points && points.length ? points.map((p) => point(p.x, p.y)) : null;
    eg.relative = true;
    model.setGeometry(edge, eg);
}

/** The pin a leg uses on cell (from the leg's own style), or a sensible default. */
export const legPin = (edge, cell, dflt) => pinOf(edge, cell) || dflt;

export function arrangeSld(graph, parent) {
    // power-flow arrows sit where the wires were; the next study draws them again on the new wires
    if (typeof window.clearFlowArrows === 'function') { try { window.clearFlowArrows(graph); } catch (e) { console.warn('Flow arrows not cleared', e); } }
    window.__sldTimes = [['start', performance.now()]];
    // one model update for the whole arrange: drawn once at its end (a 1000-bus grid takes seconds to draw) and
    // undone in one step. The result boxes are tidied after it, against the drawing.
    const model = graph.getModel();
    let ok = false;
    model.beginUpdate();
    try {
        uniformSld(graph, parent);       // one symbol size class and one face first: pins move with the size
        window.__sldTimes.push(['uniform', performance.now()]);
        const net = readNetwork(graph, parent);
        window.__sldTimes.push(['readNetwork', performance.now()]);
        if (!net) return false;
        indexLineResults(graph, parent);
        try {
            ok = arrangeNet(graph, parent, net);
            if (ok) straightenJogs(graph, parent);
        } finally { dropLineResultIndex(parent); }
        window.__sldTimes.push(['straighten', performance.now()]);
    } finally {
        model.endUpdate();
    }
    window.__sldTimes.push(['draw', performance.now()]);
    if (!ok) return ok;
    try { tidyResultBoxes(graph, parent); } catch (e) { console.warn('Result box tidy failed', e); }
    installResultBoxTidy(graph);
    window.__sldTimes.push(['tidy', performance.now()]);
    return ok;
}

/**
 * Staircases out: a wire whose two ends sit a little apart (a sideways step between bars that overlap, or
 * between a device's pin and the bar below it) runs straight down instead, at an x free on the bar(s) and with
 * nothing else on its path. Shortest steps first; a wire that cannot go straight keeps its route.
 */
export function straightenJogs(graph, parent) {
    const model = graph.getModel();
    const kids = graph.getChildCells(parent, true, true) || [];
    const isBus = (c) => shapeOf(c) === 'Bus';
    const verts = kids.filter((c) => model.isVertex(c) && c.geometry && !c.geometry.relative);
    const edges = kids.filter((e) => model.isEdge(e) && e.source && e.target && shapeOf(e) !== 'Result'
        && e.source.parent === parent && e.target.parent === parent);
    const endOf = (e, c) => {
        const g = c.geometry;
        if (isBus(c)) { const p = pinOf(e, c); return { x: g.x + (p ? p.fx : 0.5) * g.width, y: g.y + g.height / 2 }; }
        const p = pinOf(e, c);
        return p ? pinPos(c, p) : { x: g.x + g.width / 2, y: g.y + g.height / 2 };
    };
    // the wires on each bar, by x
    const onBar = new Map();
    const addOn = (b, e, x) => { if (!onBar.has(b)) onBar.set(b, new Map()); onBar.get(b).set(e, x); };
    edges.forEach((e) => [e.source, e.target].forEach((c) => { if (isBus(c)) addOn(c, e, endOf(e, c).x); }));
    const freeOn = (b, x, e) => { for (const [o, ox] of onBar.get(b) || []) if (o !== e && Math.abs(ox - x) < 24) return false; return true; };
    // vertical runs already drawn, to keep wires from lying on top of each other
    const runsOf = (e) => {
        const a = endOf(e, e.source), b = endOf(e, e.target);
        const pts = [a, ...((e.geometry && e.geometry.points) || []), b], out = [];
        for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i].x - pts[i - 1].x) < 1)
            out.push({ x: pts[i].x, lo: Math.min(pts[i].y, pts[i - 1].y), hi: Math.max(pts[i].y, pts[i - 1].y) });
        return out;
    };
    const runs = new Map(edges.map((e) => [e, runsOf(e)]));
    const clear = (x, y0, y1, e, skip) => {
        const lo = Math.min(y0, y1) + 2, hi = Math.max(y0, y1) - 2;
        for (const v of verts) {
            if (skip.has(v)) continue;
            const g = v.geometry;
            if (x > g.x - 4 && x < g.x + g.width + 4 && g.y < hi && g.y + g.height > lo) return false;
        }
        for (const [o, rs] of runs) if (o !== e) for (const r of rs) if (Math.abs(r.x - x) < 12 && r.lo < hi && r.hi > lo) return false;
        return true;
    };
    const jobs = [];
    edges.forEach((e) => {
        const a = endOf(e, e.source), b = endOf(e, e.target);
        const d = Math.abs(a.x - b.x);
        if (d < 0.5 || Math.abs(a.y - b.y) < 20 || !(isBus(e.source) || isBus(e.target))) return;
        jobs.push({ e, d });
    });
    jobs.sort((p, q) => p.d - q.d);
    let fixed = 0;
    jobs.forEach(({ e }) => {
        const S = e.source, T = e.target;
        const a = endOf(e, S), b = endOf(e, T);
        const span = (c) => [c.geometry.x + 20, c.geometry.x + c.geometry.width - 20];
        let lo = -Infinity, hi = Infinity, fixedX = null;
        [S, T].forEach((c) => {
            if (isBus(c)) { const [l, h] = span(c); lo = Math.max(lo, l); hi = Math.min(hi, h); }
            else fixedX = isBus(S) && isBus(T) ? null : endOf(e, c).x;
        });
        if (lo > hi) return;
        const ok = (x) => x >= lo && x <= hi && [S, T].every((c) => !isBus(c) || freeOn(c, x, e)) && clear(x, a.y, b.y, e, new Set([S, T]));
        let x = null;
        if (fixedX !== null) { if (ok(fixedX)) x = fixedX; }
        else {
            const mid = (a.x + b.x) / 2;
            const cands = [a.x, b.x, mid];
            for (let k = 1; k <= 12; k++) cands.push(mid + k * 10, mid - k * 10);
            cands.sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid));
            x = cands.find(ok) ?? null;
        }
        if (x === null) return;
        const pts = null;
        if (isBus(S)) setBarEnd(model, e, S, x, pts);
        if (isBus(T)) setBarEnd(model, e, T, x, pts);
        [S, T].forEach((c) => { if (isBus(c)) addOn(c, e, x); });
        runs.set(e, runsOf(e));
        try { matchLineResults(graph, parent, e); } catch (err) { /* a label only */ }
        fixed++;
    });
    return fixed;
}

function arrangeNet(graph, parent, net) {
    centrePins(graph.getModel(), net);
    // a meshed network (transmission) is drawn by sldMesh.js: rows, bars toward their links, straight where they overlap
    if (window.arrangeMesh && window.isMeshedSld && window.isMeshedSld(net)) return window.arrangeMesh(graph, parent, net);
    const model = graph.getModel();
    const { buses, devices, branches } = net;

    // ---- the tree
    const adj = new Map(buses.map((b) => [b, []]));
    branches.forEach((br) => {
        const bs = [...new Set(br.terms.map((t) => t.bus))];
        bs.forEach((b) => bs.forEach((o) => { if (o !== b && adj.has(b)) adj.get(b).push({ br, other: o }); }));
    });
    const devsOf = new Map(buses.map((b) => [b, []]));
    devices.forEach((d) => { if (devsOf.has(d.term.bus)) devsOf.get(d.term.bus).push(d); });

    const hasGrid = (b) => devsOf.get(b).some((d) => d.shape === 'External Grid');
    const info = new Map();          // bus -> {children:[{br, child}], parent, depth, ringEnds:[]}
    const treeBranches = new Set();
    const roots = [];
    const order = [...buses].sort((a, b) => (hasGrid(b) - hasGrid(a)) || (vnOf(b) - vnOf(a)));
    for (const r of order) {
        if (info.has(r)) continue;
        roots.push(r);
        info.set(r, { children: [], parent: null, depth: 0, ringEnds: [] });
        const queue = [r];
        while (queue.length) {
            const b = queue.shift();
            // a bus's branches in a stable order: transformers, then lines, then the rest
            const links = adj.get(b).slice().sort((x, y) => kindRank(x.br) - kindRank(y.br) || vnOf(y.other) - vnOf(x.other));
            for (const { br, other } of links) {
                if (info.has(other)) continue;
                info.set(other, { children: [], parent: b, depth: info.get(b).depth + 1, ringEnds: [], via: br });
                info.get(b).children.push({ br, child: other });
                treeBranches.add(br);
                queue.push(other);
            }
        }
    }
    // branches not in the tree close a ring: each gets a drop of its own at both its bars
    const rings = branches.filter((br) => !treeBranches.has(br) && new Set(br.terms.map((t) => t.bus)).size > 1);
    rings.forEach((br, k) => { br._ring = k; [...new Set(br.terms.map((t) => t.bus))].forEach((b) => info.get(b).ringEnds.push(br)); });

    // ---- which side of the bar a device hangs on: its pin at the top hangs it below
    const devPin = (d) => legPin(d.term.legs[0], d.cell, { fx: 0.5, fy: 0 });
    const below = (d) => {
        const p = pinPos(d.cell, devPin(d));
        return p.y <= d.cell.geometry.y + d.cell.geometry.height / 2;
    };

    // ---- subtree sizes: a bus's heaviest child carries its feeder on, straight down (the spine)
    const sizeOf = new Map(), tallOf = new Map();
    const sizeUp = (bus) => {
        let n = 1, t = 1;
        info.get(bus).children.forEach(({ child }) => { sizeUp(child); n += sizeOf.get(child); t = Math.max(t, tallOf.get(child) + 1); });
        sizeOf.set(bus, n); tallOf.set(bus, t);
    };
    roots.forEach(sizeUp);

    // ---- contours: per band (0 = above a bus's bar, 1 = its own row, 2 = the row below ...) the [lo, hi]
    // a subtree takes. Subtrees pack row by row, not as boxes: a short branch sits beside a long feeder's top.
    const reserve = (c, b, lo, hi) => { const r = c[b]; if (!r) c[b] = [lo, hi]; else { if (lo < r[0]) r[0] = lo; if (hi > r[1]) r[1] = hi; } };
    const fit = (acc, item, s0, db, sep) => { let s = s0; item.forEach((r, b) => { const a = acc[b + db]; if (r && a) s = Math.max(s, a[1] + sep - r[0]); }); return s; };
    const merge = (acc, item, s, db) => item.forEach((r, b) => { if (r) reserve(acc, b + db, r[0] + s, r[1] + s); });
    const MIN_DROP = 60;      // drop to drop on one bar

    const lay = new Map();
    const measure = (bus) => {
        const inf = info.get(bus);
        const devs = devsOf.get(bus);
        const down = devs.filter(below).sort((a, b) => (DEVICE_RANK[a.shape] ?? 9) - (DEVICE_RANK[b.shape] ?? 9));
        const up = devs.filter((d) => !below(d));
        // a feeder that goes on for more than one level: its first drop, under the feeder that comes in
        let spine = null;
        if (inf.parent && inf.children.length) {
            const heavy = inf.children.reduce((a, k) => (sizeOf.get(k.child) > sizeOf.get(a.child) ? k : a));
            if (tallOf.get(heavy.child) >= 2) spine = heavy;
        }
        const items = [], acc = [];
        let last = -MIN_DROP;           // the first drop at 0
        // on a spine, what branches off goes right of it on one row and left on the next: a branch's bar then
        // never has to clear the next row's branch wire, which would push every row further out
        const left = !!spine && inf.depth % 2 === 1;
        let lastL = 0;
        const addChild = ({ br, child }, toLeft) => {
            const m = measure(child);
            let st;
            if (toLeft) {
                st = lastL - MIN_DROP - m.entry;
                m.cont.forEach((r, b) => { const a = acc[b + 1]; if (r && a) st = Math.min(st, a[0] - r[1]); });
                lastL = st + m.entry;
            } else {
                st = fit(acc, m.cont, last + MIN_DROP - m.entry, 1, 0);
                last = st + m.entry;
            }
            items.push({ kind: 'child', br, child, start: st, x: st + m.entry });
            merge(acc, m.cont, st, 1);
        };
        const addBox = (item, half, bands) => {
            let x;
            if (left) {
                x = lastL - MIN_DROP;
                for (let b = 1; b <= bands; b++) if (acc[b]) x = Math.min(x, acc[b][0] - half);
                lastL = x;
            } else {
                x = last + MIN_DROP;
                for (let b = 1; b <= bands; b++) if (acc[b]) x = Math.max(x, acc[b][1] + half);
                last = x;
            }
            for (let b = 1; b <= bands; b++) reserve(acc, b, x - half, x + half);
            item.x = x; items.push(item);
        };
        if (spine) { addChild(spine, false); lastL = last; }
        down.forEach((d) => addBox({ kind: 'dev', d }, COL / 2, 1));
        inf.ringEnds.forEach((br) => {
            const deep = Math.max(...br.terms.map((t) => info.get(t.bus).depth));
            addBox({ kind: 'ring', br }, RING_COL / 2, deep - inf.depth + 1);    // its drop runs down to its channel
        });
        inf.children.forEach((k) => { if (k !== spine) addChild(k, left); });
        const drops = items.map((i) => i.x);
        // the feeder from above and the devices above the bar: on the spine, or centred over the drops, clear of them
        const tops = (inf.parent ? 1 : 0) + up.length;
        let topX = [];
        if (tops && spine) {
            topX = [items[0].x];
            up.forEach(() => {
                let x = topX[topX.length - 1] + COL;
                while (drops.some((d) => Math.abs(x - d) <= 30)) x += COL / 2;
                topX.push(x);
            });
        } else if (tops) {
            const lo = drops.length ? Math.min(...drops) : 0;
            const hi = drops.length ? Math.max(...drops) : lo;
            const c = (lo + hi) / 2;
            const base = [...Array(tops)].map((_, i) => c + (i - (tops - 1) / 2) * COL);
            const shifts = [0, COL / 2, -COL / 2, COL / 4, -COL / 4, 45, -45, COL];
            topX = base;
            for (const sh of shifts) {
                const xs = base.map((x) => x + sh);
                if (xs.every((x) => drops.every((d) => Math.abs(x - d) > 30))) { topX = xs; break; }
            }
        }
        // the bar spans its own drops only, its name and result box in a margin left of the first
        const all = [...drops, ...topX];
        const lo = all.length ? Math.min(...all) : 0, hi = all.length ? Math.max(...all) : 0;
        let barL = lo - PAD_L, barW = hi + PAD_R - barL;
        const minW = down.length + up.length ? BAR_MIN : 160;     // a junction bar with one feeder in and out is short
        if (barW < minW) { const add = minW - barW; barL -= add / 2; barW = minW; }
        const cont = acc;
        reserve(cont, 1, barL - 90, barL + barW);                  // the bar, its name left of it
        topX.forEach((x, i) => {
            if (i === 0 && inf.parent) reserve(cont, 0, x - 150, x + 40);   // the feeder in, its results on its left
            else reserve(cont, 0, x - COL / 2, x + COL / 2);
        });
        // local x from 0 at the subtree's left edge
        let min = Infinity;
        cont.forEach((r) => { if (r) min = Math.min(min, r[0]); });
        const sh = -min;
        cont.forEach((r) => { if (r) { r[0] += sh; r[1] += sh; } });
        items.forEach((it) => { it.x += sh; if (it.kind === 'child') it.start += sh; });
        topX = topX.map((x) => x + sh);
        const m = { items, up, topX, barL: barL + sh, barW, entry: topX.length ? topX[0] : 0, cont };
        lay.set(bus, m);
        return m;
    };

    model.beginUpdate();
    try {
        const placed = [], accR = [];
        roots.forEach((r) => {
            const m = measure(r);
            const st = accR.length ? fit(accR, m.cont, 0, 0, GAP) : 0;
            merge(accR, m.cont, st, 0);
            placed.push([r, X0 + st]);
        });

        // each row as tall as what hangs from it
        const rowH = [];
        for (const b of buses) {
            const inf = info.get(b), d = inf.depth;
            let h = ROW_LINE;
            if (devsOf.get(b).some(below)) h = Math.max(h, ROW_DEV);
            if (inf.children.some(({ br }) => br.kind !== 'edge' || br.terms.some((t) => t.sw))) h = Math.max(h, ROW);
            rowH[d] = Math.max(rowH[d] || 0, h);
        }
        // one track per ring branch, in the room under the row of its deeper bar: no two channels share a line
        const tracks = [], elemRow = [];
        rings.forEach((br) => {
            const d = Math.max(...br.terms.map((t) => info.get(t.bus).depth));
            br._row = d;
            br._track = tracks[d] = (tracks[d] || 0) + 1;
            if (br.kind !== 'edge') elemRow[d] = true;
        });
        // a transformer lying in a channel needs room above and below it, clear of the next row's bar
        const ELEM_ROOM = 80;
        const ringRoom = (d) => (tracks[d] ? 24 + tracks[d] * TRACK + (elemRow[d] ? ELEM_ROOM : 0) : 0);
        tracks.forEach((n, d) => { if (n) rowH[d] = (rowH[d] || ROW_LINE) + ringRoom(d); });
        const rowTop = [Y0];
        for (let d = 1; d <= rowH.length; d++) rowTop[d] = rowTop[d - 1] + (rowH[d - 1] || ROW_LINE);
        const barY = (bus) => rowTop[info.get(bus).depth];
        const rowOf = (bus) => rowH[info.get(bus).depth] || ROW;
        const placeBus = (bus, L) => {
            const m = lay.get(bus);
            const y = barY(bus);
            const g = bus.geometry.clone();
            g.x = L + m.barL; g.width = m.barW; g.y = y - g.height / 2;
            model.setGeometry(bus, g);
            m.L = L;
            // above: the feeder (index 0 when there is a parent), then the devices above
            const ups = info.get(bus).parent ? m.topX.slice(1) : m.topX;
            m.up.forEach((d, i) => hangDevice(d, bus, L + ups[i], y, -1));
            m.items.forEach((it) => {
                if (it.kind === 'dev') hangDevice(it.d, bus, L + it.x, y, +1);
                else if (it.kind === 'ring') it.br._at = Object.assign(it.br._at || {}, { [bus.id]: L + it.x });
                else {
                    placeBus(it.child, L + it.start);
                    connect(it.br, bus, it.child, L + it.x, L + it.x);
                }
            });
        };

        /** A device on a drop of its own; dir +1 hangs it below the bar, -1 stands it above. */
        const hangDevice = (d, bus, x, y, dir) => {
            const pin = devPin(d);
            let yPin = y + dir * DROP;
            let xDev = x;
            if (d.term.sw) {                  // a switch on the drop, then the device further on
                const sw = d.term.sw;
                const pSw = legPin(d.term.legs[1], sw, { fx: 0.5, fy: 0 });
                const pSd = legPin(d.term.legs[0], sw, { fx: 0.5, fy: 1 });
                orientVertical(model, sw, dir > 0 ? pSw : pSd, dir > 0 ? pSd : pSw);
                moveTo(model, sw, pSw, x, y + dir * 40);
                setBarEnd(model, d.term.legs[1], bus, x);
                const q = pinPos(sw, pSd);   // a switch's two pins are not always opposite: follow the real one
                xDev = q.x; yPin = q.y + dir * 40;
                clearPoints(d.term.legs[0]);
            } else setBarEnd(model, d.term.legs[0], bus, x);
            moveTo(model, d.cell, pin, xDev, yPin);
            (d.tails || []).forEach((t) => clearPoints(t.edge));
        };

        const clearPoints = (e) => { const g = e.geometry && e.geometry.clone(); if (g && g.points) { g.points = null; model.setGeometry(e, g); } };

        /** The tree branch from bus (at x) down to child (at xc; equal to x unless the branch is a 3-winding). */
        const connect = (br, bus, child, x, xc) => {
            const yTop = barY(bus), yBot = barY(child);
            if (br.kind === 'edge') {
                setBarEnd(model, br.cell, bus, x);
                setBarEnd(model, br.cell, child, xc);
                clearPoints(br.cell);      // a straight drop: no bends left over from the old drawing
                matchLineResults(graph, parent, br.cell);
                return;
            }
            const tp = br.terms.find((t) => t.bus === bus);
            const tc = br.terms.find((t) => t.bus === child);
            // a coupler's terms carry no pin: read it from the wire (a switch's pins are on its sides)
            const pTop = tp.pin || pinOf(tp.legs[0], br.cell) || { fx: 0.5, fy: 0 };
            const pBot = tc.pin || pinOf(tc.legs[0], br.cell) || { fx: 0.5, fy: 1 };
            if (!br._placed) {
                // bar - [switch] - element: the switch upright on the drop, the element under its lower pin
                let xa = x, ya = yTop;
                if (tp.sw) {
                    const sw = tp.sw;
                    const pB = legPin(tp.legs[1], sw, { fx: 0.5, fy: 0 }), pE = legPin(tp.legs[0], sw, { fx: 0.5, fy: 1 });
                    orientVertical(model, sw, pB, pE);
                    moveTo(model, sw, pB, x, yTop + 40);
                    setBarEnd(model, tp.legs[1], bus, x);
                    const q = pinPos(sw, pE);
                    xa = q.x; ya = q.y;
                    clearPoints(tp.legs[0]);
                } else setBarEnd(model, tp.legs[tp.legs.length - 1], bus, x);
                orientVertical(model, br.cell, pTop, pBot);
                const h = Math.abs(pinPos(br.cell, pBot).y - pinPos(br.cell, pTop).y);
                const R = yBot - yTop;
                const yPin = tp.sw || tc.sw ? Math.max(ya + 40, yTop + (R - h) / 2 - 20) : yTop + Math.max(DROP, (R - h) / 2);
                moveTo(model, br.cell, pTop, xa, yPin);
                br._placed = true;
            }
            // element - [switch] - child bar: straight down from the element's lower pin
            const p = pinPos(br.cell, pBot);
            if (tc.sw) {
                const sw = tc.sw;
                const pE = legPin(tc.legs[0], sw, { fx: 0.5, fy: 0 }), pB = legPin(tc.legs[1], sw, { fx: 0.5, fy: 1 });
                orientVertical(model, sw, pE, pB);
                moveTo(model, sw, pE, p.x, Math.max(p.y + 40, yBot - 80));
                setBarEnd(model, tc.legs[1], child, pinPos(sw, pB).x);
                clearPoints(tc.legs[0]);
            } else setBarEnd(model, tc.legs[tc.legs.length - 1], child, p.x);
        };

        placed.forEach(([r, L]) => placeBus(r, L));

        // ---- ring branches: down from each bar in their own drop, across in a channel between rows
        rings.forEach((br) => {
            const ends = [...new Set(br.terms.map((t) => t.bus))].map((b) => ({ b, x: (br._at || {})[b.id], y: barY(b) }));
            if (ends.some((e) => e.x === undefined)) return;
            const yc = rowTop[br._row] + rowH[br._row] - ringRoom(br._row) + 12 + br._track * TRACK + (elemRow[br._row] ? ELEM_ROOM / 2 : 0);
            if (br.kind === 'edge') {
                const [a, b] = ends;
                const pts = [{ x: a.x, y: yc }, { x: b.x, y: yc }];
                setBarEnd(model, br.cell, a.b, a.x, null);
                setBarEnd(model, br.cell, b.b, b.x, null);
                const g = br.cell.geometry.clone();
                g.points = (br.cell.source === a.b ? pts : pts.slice().reverse()).map((p) => point(p.x, p.y));
                model.setGeometry(br.cell, g);
                matchLineResults(graph, parent, br.cell);
                return;
            }
            // a transformer or other element on the ring: in the channel, halfway
            const mid = ends.reduce((s, e) => s + e.x, 0) / ends.length;
            const c = br.cell.geometry;
            const g = c.clone();
            g.x = mid - c.width / 2; g.y = yc - c.height / 2;
            model.setGeometry(br.cell, g);
            br.terms.forEach((t) => {
                const e = ends.find((q) => q.b === t.bus);
                const vp = pinPos(br.cell, t.pin || pinOf(t.legs[0], br.cell) || { fx: 0.5, fy: 0.5 });
                if (t.sw) {   // the switch upright under its bar, then down and across to the element
                    const sw = t.sw;
                    const pB = legPin(t.legs[1], sw, { fx: 0.5, fy: 0 }), pE = legPin(t.legs[0], sw, { fx: 0.5, fy: 1 });
                    orientVertical(model, sw, pB, pE);
                    moveTo(model, sw, pB, e.x, e.y + 40);
                    setBarEnd(model, t.legs[1], t.bus, e.x);
                    const q = pinPos(sw, pE);
                    const g2 = t.legs[0].geometry.clone();
                    g2.points = Math.abs(q.x - vp.x) < 1 ? null : [point(q.x, vp.y)];
                    model.setGeometry(t.legs[0], g2);
                } else {
                    setBarEnd(model, t.legs[t.legs.length - 1], t.bus, e.x, Math.abs(e.x - vp.x) < 1 ? null : [{ x: e.x, y: vp.y }]);
                }
            });
        });

        // ---- labels and results
        placeResultBoxesBeside(graph, parent);
        resultTextBeside(model, graph, parent);
        model.setStyle(parent, setStyleKeys(model.getStyle(parent), { sldAutoLayout: 1 }));
    } finally {
        model.endUpdate();
    }
    return true;     // arrangeSld tidies the result boxes once the drawing is updated

}

/** The result labels (invisible edges) of a page by the two cells they join: built once per arrange, so each
 * line finds its own without scanning every edge (a 1000-bus grid has thousands). */
const pairKey = (a, b) => { const x = a ? a.id : '', y = b ? b.id : ''; return x < y ? x + '|' + y : y + '|' + x; };
const resultIndex = new WeakMap();      // parent -> Map, while one arrange runs
export function indexLineResults(graph, parent) {
    const m = new Map();
    (graph.getChildCells(parent, false, true) || []).forEach((e) => {
        if (shapeOf(e) !== 'Result') return;
        const k = pairKey(e.source, e.target);
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(e);
    });
    resultIndex.set(parent, m);
    return m;
}
export function dropLineResultIndex(parent) { resultIndex.delete(parent); }

/** A line's result label (an invisible edge between the same two bars) follows the line, on its left. */
export function matchLineResults(graph, parent, line) {
const model = graph.getModel();
    const idx = resultIndex.get(parent);
    const pair = (e) => (e.source === line.source && e.target === line.target) || (e.source === line.target && e.target === line.source);
    (idx ? idx.get(pairKey(line.source, line.target)) || [] : graph.getChildCells(parent, false, true) || []).forEach((e) => {
        if (shapeOf(e) !== 'Result' || !pair(e)) return;
        const keys = {};
        const ls = String(line.style || '');
        const same = e.source === line.source;
        ['X', 'Y', 'Dx', 'Dy', 'Perimeter'].forEach((k) => {
            const get = (side) => (new RegExp(`(?:^|;)${side}${k}=([^;]+)`).exec(ls) || [])[1];
            keys[(same ? 'exit' : 'entry') + k] = get('exit') ?? null;
            keys[(same ? 'entry' : 'exit') + k] = get('entry') ?? null;
        });
        Object.assign(keys, { labelPosition: null, align: 'right', verticalAlign: 'middle', spacingRight: 12, edgeStyle: 'none' });
        model.setStyle(e, setStyleKeys(e.style, keys));
        const g = (e.geometry || new mxGeometry()).clone();
        g.points = line.geometry && line.geometry.points ? line.geometry.points.map((p) => point(p.x, p.y)) : null;
        g.relative = true; g.x = 0; g.y = 0;
        g.offset = point(0, 0);         // the template's fixed offsets put it hundreds of px away
        model.setGeometry(e, g);
    });
}

/** An element's result text right of its symbol, top-aligned: a study puts it on the symbol's corner. */
export function resultTextBeside(model, graph, parent) {
    const at = (k, x, y, dx, dy, keys) => {
        const g = (k.geometry || new mxGeometry()).clone();
        g.relative = true; g.x = x; g.y = y; g.width = 0; g.height = 0;
        g.offset = point(dx, dy);
        model.setGeometry(k, g);
        model.setStyle(k, setStyleKeys(k.style, keys));
    };
    (graph.getChildVertices(parent) || []).forEach((cell) => {
        const t = shapeOf(cell);
        if (t === 'Bus' || t === 'DC Bus') {
            // its name left of the bar's end; its results under the bar's left end
            (graph.getChildCells(cell, true, false) || []).forEach((k) => {
                if (shapeOf(k) === 'Result') at(k, 0, 1, 6, 8, { align: 'left', verticalAlign: 'top', labelPosition: null, verticalLabelPosition: null });
                else if (!shapeOf(k) && typeof k.value === 'string') at(k, 0, 0.5, -10, 0, { align: 'right', verticalAlign: 'middle', labelPosition: null, verticalLabelPosition: null, spacing: 0, whiteSpace: null });
            });
            return;
        }
        if (!t || t === 'Result') return;
        (graph.getChildCells(cell, true, false) || []).forEach((k) => {
            if (shapeOf(k) !== 'Result' || /rounded/.test(String(k.style || ''))) return;
            const g = (k.geometry || new mxGeometry()).clone();
            g.relative = true; g.x = 1; g.y = 0; g.width = 0; g.height = 0;
            g.offset = point(10, 0);
            model.setGeometry(k, g);
            model.setStyle(k, setStyleKeys(k.style, { align: 'left', verticalAlign: 'top', labelPosition: null, verticalLabelPosition: null }));
        });
    });
}

function kindRank(br) {
    return br.kind === 'trafo' || br.kind === 'trafo3' ? 0 : br.kind === 'edge' ? 1 : br.kind === 'coupler' ? 2 : 3;
}

window.arrangeSld = arrangeSld;
