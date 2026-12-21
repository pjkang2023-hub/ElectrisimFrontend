/**
 * Drawings for the C003 microgrid (specs/reference_c003_*.drawio), laid out as an engineer would draw them.
 *
 * Why (user, 21 Dec 2026: "not optimal, no cross over arcs, multiple bus line for the same line?"): the spec builder's
 * 'transmission' layout puts buses on rows by hop count. On C003 that gave a 15,800-unit SOFC1A bar, every feeder end
 * and unit node drawn as a full-width bar of its own (one cable showed as two extra bars), and dual-fed units wired
 * across the page. Optimal Arrange cannot untangle it (731 crossings): each unit hangs from two boards.
 *
 * Two arrangements, picked from the boards the drawing has:
 *   Rev C / Rev C.2 (SOFC1A..): BESS2 (outer) and BESS1 (inner) above the main boards, their feeders nested so none
 *     cross; MVA --tie-- MVB with their own bays below; SOFC1A --BS1-- SOFC1B with the dual-fed units hanging between
 *     them and SOFC2A --BS2-- SOFC2B below.
 *   Ring / Ring 10 (RING_A..): MVA --tie-- MVB with their bays below; RING_A --segment-- RING_B under them with the
 *     units; the A and B ring cables drop from the outer ends of the main boards.
 * Bays are found by following the wires from each board, so names only pick the boards. Pass-through nodes (feeder
 * ends, unit HV/LV nodes) are short bars inside their bay, not long bars. Every bay is one vertical column, so wires
 * are straight; the bus end of each wire is pinned over its column. Positions, wire pins and switch rotations only:
 * no cell is added, removed or re-valued, so every study request is the same.
 *
 * Use (one undo step):  (await import('/js/electrisim/dev/c003Layout.js')).layoutC003(App._editorUi)
 */
import { shapeOf, attr, setStyleKeys } from '../sldAutoLayout.js';

const PITCH = 200;      // between bays on a board
const UNIT = 220;       // between dual-fed unit bays
const NODE_W = 60;      // a pass-through node bar
const JOG = 30;         // a load or genset leaves its node this far to the side of the wire coming in: straight on,
                        // the drawing checks read the wire as running through the node into the load
const COUPLER = 70;     // between items of a coupler drawn in line with two bars on one row

export function layoutC003(ui) {
    const L = context(ui);
    if (L.has('SOFC1A')) dualRadial(L);
    else if (L.has('RING_A')) ring(L);
    else throw new Error('C003 layout: neither SOFC1A nor RING_A on this diagram');
    return L.commit();
}

// ---- what every arrangement uses ---------------------------------------------------------------------------------

