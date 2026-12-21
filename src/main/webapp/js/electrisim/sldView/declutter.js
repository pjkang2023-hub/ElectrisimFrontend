/**
 * Setting texts clear of each other (SLD plan phase 4): result boxes and names moved as little as they can
 * to stay off symbols, wires and each other. Used by the printed sheet (paper millimetres, unit 1) and by
 * the live view (diagram units, unit ≈ 4), so both place them the same way.
 */


export const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Does the segment p-q cross the rectangle r? (Liang–Barsky clipping) */
export function segHits(r, p, q) {
    let t0 = 0, t1 = 1;
    const dx = q.x - p.x, dy = q.y - p.y;
    const edges = [[-dx, p.x - r.x], [dx, r.x + r.w - p.x], [-dy, p.y - r.y], [dy, r.y + r.h - p.y]];
    for (const [pp, qq] of edges) {
        if (pp === 0) { if (qq < 0) return false; continue; }
        const t = qq / pp;
        if (pp < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return true;
}

/**
 * Place each text near where the view had it, moving it as little as it can to stay clear of symbols,
 * wires and texts already placed, and inside the area. Returns the placed rectangles (paper units).
 */
/** A bucket grid of rectangles, so a candidate is tested only against what is near it. */
class Grid {
    constructor(cell) { this.cell = cell; this.map = new Map(); }
    keys(r, fn) {
        const c = this.cell;
        const i0 = Math.floor(r.x / c), i1 = Math.floor((r.x + r.w) / c), j0 = Math.floor(r.y / c), j1 = Math.floor((r.y + r.h) / c);
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) fn(i + ',' + j);
    }
    add(r, v) { this.keys(r, (k) => { let b = this.map.get(k); if (!b) this.map.set(k, (b = [])); b.push(v); }); }
    near(r) { const out = new Set(); this.keys(r, (k) => { const b = this.map.get(k); if (b) for (const v of b) out.add(v); }); return out; }
}

export function placeTexts(items, obstacles, segments, area, unit = 1) {
    if (!items.length) return items;
    const avg = items.reduce((t, it) => t + it.w + it.h, 0) / (2 * items.length);
    const grid = new Grid(Math.max(avg * 2, unit * 10));
    for (const o of obstacles) grid.add(o, { kind: 'o', r: o });
    for (const [p, q] of segments) {
        const r = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x), h: Math.abs(q.y - p.y) };
        grid.add(r, { kind: 's', p, q });
    }
    const cost = (r) => {
        if (r.x < area.x || r.y < area.y || r.x + r.w > area.x + area.w || r.y + r.h > area.y + area.h) return 1e6;
        let c = 0;
        for (const v of grid.near(r)) {
            if (v.kind === 'p') { if (hit(r, v.r)) c += 1000; }
            else if (v.kind === 'o') { if (hit(r, v.r)) c += 300; }
            else if (segHits(r, v.p, v.q)) c += 150;
        }
        return c;
    };
    // labels first (they sit by their symbols), then result boxes, larger ones first
    const order = items.slice().sort((a, b) => (a.kind === b.kind ? b.w * b.h - a.w * a.h : a.kind === 'label' ? -1 : 1));
    for (const it of order) {
        const base = { x: it.x0, y: it.y0, w: it.w, h: it.h };
        let best = null, bestCost = Infinity;
        const step = (it.kind === 'label' ? 0.8 : 1.2) * unit;
        for (let ring = 0; ring <= 30; ring++) {
            const d = ring * step;
            if (bestCost <= (d / unit) * 2) break;   // nothing further out can beat what we have
            const n = ring === 0 ? 1 : 8 + ring * 2;
            for (let i = 0; i < n; i++) {
                const a = (i / n) * Math.PI * 2;
                const r = { ...base, x: base.x + Math.cos(a) * d * 1.6, y: base.y + Math.sin(a) * d };
                const c = cost(r) + (d / unit) * 2;  // a short move beats a long one
                if (c < bestCost) { bestCost = c; best = r; }
            }
        }
        it.x = best.x; it.y = best.y;
        const placedR = { x: best.x, y: best.y, w: best.w, h: best.h };
        grid.add(placedR, { kind: 'p', r: placedR });
    }
    return items;
}
