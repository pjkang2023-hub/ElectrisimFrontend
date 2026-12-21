/**
 * How wires are drawn where they meet other wires (user, 21 Dec 2026: "why the cross over arc all gone,
 * still overlapped and crossed over?"). Display only: the model's wire points are never changed.
 *
 * - Lanes: wires lying on the same straight run (Kerber village network: 143 such overlaps) are drawn side by
 *   side, LANE units apart, so each one can be followed. Only a wire's inner runs move (its two neighbouring
 *   runs stretch to meet them); a run that ends on a terminal stays where it is.
 * - Line jumps: where a horizontal run crosses a vertical run of another wire, the horizontal one hops over it
 *   with a small arc, as the old canvas drew with jumpStyle=arc (sldStyle.js gives every wire that style).
 *   A wire that only touches another (a T, a shared end) does not hop. Runs within FLAT units of level count
 *   (drawings built from a spec end long runs a unit or two off level: C003 had 0 hops before this), and the
 *   arc follows the run's own slope.
 *
 * decorateWires(view) works over view.nodes and rewrites each affected wire's .ink and .hit paths; the printed
 * sheet copies the wire layer, so it gets the same drawing.
 */

const LANE = 12;           // units between wires sharing a run (half the usual 20-unit drop spacing plus a little)
const R = 5;               // jump radius (jumpSize 10, as on the old canvas)
const EPS = 0.5;           // same line when closer than this
const FLAT = 2;            // a run this close to level (and 20x longer than its rise) still crosses as level
const MAX_SEGMENTS = 20000;

const f1 = (v) => (Math.round(v * 10) / 10).toString();

function orthoRuns(id, P, tol = EPS) {
    const runs = [];
    for (let i = 1; i < P.length; i++) {
        const a = P[i - 1], b = P[i];
        const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
        const h = dy < EPS ? dx >= EPS : (dy <= tol && dx >= 20 * dy);
        const v = dx < EPS ? dy >= EPS : (dx <= tol && dy >= 20 * dx);
        if (!h && !v) continue;
        runs.push({ id, i, h, c: h ? (a.y + b.y) / 2 : (a.x + b.x) / 2, lo: h ? Math.min(a.x, b.x) : Math.min(a.y, b.y), hi: h ? Math.max(a.x, b.x) : Math.max(a.y, b.y) });
    }
    return runs;
}

/** Spread wires that share a run into lanes. Returns id -> new points (copies) for the wires it moved. */
function laneOffsets(wires) {
    const pts = new Map();   // id -> working copy of points
    const runs = [];
    for (const [id, P] of wires) runs.push(...orthoRuns(id, P));
    if (runs.length > MAX_SEGMENTS) return pts;
    for (const h of [true, false]) {
        const group = runs.filter((r) => r.h === h).sort((a, b) => a.c - b.c || a.lo - b.lo);
        let k = 0;
        while (k < group.length) {
            // runs on the same line
            let e = k + 1;
            while (e < group.length && Math.abs(group[e].c - group[k].c) < EPS) e++;
            const line = group.slice(k, e).sort((a, b) => a.lo - b.lo);
            k = e;
            // clusters of runs that overlap along the line
            let s = 0;
            while (s < line.length) {
                let hi = line[s].hi, t = s + 1;
                while (t < line.length && line[t].lo < hi - 2) { hi = Math.max(hi, line[t].hi); t++; }
                const cluster = line.slice(s, t);
                s = t;
                if (new Set(cluster.map((r) => r.id)).size < 2) continue;
                spread(cluster, wires, pts, h);
            }
        }
    }
    return pts;
}