function context(ui) {
    const graph = ui.editor.graph;
    const model = graph.getModel();
    const parent = graph.getDefaultParent();
    const vertices = graph.getChildVertices(parent);
    const edges = graph.getChildEdges(parent);

    // names: the first word; converters as pcs:<word>, their DC sources as src:<word> (they share it)
    const PREFIX = { PCS: 'pcs:', SOFC: 'src:', Battery: 'src:' };
    const byName = new Map();
    for (const c of vertices) {
        const n = attr(c, 'name');
        if (!n) continue;
        const key = (PREFIX[shapeOf(c)] || '') + n.split(' ')[0];
        if (byName.has(key)) throw new Error('C003 layout: two elements named ' + key);
        byName.set(key, c);
    }
    const cell = (n) => {
        const c = byName.get(n);
        if (!c) throw new Error('C003 layout: no element named ' + n);
        return c;
    };
    const name = (c) => (attr(c, 'name') || c.id).split(' ')[0];

    // wiring: who is wired to whom; which pairs are joined by a cable drawn as a wire
    const adj = new Map();
    const cable = new Set();
    const link = (a, b) => { if (!adj.has(a)) adj.set(a, new Set()); adj.get(a).add(b); };
    for (const e of edges) {
        if (!e.source || !e.target) continue;
        link(e.source, e.target); link(e.target, e.source);
        if (shapeOf(e) === 'Line') { cable.add(e.source.id + '|' + e.target.id); cable.add(e.target.id + '|' + e.source.id); }
    }
    const nbrs = (c) => [...(adj.get(c) || [])];
    const cabled = (a, b) => cable.has(a.id + '|' + b.id);

    const boards = new Set();
    const kind = (c) => {
        const s = shapeOf(c);
        if (s === 'Bus') return 'node';
        if (s === 'Switch') return 'sw';
        if (s === 'Line') return 'line';     // a cable drawn as a symbol (a dot between two wires)
        return 'sym';
    };
    // The chain from board b through c: up to another board, a dead end, or a node where it forks.
    const walk = (b, c) => {
        const seq = [];
        let prev = b;
        while (c && !boards.has(c)) {
            seq.push(c);
            const nx = nbrs(c).filter((o) => o !== prev);
            if (nx.length !== 1) return { seq, end: null, fork: nx };
            prev = c; c = nx[0];
        }
        return { seq, end: c || null, fork: [] };
    };

    const geo = new Map();      // cell -> {x, y, w, h}
    const rot = new Map();      // switch -> rotation (0 = in line with the bars)
    const bars = new Map();     // bus -> {x0, x1, y}
    const inLine = new Set();   // cells of a coupler drawn along a row: wires meet bars at the facing end

    const put = (c, cx, cy) => { const g = c.geometry; geo.set(c, { x: cx - g.width / 2, y: cy - g.height / 2, w: g.width, h: g.height }); };
    const putTop = (c, cx, top) => { const g = c.geometry; geo.set(c, { x: cx - g.width / 2, y: top, w: g.width, h: g.height }); };
    const bar = (c, x0, x1, y) => { bars.set(c, { x0, x1, y }); };
    const vswitch = (c, cx, cy) => { put(c, cx, cy); rot.set(c, 90); };

    /*
     * A radial bay going down from a board bar at y0, its items in order (switch, node, transformer, node, converter,
     * source; or a load; ...). `after` says what sits just above the first item: 'board' or 'node'. Returns where the
     * bay ends, for bays drawn on from a node.
     */
    const down = (seq, x, y0, after = 'board') => {
        let prev = after, y = y0, h = 0, cx = x, prevCell = null;
        for (let i = 0; i < seq.length; i++) {
            const c = seq[i], k = kind(c), next = seq[i + 1];
            if (k === 'sw') {
                y = prev === 'board' ? y + 70 : prev === 'node' ? y + 80 : prev === 'sym' ? y + h + 40 : y + 50;
                vswitch(c, cx, y);
            } else if (k === 'node') {
                y = prev === 'board' || prev === 'sw' ? y + 80
                    : prev === 'sym' ? (shapeOf(prevCell) === 'Transformer' ? y + 150 : y + h + 40) : y + 50;
                // a load or genset after this node steps JOG aside
                const jog = next && (shapeOf(next) === 'Load' || shapeOf(next) === 'Generator') ? JOG : 0;
                bar(c, cx - NODE_W / 2, cx + jog + NODE_W / 2, y);
                cx += jog;
            } else if (k === 'line') {
                y += 50;
                put(c, cx, y);
            } else {
                y = prev === 'board' ? y + 60
                    : prev === 'node' ? y + (shapeOf(c) === 'Load' ? 60 : 40)
                        : prev === 'sw' ? y + 50 : prev === 'sym' ? y + h + 34 : y + 40;
                putTop(c, cx, y);
                h = c.geometry.height;
            }
            prev = k; prevCell = c;
        }
        return { x: cx, y };
    };

    /*
     * A cable between two boards on different rows, in one column: items from the upper board down to the cable,
     * then from the lower board up. seq runs from the upper board to the lower one.
     */
    const feeder = (seq, x, yTop, yBot, top, bot) => {
        // where the cable is: a dot item, or a wire drawn as a cable
        let split = seq.length, dot = null;
        const chainCells = [top, ...seq, bot];
        for (let i = 0; i < chainCells.length - 1; i++) {
            if (kind(chainCells[i]) === 'line') { split = i - 1; dot = chainCells[i]; break; }
            if (cabled(chainCells[i], chainCells[i + 1])) { split = i; break; }
        }
        const upper = seq.slice(0, split);
        const lower = seq.slice(dot ? split + 1 : split).reverse();
        down(upper, x, yTop);
        // the lower part, mirrored up from the lower board
        let y = yBot, prev = 'board';
        for (const c of lower) {
            const k = kind(c);
            if (k === 'sw') { y = y - 70; vswitch(c, x, y); } else if (k === 'node') { y = y - 80; bar(c, x - NODE_W / 2, x + NODE_W / 2, y); } else throw new Error('C003 layout: unexpected ' + name(c) + ' in a feeder');
            prev = k;
        }
        if (dot) put(dot, x, (yTop + yBot) / 2);
        return prev;
    };

    /* A coupler between two bars on one row: its items in line, left to right. Returns the gap it needs. */
    const couplerWidth = (seq, left, right) => {
        let w = 0;
        const cells = [left, ...seq];
        for (let i = 1; i < cells.length; i++) w += cabled(cells[i - 1], cells[i]) ? 2 * COUPLER : COUPLER;
        return w + (seq.length && cabled(seq[seq.length - 1], right) ? 2 * COUPLER : COUPLER);
    };
    const coupler = (seq, xLeft, y, left) => {
        let x = xLeft;
        const cells = [left, ...seq];
        for (let i = 1; i < cells.length; i++) {
            const c = cells[i];
            x += cabled(cells[i - 1], c) ? 2 * COUPLER : COUPLER;
            if (kind(c) === 'node') bar(c, x - NODE_W / 2, x + NODE_W / 2, y);
            else { put(c, x, y); if (kind(c) === 'sw') rot.set(c, 0); }
            inLine.add(c);
        }
    };

    // the departures of a board, sorted into couplers / feeders (to another board), forks and radial bays
    const departures = (b) => nbrs(b).map((c) => ({ first: c, ...walk(b, c) }));
    // radial bays in drawing order: earthing, genset, converters, units, loads
    const RANK = { Grounding: 0, Generator: 1, Battery: 2, PCS: 2, SOFC: 3, Load: 4 };
    const radials = (b) => departures(b)
        .filter((d) => !d.end && !d.fork.length)
        .map((d) => ({ ...d, tail: d.seq[d.seq.length - 1] }))
        .sort((p, q) => (RANK[family(p.tail)] ?? 9) - (RANK[family(q.tail)] ?? 9) || name(p.tail).localeCompare(name(q.tail)));
    const linkTo = (b, other) => {
        const d = departures(b).filter((p) => p.end === other);
        if (d.length !== 1) throw new Error(`C003 layout: ${d.length} links from ${name(b)} to ${name(other)}`);
        return d[0].seq;
    };

    const commit = () => {
        // every wired element must have been placed
        const missing = vertices.filter((c) => adj.has(c) && !geo.has(c) && !bars.has(c)).map(name);
        if (missing.length) throw new Error('C003 layout: not placed: ' + missing.join(', '));
        model.beginUpdate();
        try {
            for (const [c, b] of geo) {
                const g = c.geometry.clone();
                g.x = b.x; g.y = b.y;
                model.setGeometry(c, g);
            }
            for (const [c, r] of rot) model.setStyle(c, setStyleKeys(c.style, { rotation: r || null }));
            for (const [c, b] of bars) {
                const g = c.geometry.clone();
                g.x = b.x0; g.width = b.x1 - b.x0; g.y = b.y - g.height / 2;
                model.setGeometry(c, g);
            }
            // wires: no waypoints; the bus end pinned straight over (or under) the other end's column
            const centreX = (c) => {
                const b = geo.get(c);
                if (b) return b.x + b.w / 2;
                const r = bars.get(c);
                return r ? (r.x0 + r.x1) / 2 : null;
            };
            for (const e of edges) {
                const s = e.source, t = e.target;
                if (!s || !t) continue;
                const keys = {};
                for (const [end, other, pre] of [[s, t, 'exit'], [t, s, 'entry']]) {
                    const r = bars.get(end);
                    if (!r) continue;
                    let px;
                    if (inLine.has(other) || inLine.has(end)) {
                        // along a row: the wire leaves the bar end that faces the other end
                        px = centreX(other) < (r.x0 + r.x1) / 2 ? r.x0 : r.x1;
                    } else if (bars.has(other)) {
                        const o = bars.get(other);
                        px = (Math.max(r.x0, o.x0) + Math.min(r.x1, o.x1)) / 2;   // cable between two nodes
                    } else {
                        px = Math.min(r.x1, Math.max(r.x0, centreX(other)));
                    }
                    const f = (px - r.x0) / (r.x1 - r.x0);
                    Object.assign(keys, { [pre + 'X']: f, [pre + 'Y']: 0.5, [pre + 'Dx']: 0, [pre + 'Dy']: 0, [pre + 'Perimeter']: 0 });
                }
                model.setStyle(e, setStyleKeys(e.style, keys));
                const g = e.geometry && e.geometry.clone();
                if (g && g.points && g.points.length) { g.points = []; model.setGeometry(e, g); }
            }
        } finally {
            model.endUpdate();
        }
        return { placed: geo.size, buses: bars.size };
    };

    return { cell, has: (n) => byName.has(n), name, shapeOf, boards, walk, departures, radials, linkTo,
        down, feeder, coupler, couplerWidth, bar, vswitch, putTop, commit };
}

