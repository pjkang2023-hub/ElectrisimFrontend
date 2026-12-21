/**
 * Optimal Arrange for meshed networks (transmission systems such as IEEE 24 / 30 / 118).
 *
 * A tree with ring channels suits radial distribution networks; in a mesh most lines close a loop and the
 * channels crowd. Here, in the manner of textbook transmission one-line diagrams:
 *  - Buses sit on rows by their distance from the grid; within a row they are ordered to cut crossings
 *    (barycentre sweeps), and each bar is drawn toward the buses it connects to.
 *  - A line's end sits on its bar toward the other bus. Where two bars overlap across the page, both ends
 *    take the same x and the line is one straight vertical; otherwise it has one horizontal jog, in a
 *    track of its own in the channel above the lower bus. Neighbours on a row join end to end, straight.
 *  - Devices hang below their bar, transformers stand on the line's vertical, switches upright.
 * Only cells move and edge ends change, as in sldArrange.js; one model update.
 */
import {
    shapeOf, setStyleKeys, point, attr, pinOf,
    placeResultBoxesBeside, tidyResultBoxes, installResultBoxTidy, DEVICE_RANK,
} from './sldAutoLayout.js';
import { pinPos, moveTo, orientVertical, setBarEnd, legPin, matchLineResults, resultTextBeside } from './sldArrange.js';

let COL = 115;        // a device and its result text
let SP = 50;          // one line end (or transformer) on a bar
const PAD_L = 90;       // bar's left end: its result text below
const PAD_R = 40;
const END_L = 40;       // a line end from its bar's left end (the result box moves aside)
const END_R = 30;
const BRIDGE = 18;      // a bridge between row neighbours, above their bars (the top channel track is 34)
const MIN_W = 200;
let GAP = 90;        // bar to bar on a row
const TR = 16;          // channel track to track
const CH_BASE = 40;     // channel margin
const BELOW_DEV = 240;  // under a bar with devices or transformers hanging
const BELOW_MIN = 70;
const TOP_DEV = 130;    // above a bar with a grid on it
const DROP = 80;
const X0 = 180;
const Y0 = 160;

const vnOf = (b) => { const v = parseFloat(attr(b, 'vn_kv')); return Number.isFinite(v) ? v : 0; };

/** Is this network a mesh: more independent loops than a radial network with a few ties has? */
export function isMeshed(net) {
    const links = net.branches.filter((br) => new Set(br.terms.map((t) => t.bus)).size >= 2);
    const parent = new Map(net.buses.map((b) => [b, b]));
    const find = (b) => { while (parent.get(b) !== b) { parent.set(b, parent.get(parent.get(b))); b = parent.get(b); } return b; };
    let loops = 0;
    links.forEach((br) => {
        const bs = [...new Set(br.terms.map((t) => t.bus))];
        for (let i = 1; i < bs.length; i++) {
            const a = find(bs[0]), b = find(bs[i]);
            if (a === b) loops++; else parent.set(a, b);
        }
    });
    return loops > Math.max(3, net.buses.length * 0.12);
}