function spread(cluster, wires, pts, h) {
    // one lane per wire; a wire whose run here ends on a terminal keeps lane 0
    const byWire = new Map();
    for (const r of cluster) {
        if (!byWire.has(r.id)) byWire.set(r.id, []);
        byWire.get(r.id).push(r);
    }
    const ids = [...byWire.keys()];
    const movable = (r) => {
        const P = wires.get(r.id);
        if (r.i < 2 || r.i > P.length - 2) return false;   // first or last run: touches a terminal
        // both neighbouring runs must be square to this one, so they stretch instead of tilting
        const a = P[r.i - 2], b = P[r.i - 1], c = P[r.i], d = P[r.i + 1];
        const sq = (p, q) => (h ? Math.abs(p.x - q.x) < EPS : Math.abs(p.y - q.y) < EPS);
        return sq(a, b) && sq(c, d);
    };
    const fixed = ids.filter((id) => !byWire.get(id).every(movable));
    const free = ids.filter((id) => !fixed.includes(id));
    // lanes 0, +1, -1, +2, -2 ... ; fixed wires all sit on lane 0
    let n = fixed.length ? 1 : 0;
    const laneOf = new Map(fixed.map((id) => [id, 0]));
    for (const id of free) {
        const lane = n === 0 ? 0 : (n % 2 ? 1 : -1) * Math.ceil(n / 2);
        laneOf.set(id, lane);
        n++;
    }
    for (const id of free) {
        const d = laneOf.get(id) * LANE;
        if (!d) continue;
        if (!pts.has(id)) pts.set(id, wires.get(id).map((p) => ({ x: p.x, y: p.y })));
        const P = pts.get(id);
        for (const r of byWire.get(id)) {
            if (h) { P[r.i - 1].y += d; P[r.i].y += d; } else { P[r.i - 1].x += d; P[r.i].x += d; }
        }
    }
}

/** Path data for a wire, with an arc over every vertical run of another wire its horizontal runs cross. */
function pathWithJumps(id, P, vRuns) {
    let d = 'M' + f1(P[0].x) + ' ' + f1(P[0].y);
    for (let i = 1; i < P.length; i++) {
        const a = P[i - 1], b = P[i];
        const rise = Math.abs(a.y - b.y), run = Math.abs(a.x - b.x);
        const horiz = run > 4 * R && (rise < EPS || (rise <= FLAT && run >= 20 * rise));
        if (horiz) {
            const lo = Math.min(a.x, b.x), hi = Math.max(a.x, b.x);
            const yAt = (x) => a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
            let xs = [];
            for (const v of vRuns) {
                if (v.id === id || v.c <= lo + 2 * R || v.c >= hi - 2 * R) continue;
                const y = yAt(v.c);
                if (y <= v.lo + 1 || y >= v.hi - 1) continue;   // touching an end is a joint, not a crossing
                xs.push(v.c);
            }
            if (xs.length) {
                const dir = b.x > a.x ? 1 : -1;
                xs = [...new Set(xs.map((x) => Math.round(x * 10) / 10))].sort((p, q) => (p - q) * dir);
                let last = -Infinity;
                for (const x of xs) {
                    if (Math.abs(x - last) < 2 * R + 2) continue;   // too close to the last hop: one arc covers both
                    last = x;
                    d += 'L' + f1(x - dir * R) + ' ' + f1(yAt(x - dir * R))
                        + 'A' + R + ' ' + R + ' 0 0 ' + (dir > 0 ? 1 : 0) + ' ' + f1(x + dir * R) + ' ' + f1(yAt(x + dir * R));
                }
            }
        }
        d += 'L' + f1(b.x) + ' ' + f1(b.y);
    }
    return d;
}

export function decorateWires(view) {
    const wires = new Map();
    const els = new Map();
    for (const n of view.nodes.values()) {
        const it = n.item;
        if (it.kind !== 'wire' || it.type === 'Result' || !it.points || it.points.length < 2) continue;
        wires.set(it.id, it.points);
        els.set(it.id, n.el);
    }
    const moved = laneOffsets(wires);
    const drawn = new Map([...wires].map(([id, P]) => [id, moved.get(id) || P]));
    const vRuns = [];
    for (const [id, P] of drawn) for (const r of orthoRuns(id, P, FLAT)) if (!r.h) vRuns.push(r);
    if (vRuns.length > MAX_SEGMENTS) vRuns.length = 0;
    vRuns.sort((a, b) => a.c - b.c);
    let jumps = 0;
    for (const [id, P] of drawn) {
        const el = els.get(id);
        if (!el) continue;
        // only the vertical runs within this wire's horizontal extent
        let x0 = Infinity, x1 = -Infinity;
        for (const p of P) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); }
        const near = [];
        for (const v of vRuns) { if (v.c > x1) break; if (v.c >= x0) near.push(v); }
        const d = pathWithJumps(id, P, near);
        jumps += (d.match(/A/g) || []).length;
        const plain = 'M' + P.map((p) => f1(p.x) + ' ' + f1(p.y)).join('L');
        for (const path of el.querySelectorAll(':scope > path.ink, :scope > path.hit')) {
            const want = path.classList.contains('ink') ? d : plain;
            if (path.getAttribute('d') !== want) path.setAttribute('d', want);
        }
    }
    view.wireDecor = { lanes: moved.size, jumps };
}