// ---- Rev C and Rev C.2: two main boards, two BESS boards, four SOFC boards with dual-fed units ---------------------

function dualRadial(L) {
    const ROW = { BESS2: 100, BESS1: 760, MV: 1420, GEN1: 2080, GEN2: 2720 };
    const B = {};
    for (const n of ['MVA', 'MVB', 'SOFC1A', 'SOFC1B', 'SOFC2A', 'SOFC2B', 'BESS1', 'BESS2']) { B[n] = L.cell(n); L.boards.add(B[n]); }
    const tie = L.linkTo(B.MVA, B.MVB);
    const bs1 = L.linkTo(B.SOFC1A, B.SOFC1B);
    const bs2 = L.linkTo(B.SOFC2A, B.SOFC2B);

    // ---- columns along the main boards ----------------------------------------------------------------------------
    // MVA: S2A, S1A, its own bays, E2A, E1A | BESS1's bays, the tie under them | E1B, E2B, MVB's own bays (mirrored)
    let x = 200;
    const col = {};
    col.S2A = x; x += PITCH;
    col.S1A = x; x += PITCH;
    const mvaBays = L.radials(B.MVA);
    for (const d of mvaBays) { d.x = x; x += PITCH; }
    col.E2A = x; x += PITCH;
    col.E1A = x;
    const bess1Bays = arrangeAround(L.radials(B.BESS1));
    bess1Bays.forEach((d, i) => { d.x = col.E1A + (i + 1) * PITCH; });
    const tieX = col.E1A + Math.ceil(bess1Bays.length / 2) * PITCH;
    col.E1B = col.E1A + (bess1Bays.length + 1) * PITCH;
    x = col.E1B + PITCH;
    col.E2B = x; x += PITCH;
    const mvbBays = L.radials(B.MVB).reverse();
    for (const d of mvbBays) { d.x = x; x += PITCH; }

    // ---- SOFC block A: SOFC1A over SOFC2A, the dual-fed units between; S2A passes left of SOFC1A -----------------
    const units = (b) => L.departures(b).filter((d) => d.fork.length)
        .sort((p, q) => L.name(p.seq[0]).localeCompare(L.name(q.seq[0])));
    const unitBay = (d, other, cx) => {
        // first switch, the HV node (forks to the other board and to the unit), the unit beside
        const [cb1, hv] = d.seq;
        if (L.shapeOf(hv) !== 'Bus' || d.seq.length !== 2) throw new Error('C003 layout: unexpected unit bay at ' + L.name(cb1));
        const toOther = d.fork.map((c) => L.walk(hv, c)).find((w) => w.end === other);
        const tail = d.fork.map((c) => L.walk(hv, c)).find((w) => !w.end);
        if (!toOther || !tail || toOther.seq.length !== 1) throw new Error('C003 layout: unit at ' + L.name(cb1) + ' is not dual-fed');
        L.vswitch(cb1, cx, ROW.GEN1 + 70);
        L.bar(hv, cx - NODE_W / 2, cx + 90 + NODE_W / 2, ROW.GEN1 + 150);
        L.down(tail.seq, cx + 90, ROW.GEN1 + 150, 'node');
        L.vswitch(toOther.seq[0], cx, ROW.GEN2 - 70);
    };
    let ux = col.S1A + PITCH;
    for (const d of units(B.SOFC1A)) { unitBay(d, B.SOFC2A, ux); ux += UNIT; }
    const a1x0 = col.S2A + 100;
    const a1x1 = ux - UNIT + 90 + 60;
    L.bar(B.SOFC1A, a1x0, a1x1, ROW.GEN1);
    L.bar(B.SOFC2A, col.S2A - 50, a1x1, ROW.GEN2);
    // bus sections: the coupler sits in the gap at bar height
    const gap = Math.max(L.couplerWidth(bs1, B.SOFC1A, B.SOFC1B), L.couplerWidth(bs2, B.SOFC2A, B.SOFC2B));
    const b1x0 = a1x1 + gap;
    L.coupler(bs1, a1x1, ROW.GEN1, B.SOFC1A);
    L.coupler(bs2, a1x1, ROW.GEN2, B.SOFC2A);

    // ---- SOFC block B, mirrored: S1B over SOFC1B, S2B passes right of it -------------------------------------------
    col.S1B = Math.max(x, b1x0 + 100);
    ux = col.S1B + PITCH;
    for (const d of units(B.SOFC1B)) { unitBay(d, B.SOFC2B, ux); ux += UNIT; }
    const b1x1 = ux - UNIT + 90 + 60;
    col.S2B = b1x1 + 100;
    L.bar(B.SOFC1B, b1x0, b1x1, ROW.GEN1);
    L.bar(B.SOFC2B, b1x0, col.S2B + 50, ROW.GEN2);

    // ---- main boards and their bays ---------------------------------------------------------------------------------
    const tieW = L.couplerWidth(tie, B.MVA, B.MVB);
    L.bar(B.MVA, col.S2A - 50, tieX - tieW / 2, ROW.MV);
    L.bar(B.MVB, tieX + tieW / 2, col.S2B + 50, ROW.MV);
    L.coupler(tie, tieX - tieW / 2, ROW.MV, B.MVA);
    for (const d of [...mvaBays, ...mvbBays]) L.down(d.seq, d.x, ROW.MV);

    // SOFC feeders: main board down to the SOFC boards
    L.feeder(L.linkTo(B.MVA, B.SOFC1A), col.S1A, ROW.MV, ROW.GEN1, B.MVA, B.SOFC1A);
    L.feeder(L.linkTo(B.MVA, B.SOFC2A), col.S2A, ROW.MV, ROW.GEN2, B.MVA, B.SOFC2A);
    L.feeder(L.linkTo(B.MVB, B.SOFC1B), col.S1B, ROW.MV, ROW.GEN1, B.MVB, B.SOFC1B);
    L.feeder(L.linkTo(B.MVB, B.SOFC2B), col.S2B, ROW.MV, ROW.GEN2, B.MVB, B.SOFC2B);

    // ---- BESS boards above, nested: BESS2 spans E2A..E2B, BESS1 spans E1A..E1B ----------------------------------------
    L.bar(B.BESS1, col.E1A - 50, col.E1B + 50, ROW.BESS1);
    L.bar(B.BESS2, col.E2A - 50, col.E2B + 50, ROW.BESS2);
    for (const d of bess1Bays) L.down(d.seq, d.x, ROW.BESS1);
    // BESS2's bays in the same columns as BESS1's (they end above BESS1)
    const bess2Bays = arrangeAround(L.radials(B.BESS2));
    if (bess2Bays.length > bess1Bays.length) throw new Error('C003 layout: BESS2 has more bays than BESS1');
    bess2Bays.forEach((d, i) => L.down(d.seq, bess1Bays[i].x, ROW.BESS2));
    // BESS feeders: board down to the main boards
    L.feeder(L.linkTo(B.BESS1, B.MVA), col.E1A, ROW.BESS1, ROW.MV, B.BESS1, B.MVA);
    L.feeder(L.linkTo(B.BESS1, B.MVB), col.E1B, ROW.BESS1, ROW.MV, B.BESS1, B.MVB);
    L.feeder(L.linkTo(B.BESS2, B.MVA), col.E2A, ROW.BESS2, ROW.MV, B.BESS2, B.MVA);
    L.feeder(L.linkTo(B.BESS2, B.MVB), col.E2B, ROW.BESS2, ROW.MV, B.BESS2, B.MVB);
}