export function arrangeMesh(graph, parent, net) {
    { const t = window.__meshTune || {}; COL = t.col || 115; SP = t.sp || 50; GAP = t.gap || 90; }
    const model = graph.getModel();
    const { buses, devices, branches } = net;

    // ---- rows: distance from the grid (or the highest-voltage bus)
    const devsOf = new Map(buses.map((b) => [b, []]));
    devices.forEach((d) => { if (devsOf.has(d.term.bus)) devsOf.get(d.term.bus).push(d); });
    const links = branches.filter((br) => new Set(br.terms.map((t) => t.bus)).size >= 2);
    const adj = new Map(buses.map((b) => [b, []]));
    links.forEach((br) => {
        const bs = [...new Set(br.terms.map((t) => t.bus))];
        bs.forEach((b) => bs.forEach((o) => { if (o !== b) adj.get(b).push(o); }));
    });
    const hasGrid = (b) => devsOf.get(b).some((d) => d.shape === 'External Grid');
    const depth = new Map();
    const order = [...buses].sort((a, b) => (hasGrid(b) - hasGrid(a)) || (vnOf(b) - vnOf(a)));
    const TUNE = window.__meshTune || {};
    if (TUNE.rows === 'hops') {
        for (const r of order) {
            if (depth.has(r)) continue;
            depth.set(r, 0);
            const q = [r];
            while (q.length) { const b = q.shift(); adj.get(b).forEach((o) => { if (!depth.has(o)) { depth.set(o, depth.get(b) + 1); q.push(o); } }); }
        }
    } else {
        // one band of rows per voltage level, highest on top; inside a band, rows by hops from the buses that
        // link to the band above (the top band: from those that link below, which then sit at its bottom)
        const levels = [...new Set(buses.map(vnOf))].sort((a, b) => b - a);
        const band = new Map(buses.map((b) => [b, levels.indexOf(vnOf(b))]));
        let base = 0;
        levels.forEach((_, i) => {
            const bb = order.filter((b) => band.get(b) === i);
            const up = bb.filter((b) => adj.get(b).some((o) => band.get(o) < i));
            const down = bb.filter((b) => adj.get(b).some((o) => band.get(o) > i));
            const flip = !up.length && down.length > 0;
            const d = new Map();
            const bfs = (srcs) => {
                const q = srcs.filter((b) => !d.has(b));
                q.forEach((b) => d.set(b, 0));
                while (q.length) { const b = q.shift(); adj.get(b).forEach((o) => { if (band.get(o) === i && !d.has(o)) { d.set(o, d.get(b) + 1); q.push(o); } }); }
            };
            // from one bus (its grid, or its best-linked entry) when many entries would crowd the first rows
            const srcs = flip ? down : up;
            const one = (TUNE.src || 'auto') === 'one' || ((TUNE.src || 'auto') === 'auto' && bb.length > 30 && srcs.length > Math.max(6, bb.length / 12));
            const pick = (l) => l.find(hasGrid) || [...l].sort((x, y) => adj.get(y).length - adj.get(x).length)[0];
            bfs(one && srcs.length ? [pick(bb.filter(hasGrid).length ? bb.filter(hasGrid) : srcs)] : srcs);
            bb.forEach((b) => { if (!d.has(b)) bfs([b]); });
            const maxd = Math.max(0, ...bb.map((b) => d.get(b)));
            bb.forEach((b) => depth.set(b, base + (flip ? maxd - d.get(b) : d.get(b))));
            base += maxd + 1;
        });
    }
    (window.__sldTimes = window.__sldTimes || []).push(['mesh:rows', performance.now()]);
    const nRows = Math.max(...buses.map((b) => depth.get(b))) + 1;
    const rows = [...Array(nRows)].map(() => []);
    order.forEach((b) => rows[depth.get(b)].push(b));   // a stable first order
    // the network's own left-to-right: the Fiedler vector of its graph puts tightly linked buses near each other,
    // across all rows at once; the rows start in that order and the sweeps below refine it
    const fiedler = (() => {
        const n = buses.length, ix = new Map(buses.map((b, i) => [b, i]));
        const nb = buses.map((b) => [...new Set(adj.get(b))].map((o) => ix.get(o)));
        const deg = nb.map((l) => l.length);
        const c = 2 * Math.max(1, ...deg);
        let x = buses.map((b, i) => Math.sin(i * 12.9898) + 0.01 * i);
        for (let it = 0; it < 600; it++) {
            const m = x.reduce((s, v) => s + v, 0) / n;
            x = x.map((v) => v - m);                       // off the constant vector
            const y = x.map((v, i) => (c - deg[i]) * v + nb[i].reduce((s, j) => s + x[j], 0));   // (cI - L) x
            const norm = Math.hypot(...y) || 1;
            x = y.map((v) => v / norm);
        }
        return new Map(buses.map((b, i) => [b, x[i]]));
    })();
    // a link that skips rows passes each row between it through a slot of its own (a via), so it drops through a gap
    // between bars, never across one
    const vias = [], chainOf = new Map();      // key 'cellId|k' -> [upper bus, via..., lower bus]
    links.forEach((br) => {
        const terms = br.terms.filter((t, i, a) => a.findIndex((u) => u.bus === t.bus) === i);
        const pairs = terms.length === 2 ? [[terms[0], terms[1]]] : terms.slice(1).map((t) => [terms[0], t]);
        pairs.forEach(([ta, tb], k) => {
            const [hi, lo] = depth.get(ta.bus) < depth.get(tb.bus) ? [ta.bus, tb.bus] : [tb.bus, ta.bus];
            if (depth.get(lo) - depth.get(hi) < 2) return;
            const chain = [hi];
            for (let r = depth.get(hi) + 1; r < depth.get(lo); r++) {
                const v = { via: true };
                depth.set(v, r); rows[r].push(v); vias.push(v);
                devsOf.set(v, []); adj.set(v, []);
                fiedler.set(v, (fiedler.get(hi) + fiedler.get(lo)) / 2);
                chain.push(v);
            }
            chain.push(lo);
            const drop = (a, o) => { const l = adj.get(a), j = l.indexOf(o); if (j >= 0) l.splice(j, 1); };
            drop(hi, lo); drop(lo, hi);
            for (let j = 1; j < chain.length; j++) { adj.get(chain[j - 1]).push(chain[j]); adj.get(chain[j]).push(chain[j - 1]); }
            chainOf.set(br.cell.id + '|' + k, chain);
        });
    });
    const VIA_W = 24;
    if ((window.__meshTune || {}).init !== 'bfs') rows.forEach((row) => row.sort((a, b) => fiedler.get(a) - fiedler.get(b)));

    // ---- order within rows: barycentre sweeps, down then up
    (window.__sldTimes = window.__sldTimes || []).push(['mesh:fiedler+vias', performance.now()]);
    const idx = new Map();
    const reindex = () => rows.forEach((row) => row.forEach((b, i) => idx.set(b, (i + 0.5) / row.length)));
    reindex();
    const SWEEPS = (window.__meshTune || {}).sweeps ?? 12;
    for (let sweep = 0; sweep < SWEEPS; sweep++) {
        const seq = sweep % 2 ? [...rows.keys()].reverse() : [...rows.keys()];
        for (const r of seq) {
            const key = new Map(rows[r].map((b) => {
                const ns = adj.get(b).filter((o) => depth.get(o) !== r);
                return [b, ns.length ? ns.reduce((s, o) => s + idx.get(o), 0) / ns.length : idx.get(b)];
            }));
            rows[r].sort((a, b) => key.get(a) - key.get(b));
            rows[r].forEach((b, i) => idx.set(b, (i + 0.5) / rows[r].length));
        }
    }
    // ---- bars across the page: packed, then drawn toward what they link to, order kept
    const linkPairs = [];
    links.forEach((br) => { const bs = [...new Set(br.terms.map((t) => t.bus))]; for (let i = 1; i < bs.length; i++) linkPairs.push([bs[0], bs[i]]); });
    chainOf.forEach((chain) => {
        const a = chain[0], o = chain[chain.length - 1];
        const j = linkPairs.findIndex(([p, q]) => (p === a && q === o) || (p === o && q === a));
        if (j >= 0) linkPairs.splice(j, 1);
        for (let i = 1; i < chain.length; i++) linkPairs.push([chain[i - 1], chain[i]]);
    });
    /** One row's bars toward the middle of what they link to, order kept, the other rows where they are. */
    const settleRow = (row, Wm, Lm) => {
        const ctr = (b) => Lm.get(b) + Wm.get(b) / 2;
        const want = row.map((b) => {
            const ns = adj.get(b);
            // toward the middle of what it links to (the median: one far link does not drag it off)
            const cs = ns.map(ctr).sort((p, q) => p - q);
            const c = cs.length ? (cs[(cs.length - 1) >> 1] + cs[cs.length >> 1]) / 2 : ctr(b);
            return 0.85 * c + 0.15 * ctr(b) - Wm.get(b) / 2;
        });
        const n = row.length, a = [], z = [];
        for (let i = 0; i < n; i++) a[i] = Math.max(want[i], i ? a[i - 1] + Wm.get(row[i - 1]) + GAP : -Infinity);
        for (let i = n - 1; i >= 0; i--) z[i] = Math.min(want[i], i < n - 1 ? z[i + 1] - GAP - Wm.get(row[i]) : Infinity);
        let prev = -Infinity;
        row.forEach((b, i) => { const x = Math.max((a[i] + z[i]) / 2, prev); Lm.set(b, x); prev = x + Wm.get(b) + GAP; });
    };
    const placeRows = (Wm, Lm, iters) => {
        rows.forEach((row) => { let x = X0; row.forEach((b) => { Lm.set(b, x); x += Wm.get(b) + GAP; }); });
        for (let it = 0; it < iters; it++) {
            const seq = it % 2 ? [...rows.keys()].reverse() : [...rows.keys()];
            for (const r of seq) settleRow(rows[r], Wm, Lm);
        }
    };
    // how far linked bars are apart across the page: each such gap is a horizontal run
    const pairCost = (Wm, Lm, [a, o]) => {
        const ra = Lm.get(a) + Wm.get(a), ro = Lm.get(o) + Wm.get(o);
        const gap = Math.max(0, Lm.get(o) + PAD_L - (ra - PAD_R), Lm.get(a) + PAD_L - (ro - PAD_R));
        const K = (window.__meshTune || {}).sq;
        return gap + (K ? gap * gap / K : 0);   // a long run costs more than two short ones
    };
    const spread = (Wm, Lm) => linkPairs.reduce((sum, pr) => sum + pairCost(Wm, Lm, pr), 0);
    {
        // first widths: as wide as its devices and links will need
        const Wp = new Map(buses.map((b) => [b, Math.max(MIN_W, PAD_L + PAD_R + devsOf.get(b).length * COL * 0.6 + adj.get(b).length * SP * 0.6)]));
        vias.forEach((v) => Wp.set(v, VIA_W));
        const Lp = new Map();
        const cost = () => { placeRows(Wp, Lp, T.iters || 8); return spread(Wp, Lp); };
        const T = window.__meshTune || {};
        let best = cost(), budget = T.budget || Math.max(400, 6000 / Math.max(1, buses.length / 30));
        // a large network: a move is first scored on its own row only (that row settled again, the others
        // where they are, the links of that row's bars counted); the whole drawing is placed again only to
        // confirm a move that looks better. Exact search costs the whole drawing per try: minutes past 1000 bars.
        const screen = T.screen ?? buses.length > 200;
        // and its search stops after a few seconds, keeping the best drawing found: Arrange must answer
        const deadline = screen ? performance.now() + (T.searchMs ?? 4000) : Infinity;
        const late = () => performance.now() > deadline;
        const pairsOf = new Map();
        linkPairs.forEach((pr) => pr.forEach((b) => { if (!pairsOf.has(b)) pairsOf.set(b, []); pairsOf.get(b).push(pr); }));
        const rowCost = (row) => {
            const seen = new Set();
            let sum = 0;
            row.forEach((b) => (pairsOf.get(b) || []).forEach((pr) => { if (!seen.has(pr)) { seen.add(pr); sum += pairCost(Wp, Lp, pr); } }));
            return sum;
        };
        /** The best of the places js for bar b in its row: by its row alone, then confirmed on the whole. */
        const screenMove = (row, b, js) => {
            const i = row.indexOf(b);
            const keep = row.map((r) => Lp.get(r));
            const base = rowCost(row);
            let bestJ = i, bestLocal = base - 1;
            js.forEach((j) => {
                if (j < 0 || j >= row.length || j === i) return;
                row.splice(i, 1); row.splice(j, 0, b);
                settleRow(row, Wp, Lp);
                const c = rowCost(row);
                row.splice(j, 1); row.splice(i, 0, b);
                row.forEach((r, n) => Lp.set(r, keep[n]));
                if (c < bestLocal) { bestLocal = c; bestJ = j; }
            });
            if (bestJ === i) return false;
            const was = new Map(Lp);
            row.splice(i, 1); row.splice(bestJ, 0, b);
            const c = cost();
            if (c < best - 1) { best = c; return true; }
            row.splice(bestJ, 1); row.splice(i, 0, b);
            was.forEach((v, k) => Lp.set(k, v));
            return false;
        };
        for (let pass = 0; pass < (T.passes || 4) && budget > 0; pass++) {
            let better = false;
            for (const row of rows) {
                // move each bar to the place in its row that leaves linked bars closest
                for (let i = 0; i < row.length && budget > 0 && !late(); i++) {
                    const b = row[i];
                    if (screen) {
                        const js = [];
                        for (let j = 0; j < row.length; j++) if (j !== i && !(row.length > 14 && Math.abs(j - i) > (T.win || 3))) js.push(j);
                        budget -= Math.max(1, js.length / 8);
                        if (screenMove(row, b, js)) better = true;
                        continue;
                    }
                    let bestJ = i;
                    for (let j = 0; j < row.length && budget > 0; j++) {
                        if (j === i || (row.length > 14 && Math.abs(j - i) > (T.win || 3))) continue;
                        row.splice(i, 1); row.splice(j, 0, b);
                        const c = cost(); budget--;
                        row.splice(j, 1); row.splice(i, 0, b);
                        if (c < best - 1) { best = c; bestJ = j; }
                    }
                    if (bestJ !== i) { row.splice(i, 1); row.splice(bestJ, 0, b); better = true; }
                }
            }
            if (!better) break;
        }
        // long jumps the windowed search cannot make: put a bar next to a bar it links to on its row, or at the
        // place in its row under the middle of its links; kept only when the whole drawing gets tighter
        if (!T.noJump) {
            const rowOf = new Map(); rows.forEach((row) => row.forEach((b) => rowOf.set(b, row)));
            const partners = new Map([...buses, ...vias].map((b) => [b, []]));
            linkPairs.forEach(([a, o]) => { if (a !== o) { partners.get(a).push(o); partners.get(o).push(a); } });
            const tryAt = (row, b, js) => {
                if (screen) return screenMove(row, b, [...new Set(js)]);
                const i = row.indexOf(b);
                let bestJ = i;
                [...new Set(js)].filter((j) => j >= 0 && j < row.length && j !== i).forEach((j) => {
                    row.splice(i, 1); row.splice(j, 0, b);
                    const c = cost();
                    row.splice(j, 1); row.splice(i, 0, b);
                    if (c < best - 1) { best = c; bestJ = j; }
                });
                if (bestJ !== i) { row.splice(i, 1); row.splice(bestJ, 0, b); return true; }
                return false;
            };
            for (let pass = 0; pass < 2; pass++) {
                let moved = false;
                cost();
                for (const b of buses) {
                    if (late()) break;
                    const row = rowOf.get(b), ps = partners.get(b);
                    if (!ps.length || row.length < 3) continue;
                    const js = [];
                    ps.filter((o) => rowOf.get(o) === row).forEach((o) => { const k = row.indexOf(o); js.push(k - 1, k, k + 1); });
                    const xs = ps.map((o) => Lp.get(o) + Wp.get(o) / 2).sort((p, q) => p - q);
                    const want = xs[Math.floor(xs.length / 2)];
                    let k = 0, d = Infinity;
                    row.forEach((r, n) => { const dd = Math.abs(Lp.get(r) + Wp.get(r) / 2 - want); if (dd < d) { d = dd; k = n; } });
                    js.push(k - 1, k, k + 1);
                    if (tryAt(row, b, js)) { moved = true; cost(); }
                }
                if (!moved) break;
            }
        }
    }
    (window.__sldTimes = window.__sldTimes || []).push(['mesh:search', performance.now()]);
    const posInRow = new Map();
    rows.forEach((row) => row.forEach((b, i) => posInRow.set(b, i)));

    // ---- the ends of each link, and which side of its bar each takes
    const devPin = (d) => legPin(d.term.legs[0], d.cell, { fx: 0.5, fy: 0 });
    const hangsBelow = (d) => { const p = pinPos(d.cell, devPin(d)); return p.y <= d.cell.geometry.y + d.cell.geometry.height / 2; };
    const ends = [];          // {br, bus, other, side: 'down'|'up'|'left'|'right', term}
    links.forEach((br) => {
        const terms = br.terms.filter((t, i, a) => a.findIndex((u) => u.bus === t.bus) === i);
        // a three-winding transformer: its first bus is the one it hangs from; the others are reached from it
        const pairs = terms.length === 2 ? [[terms[0], terms[1]]] : terms.slice(1).map((t) => [terms[0], t]);
        br._pairs = pairs;
        pairs.forEach(([ta, tb], k) => {
            const a = ta.bus, b = tb.bus;
            const da = depth.get(a), db = depth.get(b);
            if (da === db) {
                const adjacent = Math.abs(posInRow.get(a) - posInRow.get(b)) === 1 && br.kind === 'edge';
                const aLeft = posInRow.get(a) < posInRow.get(b);
                if (adjacent) {
                    // neighbours on a row: a short bridge over the gap, from the top of each bar near its facing
                    // end; joined end to end the two bars read as one
                    ends.push({ br, bus: a, other: b, term: ta, side: 'up', k, bridge: true });
                    ends.push({ br, bus: b, other: a, term: tb, side: 'up', k, bridge: true });
                } else if (br.kind !== 'edge') {
                    // an element between two bars of one row hangs under the first; its leg runs under the
                    // row's devices to the other bar, which it meets from below
                    ends.push({ br, bus: a, other: b, term: ta, side: 'down', k, el: k === 0, same: true });
                    ends.push({ br, bus: b, other: a, term: tb, side: 'down', k, same: true });
                } else {
                    ends.push({ br, bus: a, other: b, term: ta, side: 'up', k });
                    ends.push({ br, bus: b, other: a, term: tb, side: 'up', k });
                }
            } else {
                const [hi, lo, th, tl] = da < db ? [a, b, ta, tb] : [b, a, tb, ta];
                const chain = chainOf.get(br.cell.id + '|' + k);
                // a branch element stands under the upper bar; its end there is as wide as the element
                ends.push({ br, bus: hi, other: chain ? chain[1] : lo, term: th, side: 'down', k, el: br.kind !== 'edge' && k === 0 });
                ends.push({ br, bus: lo, other: chain ? chain[chain.length - 2] : hi, term: tl, side: 'up', k });
            }
        });
    });
    const endsOf = new Map([...buses, ...vias].map((b) => [b, []]));
    ends.forEach((e) => endsOf.get(e.bus).push(e));

    // ---- bar widths
    const W = new Map(), L = new Map();
    const devBelow = new Map(), devAbove = new Map();
    buses.forEach((b) => {
        const ds = devsOf.get(b);
        devBelow.set(b, ds.filter(hangsBelow).sort((x, y) => (DEVICE_RANK[x.shape] ?? 9) - (DEVICE_RANK[y.shape] ?? 9)));
        devAbove.set(b, ds.filter((d) => !hangsBelow(d)));
        const es = endsOf.get(b);
        const down = devBelow.get(b).length * COL + es.filter((e) => e.side === 'down').length * SP;
        const up = devAbove.get(b).length * COL + es.filter((e) => e.side === 'up').length * SP;
        W.set(b, Math.max(MIN_W, PAD_L + Math.max(down, up) + PAD_R));
    });
    vias.forEach((v) => { W.set(v, VIA_W); devBelow.set(v, []); devAbove.set(v, []); });
    const members = [...buses, ...vias];

    (window.__sldTimes = window.__sldTimes || []).push(['mesh:ends+widths', performance.now()]);
    placeRows(W, L, 24);
    const centre = (b) => L.get(b) + W.get(b) / 2;
    const minL = Math.min(...members.map((b) => L.get(b)));
    members.forEach((b) => L.set(b, L.get(b) - minL + X0));

    const R = (b) => L.get(b) + W.get(b);
    // ---- a bar reaches out into free room on its row toward a bar it links to that it does not overlap,
    // so the line between them drops straight or jogs less
    for (let pass = 0; pass < 2; pass++) {
        rows.forEach((row) => row.forEach((b, i) => {
            if (b.via) return;
            const leftRoom = i ? L.get(b) - (R(row[i - 1]) + GAP) : Infinity;
            const rightRoom = i < row.length - 1 ? L.get(row[i + 1]) - GAP - R(b) : Infinity;
            let wantL = 0, wantR = 0;
            adj.get(b).forEach((o) => {
                if (depth.get(o) === depth.get(b)) return;
                const needR = (L.get(o) + PAD_L) - (R(b) - PAD_R) + SP / 2;
                const needL = (L.get(b) + PAD_L) - (R(o) - PAD_R) + SP / 2;
                if (needR > 0) wantR = Math.max(wantR, needR);
                if (needL > 0) wantL = Math.max(wantL, needL);
            });
            const MAX = (window.__meshTune || {}).stretch ?? Math.max(400, W.get(b));
            const gl = Math.min(wantL, leftRoom, MAX), gr = Math.min(wantR, rightRoom, MAX);
            if (gl > 0) { L.set(b, L.get(b) - gl); W.set(b, W.get(b) + gl); }
            if (gr > 0) W.set(b, W.get(b) + gr);
        }));
    }
    { const m = Math.min(...members.map((b) => L.get(b))); members.forEach((b) => L.set(b, L.get(b) - m + X0)); }

    (window.__sldTimes = window.__sldTimes || []).push(['mesh:place', performance.now()]);
    // ---- where each end sits on its bar: toward the other bus; straight down where the bars overlap
    const wantX = (e) => {
        const a = e.bus, o = e.other;
        const lo = Math.max(L.get(a) + END_L, L.get(o) + END_L), hi = Math.min(R(a) - END_R, R(o) - END_R);
        if (lo <= hi) return (lo + hi) / 2;
        if (e.bridge) return centre(o) > centre(a) ? R(a) - END_R : L.get(a) + 56;   // clear of the bus name
        return centre(o) > centre(a) ? R(a) - END_R : L.get(a) + END_L;
    };
    buses.forEach((b) => {
        const es = endsOf.get(b);
        es.filter((e) => e.side === 'left').forEach((e) => { e.x = L.get(b); });
        es.filter((e) => e.side === 'right').forEach((e) => { e.x = R(b); });
        const upX = [];
        for (const side of ['up', 'down']) {
            const items = es.filter((e) => e.side === side).map((e) => ({ e, want: wantX(e), w: SP }));
            // a line leaving below never lines up with one arriving above: it would read as one line through the bar
            if (side === 'down') items.forEach((it) => { const u = upX.find((x) => Math.abs(x - it.want) < SP / 2); if (u !== undefined) it.want = u + (it.want >= u ? 1 : -1) * SP / 2; });
            const devs = (side === 'down' ? devBelow : devAbove).get(b).map((d) => ({ d, w: COL }));
            const lo = L.get(b) + PAD_L, hi = R(b) - PAD_R;
            // line ends at their wanted x, kept apart and inside the bar
            items.sort((p, q) => p.want - q.want);
            let prev = -Infinity;
            const eLo = L.get(b) + END_L, eHi = R(b) - END_R;
            items.forEach((it) => { it.x = Math.max(Math.min(Math.max(it.want, eLo), eHi), prev + SP); prev = it.x; });
            for (let i = items.length - 1; i >= 0; i--) {
                const lim = i < items.length - 1 ? items[i + 1].x - SP : eHi;
                if (items[i].x > lim) items[i].x = lim;
            }
            // devices in the gaps left, left first; past the last end when no gap is wide enough
            const taken = items.map((it) => [it.x - SP / 2, it.x + SP / 2]);
            devs.forEach((dv) => {
                let x = lo;
                for (;;) {
                    const clash = taken.find(([s, t]) => x < t && x + COL > s);
                    if (!clash) break;
                    x = clash[1];
                }
                taken.push([x, x + COL]);
                dv.d._x = x + COL / 2;
                if (x + COL > hi) W.set(b, x + COL + PAD_R - L.get(b));
            });
            items.forEach((it) => { it.e.x = it.x; });
            if (side === 'up') upX.push(...items.map((it) => it.x));
        }
    });
    // a bar that grew may now reach its neighbour: push the row apart, ends and devices with their bar
    rows.forEach((row) => {
        let prev = -Infinity;
        row.forEach((b) => {
            const dx = Math.max(0, prev + GAP - L.get(b));
            if (dx) {
                L.set(b, L.get(b) + dx);
                endsOf.get(b).forEach((e) => { e.x += dx; });
                devsOf.get(b).forEach((d) => { if (d._x !== undefined) d._x += dx; });
            }
            prev = R(b);
        });
    });

    // ---- a long link drops straight down one lane: a free x in every row it passes; where a bar is in the way,
    // that bar and the rest of its row move right to open the lane (their ends and devices with them)
    const laneOf = new Map();
    {
        const taken = new Map();
        const shiftRow = (row, from, dx) => row.slice(from).forEach((b) => {
            L.set(b, L.get(b) + dx);
            endsOf.get(b).forEach((e) => { e.x += dx; });
            devsOf.get(b).forEach((d) => { if (d._x !== undefined) d._x += dx; });
        });
        const blocker = (r, x) => rows[r].findIndex((b) => !b.via && x >= L.get(b) - 30 && x <= R(b) + 30);
        // while lanes are chosen nothing moves: each row's bars in x order, searched by halves (a row can hold
        // hundreds of bars, and a long link scores every gap of every row it passes)
        const barsOf = rows.map((row) => row.filter((b) => !b.via).sort((a, b) => L.get(a) - L.get(b)));
        const blockedBy = (r, x) => {
            const bars = barsOf[r];
            let lo = 0, hi = bars.length - 1, k = -1;
            while (lo <= hi) { const m = (lo + hi) >> 1; if (L.get(bars[m]) - 30 <= x) { k = m; lo = m + 1; } else hi = m - 1; }
            // bars do not overlap, so only the last one starting left of x (or its left neighbour, by the margin) can
            for (let i = Math.max(0, k - 1); i <= k; i++) if (i >= 0 && x <= R(bars[i]) + 30 && x >= L.get(bars[i]) - 30) return bars[i];
            return null;
        };
        const endsByKey = new Map();
        ends.forEach((e) => { const key = e.br.cell.id + '|' + e.k; if (!endsByKey.has(key)) endsByKey.set(key, []); endsByKey.get(key).push(e); });
        chainOf.forEach((chain, key) => {
            const es = endsByKey.get(key) || [];
            const hiEnd = es.find((e) => e.bus === chain[0]), loEnd = es.find((e) => e.bus === chain[chain.length - 1]);
            if (!hiEnd || !loEnd) return;
            const vs = chain.slice(1, -1), rs = vs.map((v) => depth.get(v));
            const cands = [hiEnd.x, loEnd.x];
            rs.forEach((r) => {
                const bars = barsOf[r];
                for (let i = 1; i < bars.length; i++) cands.push((R(bars[i - 1]) + L.get(bars[i])) / 2);
                if (bars.length) cands.push(L.get(bars[0]) - 60, R(bars[bars.length - 1]) + 60);
            });
            const lo = Math.min(hiEnd.x, loEnd.x), hi = Math.max(hiEnd.x, loEnd.x);
            const near = (r, x) => {        // a lane already within 24 px on row r (lanes kept in 24 px buckets)
                const bk = taken.get(r);
                if (!bk) return false;
                const k = Math.floor(x / 24);
                for (let i = k - 1; i <= k + 1; i++) if ((bk.get(i) || []).some((u) => Math.abs(u - x) < 24)) return true;
                return false;
            };
            const bound = (x) => Math.max(0, lo - x) * 2 + Math.max(0, x - hi) * 2 + (hi - lo);   // the score without pushes
            const score = (x) => {
                let push = 0;
                for (const r of rs) {
                    if (near(r, x)) return Infinity;
                    const bb = blockedBy(r, x);
                    if (bb) push += (x + 42 - L.get(bb)) * 3;   // opening a gap costs more than running across
                }
                return push + bound(x);
            };
            // nearest first; once no place left can beat the best, stop (a long link passes hundreds of gaps)
            const fin = cands.filter(Number.isFinite).sort((a, b) => bound(a) - bound(b));
            let x = fin[0], best = Infinity;
            for (const c of fin) {
                if (bound(c) >= best) break;
                const sc = score(c);
                if (sc < best) { best = sc; x = c; }
            }
            rs.forEach((r) => {
                if (!taken.has(r)) taken.set(r, new Map());
                const k = Math.floor(x / 24), bk = taken.get(r);
                if (!bk.has(k)) bk.set(k, []);
                bk.get(k).push(x);
            });
            laneOf.set(key, { x, rs });
        });
        // open the lanes left to right: a shift moves only what is right of its lane, so lanes already open stay open
        [...laneOf.entries()].sort((a, b) => a[1].x - b[1].x).forEach(([key, { x, rs }]) => {
            rs.forEach((r) => { const i = blocker(r, x); if (i >= 0) shiftRow(rows[r], i, x + 42 - L.get(rows[r][i])); });
            laneOf.set(key, rs.map(() => x));
        });
    }

    // ---- rows down the page: each channel as deep as its tracks
    const tracks = [...Array(nRows)].map(() => 0);
    const pairEnds = new Map();
    ends.forEach((e) => { const key = e.br.cell.id + '|' + e.k; if (!pairEnds.has(key)) pairEnds.set(key, []); pairEnds.get(key).push(e); });
    const jogs = [];
    const under = [...Array(nRows)].map(() => 0);   // tracks under a row's devices, for same-row elements
    pairEnds.forEach((pair) => {
        const [p, q] = pair;
        if (!p || !q || p.side === 'left' || p.side === 'right') return;
        if (p.bridge) { jogs.push({ pair, r: depth.get(p.bus), bridge: true }); return; }
        if (p.same) { const r = depth.get(p.bus); jogs.push({ pair, r, under: true, track: under[r]++ }); return; }
        const chain = chainOf.get(p.br.cell.id + '|' + p.k);
        if (chain) {
            const segs = [];
            for (let r = depth.get(chain[0]) + 1; r <= depth.get(chain[chain.length - 1]); r++) segs.push({ r, track: tracks[r]++ });
            jogs.push({ pair, chain, segs, lanes: laneOf.get(p.br.cell.id + '|' + p.k) });
            return;
        }
        const lower = depth.get(p.bus) >= depth.get(q.bus) ? p : q;
        const needs = Math.abs(p.x - q.x) >= 1 || p.br.kind !== 'edge';
        if (!needs) return;
        const r = depth.get(lower.bus);
        jogs.push({ pair, r, track: tracks[r]++ });
    });
    const rowStart = [], barY = [];
    let y = Y0;
    for (let r = 0; r < nRows; r++) {
        rowStart[r] = y;
        y += (tracks[r] ? CH_BASE + tracks[r] * TR : (r ? 30 : 0));
        if (rows[r].some((b) => devAbove.get(b).length)) y += TOP_DEV;
        barY[r] = y;
        const heavy = rows[r].some((b) => devBelow.get(b).length || endsOf.get(b).some((e) => e.el || (e.term && e.term.sw)));
        y += (heavy ? BELOW_DEV : BELOW_MIN) + under[r] * TR;
    }
    const trackY = (r, t) => rowStart[r] + 22 + t * TR;
    const jogOf = new Map(jogs.map((j) => [j.pair, j]));
    // the path of a long link from x0 (under its upper bar) to x1 (over its lower bar): a run in each row's
    // channel, down through each via between
    const longPath = (j, x0, x1) => {
        const xs = [x0, ...(j.lanes || j.chain.slice(1, -1).map((v) => L.get(v) + W.get(v) / 2)), x1];
        const pts = [];
        j.segs.forEach((sg, i) => {
            if (Math.abs(xs[i] - xs[i + 1]) < 1 && i > 0 && i < j.segs.length - 1) return;   // straight on through this row
            const yy = trackY(sg.r, sg.track); pts.push({ x: xs[i], y: yy }, { x: xs[i + 1], y: yy });
        });
        return pts;
    };

    // ---- draw
    (window.__sldTimes = window.__sldTimes || []).push(['mesh:routes', performance.now()]);
    model.beginUpdate();
    try {
        buses.forEach((b) => {
            const g = b.geometry.clone();
            g.x = L.get(b); g.width = W.get(b); g.y = barY[depth.get(b)] - g.height / 2;
            model.setGeometry(b, g);
        });
        const clearPoints = (e) => { const g = e.geometry && e.geometry.clone(); if (g && g.points) { g.points = null; model.setGeometry(e, g); } };
        const setPoints = (e, pts) => { const g = e.geometry.clone(); g.points = pts && pts.length ? pts.map((p) => point(p.x, p.y)) : null; model.setGeometry(e, g); };

        // devices
        buses.forEach((b) => {
            const yb = barY[depth.get(b)];
            [[devBelow.get(b), 1], [devAbove.get(b), -1]].forEach(([list, dir]) => list.forEach((d) => {
                const x = d._x !== undefined ? d._x : L.get(b) + PAD_L;
                let xDev = x, yPin = yb + dir * DROP;
                if (d.term.sw) {
                    const sw = d.term.sw;
                    const pSw = legPin(d.term.legs[1], sw, { fx: 0.5, fy: 0 }), pSd = legPin(d.term.legs[0], sw, { fx: 0.5, fy: 1 });
                    orientVertical(model, sw, dir > 0 ? pSw : pSd, dir > 0 ? pSd : pSw);
                    moveTo(model, sw, pSw, x, yb + dir * 40);
                    setBarEnd(model, d.term.legs[1], b, x);
                    const q = pinPos(sw, pSd);
                    xDev = q.x; yPin = q.y + dir * 40;
                    clearPoints(d.term.legs[0]);
                } else setBarEnd(model, d.term.legs[0], b, x);
                moveTo(model, d.cell, devPin(d), xDev, yPin);
            }));
        });

        // links
        pairEnds.forEach((pair) => {
            const [p, q] = pair;
            if (!p || !q) return;
            const br = p.br;
            if (br.kind === 'edge') {
                const j = jogOf.get(pair);
                setBarEnd(model, br.cell, p.bus, p.x);
                setBarEnd(model, br.cell, q.bus, q.x);
                if (j && j.chain) {
                    const hiEnd = j.chain[0] === p.bus ? p : q, loEnd = hiEnd === p ? q : p;
                    const pts = longPath(j, hiEnd.x, loEnd.x);
                    setPoints(br.cell, br.cell.source === hiEnd.bus ? pts : pts.reverse());
                } else if (j) {
                    const yt = j.bridge ? barY[j.r] - BRIDGE : trackY(j.r, j.track);
                    const [s, t] = br.cell.source === p.bus ? [p, q] : [q, p];
                    setPoints(br.cell, [{ x: s.x, y: yt }, { x: t.x, y: yt }]);
                } else clearPoints(br.cell);
                matchLineResults(graph, parent, br.cell);
                return;
            }
            // an element on the link: under the upper bar, on the vertical
            const up = p.side === 'down' ? p : q.side === 'down' ? q : p;
            const dn = up === p ? q : p;
            const ta = up.term, tb = dn.term;
            const yA = barY[depth.get(up.bus)];
            const pTop = ta.pin || pinOf(ta.legs[0], br.cell) || { fx: 0.5, fy: 0 };
            const pBot = tb.pin || pinOf(tb.legs[0], br.cell) || { fx: 0.5, fy: 1 };
            if (!br._placed) {
                let xa = up.x, ya = yA;
                if (ta.sw) {
                    const sw = ta.sw;
                    const pB = legPin(ta.legs[1], sw, { fx: 0.5, fy: 0 }), pE = legPin(ta.legs[0], sw, { fx: 0.5, fy: 1 });
                    orientVertical(model, sw, pB, pE);
                    moveTo(model, sw, pB, up.x, yA + 40);
                    setBarEnd(model, ta.legs[1], up.bus, up.x);
                    const qq = pinPos(sw, pE); xa = qq.x; ya = qq.y;
                    clearPoints(ta.legs[0]);
                } else setBarEnd(model, ta.legs[ta.legs.length - 1], up.bus, up.x);
                orientVertical(model, br.cell, pTop, pBot);
                moveTo(model, br.cell, pTop, xa, ya + (ta.sw ? 40 : 60));
                br._placed = true;
            }
            const pb = pinPos(br.cell, pBot);
            const j = jogOf.get(pair);
            const yt = !j ? null : j.chain ? 0 : j.under ? barY[j.r] + BELOW_DEV - 24 + j.track * TR : trackY(j.r, j.track);
            if (tb.sw) {
                const sw = tb.sw;
                const pE = legPin(tb.legs[0], sw, { fx: 0.5, fy: 0 }), pB = legPin(tb.legs[1], sw, { fx: 0.5, fy: 1 });
                orientVertical(model, sw, pE, pB);
                moveTo(model, sw, pE, pb.x, pb.y + 40);
                const qq = pinPos(sw, pB);
                clearPoints(tb.legs[0]);
                setBarEnd(model, tb.legs[1], dn.bus, dn.x, Math.abs(qq.x - dn.x) < 1 || yt === null ? null : [{ x: qq.x, y: Math.max(yt, qq.y + 10) }, { x: dn.x, y: Math.max(yt, qq.y + 10) }]);
            } else {
                const leg = tb.legs[tb.legs.length - 1];
                if (j && j.chain) {
                    const pts = longPath(j, pb.x, dn.x);
                    setBarEnd(model, leg, dn.bus, dn.x, leg.source === dn.bus ? pts.reverse() : pts);
                    return;
                }
                const yy = yt === null ? (pb.y + barY[depth.get(dn.bus)]) / 2 : Math.max(yt, pb.y + 10);
                setBarEnd(model, leg, dn.bus, dn.x, Math.abs(pb.x - dn.x) < 1 ? null : [{ x: pb.x, y: yy }, { x: dn.x, y: yy }]);
            }
        });

        placeResultBoxesBeside(graph, parent);
        resultTextBeside(model, graph, parent);
        // the bus name above its bar's left end: its ends may take lines from a neighbour on the row
        buses.forEach((b) => (graph.getChildCells(b, true, false) || []).forEach((k) => {
            if (shapeOf(k) || typeof k.value !== 'string') return;
            const g = k.geometry.clone();
            g.relative = true; g.x = 0; g.y = 0.5; g.offset = point(4, -8);
            model.setGeometry(k, g);
            model.setStyle(k, setStyleKeys(k.style, { align: 'left', verticalAlign: 'bottom' }));
        }));
        model.setStyle(parent, setStyleKeys(model.getStyle(parent), { sldAutoLayout: 1, sldMesh: 1 }));
    } finally {
        model.endUpdate();
    }
    (window.__sldTimes = window.__sldTimes || []).push(['mesh:model', performance.now()]);
    // arrangeSld tidies the result boxes once the drawing is updated
    return true;
}

window.arrangeMesh = arrangeMesh;
window.isMeshedSld = isMeshed;