/** The shape's first word ('Grounding Transformer' is 'Grounding'). */
function family(c) {
    return shapeOf(c).split(' ')[0];
}

/** A BESS board's bays: converters either side, its earthing in the middle (the tie sits under it). */
function arrangeAround(bays) {
    const earth = bays.filter((d) => family(d.tail) === 'Grounding');
    const rest = bays.filter((d) => family(d.tail) !== 'Grounding');
    const half = Math.ceil(rest.length / 2);
    return [...rest.slice(0, half), ...earth, ...rest.slice(half)];
}

// ---- Ring and Ring 10: two main boards over two ring boards --------------------------------------------------------

function ring(L) {
    const ROW = { MV: 100, RING: 760 };
    const B = {};
    for (const n of ['MVA', 'MVB', 'RING_A', 'RING_B']) { B[n] = L.cell(n); L.boards.add(B[n]); }
    const tie = L.linkTo(B.MVA, B.MVB);
    const seg = L.linkTo(B.RING_A, B.RING_B);
    const feedA = L.linkTo(B.MVA, B.RING_A);
    const feedB = L.linkTo(B.MVB, B.RING_B);
    for (const b of Object.values(B)) {
        const odd = L.departures(b).filter((d) => d.fork.length);
        if (odd.length) throw new Error('C003 layout: unexpected fork at ' + L.name(odd[0].seq[0]));
    }

    // ring row: A feeder column, RING_A's bays, the segment, RING_B's bays, B feeder column
    const xA = 200;
    let x = xA + PITCH;
    const ringA = L.radials(B.RING_A);
    for (const d of ringA) { d.x = x; x += PITCH; }
    const ra1 = x - PITCH + 100;
    const segW = L.couplerWidth(seg, B.RING_A, B.RING_B);
    const rb0 = ra1 + segW;
    x = rb0 + 100;
    const ringB = L.radials(B.RING_B);
    for (const d of ringB) { d.x = x; x += PITCH; }

    // main row: MVA's bays end at the tie, which sits over the segment; MVB's bays follow it
    const mva = L.radials(B.MVA);
    const mvb = L.radials(B.MVB);
    const tieW = L.couplerWidth(tie, B.MVA, B.MVB);
    const tieX = (ra1 + rb0) / 2;
    let mx = Math.max(xA + PITCH, tieX - tieW / 2 - 100 - (mva.length - 1) * PITCH);
    for (const d of mva) { d.x = mx; mx += PITCH; }
    const ma1 = Math.max(mx - PITCH + 100, tieX - tieW / 2);
    const mb0 = ma1 + tieW;
    mx = mb0 + 100;
    for (const d of mvb) { d.x = mx; mx += PITCH; }
    const xB = Math.max(x, mx);

    L.bar(B.MVA, xA - 50, ma1, ROW.MV);
    L.bar(B.MVB, mb0, xB + 50, ROW.MV);
    L.bar(B.RING_A, xA - 50, ra1, ROW.RING);
    L.bar(B.RING_B, rb0, xB + 50, ROW.RING);
    L.coupler(tie, ma1, ROW.MV, B.MVA);
    L.coupler(seg, ra1, ROW.RING, B.RING_A);
    for (const d of [...mva, ...mvb]) L.down(d.seq, d.x, ROW.MV);
    for (const d of [...ringA, ...ringB]) L.down(d.seq, d.x, ROW.RING);
    L.feeder(feedA, xA, ROW.MV, ROW.RING, B.MVA, B.RING_A);
    L.feeder(feedB, xB, ROW.MV, ROW.RING, B.MVB, B.RING_B);
}
