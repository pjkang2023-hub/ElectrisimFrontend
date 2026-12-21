/**
 * Drawing for the C003 Rev C.2 microgrid (specs/reference_c003_revc2.drawio), laid out as an engineer would draw it.
 *
 * Why (user, 21 Dec 2026: "not optimal, no cross over arcs, multiple bus line for the same line?"): the spec builder's
 * 'transmission' layout puts buses on rows by hop count. On C003 that gave a 15,800-unit SOFC1A bar, every feeder end
 * and unit node drawn as a full-width bar of its own (one cable showed as two extra bars), and 19 dual-fed units
 * wired across the page. Optimal Arrange cannot untangle it (731 crossings): each unit hangs from two boards.
 *
 * Layout, top to bottom (positions only: no cell is added, removed or re-valued, so every study request is the same):
 *   BESS2 (outer) and BESS1 (inner) above the main boards, their feeders nested so none cross;
 *   MVA --CB_TIE-- MVB, with their own bays (PCS, loads, genset, earthing) hanging below;
 *   SOFC1A --CB_BS1-- SOFC1B, the units hanging between them and SOFC2A --CB_BS2-- SOFC2B below.
 * Pass-through nodes (feeder ends, unit HV/LV nodes) are short junction bars inside their bay, not long bars.
 * Every bay is one vertical column, so wires are straight; the bus end of each wire is pinned over its column.
 *
 * Use (one undo step):  (await import('/js/electrisim/dev/c003Layout.js')).layoutC003(App._editorUi)
 */
import { shapeOf, attr, setStyleKeys } from '../sldAutoLayout.js';

const PITCH = 200;      // between bays on a board
const UNIT = 220;       // between dual-fed unit bays
const NODE_W = 60;      // a pass-through node bar
const ROW = {           // bar y of each row
    BESS2: 100, BESS1: 760, MV: 1420, GEN1: 2080, GEN2: 2720,
};
// offsets below a bar for a bay going down
const D = { cb: 70, node: 150, tr: 190, lv: 340, pcs: 380, src: 470, load: 210, gt: 60, gen: 380 };

export function layoutC003(ui) {
    const graph = ui.editor.graph;
    const model = graph.getModel();
    const parent = graph.getDefaultParent();
    const byName = new Map();
    // keyed by the name's first word; converters as pcs:<word>, their DC sources as src:<word> (they share it)
    const PREFIX = { PCS: 'pcs:', SOFC: 'src:', Battery: 'src:' };
    for (const c of graph.getChildVertices(parent)) {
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
    const has = (n) => byName.has(n);
    for (const n of ['MVA', 'MVB', 'SOFC1A', 'SOFC1B', 'SOFC2A', 'SOFC2B', 'BESS1', 'BESS2', 'CB_TIE', 'CB_BS1', 'CB_BS2'])
        cell(n);

    const geo = new Map();      // cell -> {x, y, w, h}
    const rot = new Map();      // switch -> rotation
    const pins = new Map();     // bus cell -> [{x}] (pins are set per wire later)
    const bars = new Map();     // bus -> {x0, x1, y}

    const put = (n, cx, cy) => {        // centre a symbol at (cx, cy)
        const c = cell(n), g = c.geometry;
        geo.set(c, { x: cx - g.width / 2, y: cy - g.height / 2, w: g.width, h: g.height });
    };
    const putTop = (n, cx, top) => {     // a symbol whose top terminal is at `top`
        const c = cell(n), g = c.geometry;
        geo.set(c, { x: cx - g.width / 2, y: top, w: g.width, h: g.height });
    };
    const node = (n, x0, x1, y) => { bars.set(cell(n), { x0, x1, y }); };
    const vswitch = (n, cx, cy) => { put(n, cx, cy); rot.set(cell(n), 90); };
    const hswitch = (n, cx, cy) => { put(n, cx, cy); rot.set(cell(n), 0); };

    // A bay going down from a board at y0: CB, HV node, transformer, LV node, converter, source.
    const pcsBay = (x, y0, cb, hv, tr, lv, pcs, src) => {
        vswitch(cb, x, y0 + D.cb);
        node(hv, x - NODE_W / 2, x + NODE_W / 2, y0 + D.node);
        putTop(tr, x, y0 + D.tr);
        node(lv, x - NODE_W / 2, x + NODE_W / 2, y0 + D.lv);
        putTop(pcs, x, y0 + D.pcs);
        putTop(src, x, y0 + D.src);
    };
    // A load (or genset) leaves its node JOG to the side of the wire coming in: straight on, the drawing checks read
    // the wire as running through the node into the load.
    const JOG = 30;
    const loadBay = (x, y0, cb, nd, load) => {
        vswitch(cb, x, y0 + D.cb);
        node(nd, x - NODE_W / 2, x + JOG + NODE_W / 2, y0 + D.node);
        putTop(load, x + JOG, y0 + D.load);
    };
    // A feeder: board at yTop, CB, node, cable, node, CB, board at yBot (cable drawn between the two nodes).
    const feeder = (x, yTop, cbTop, nTop, nBot, cbBot, yBot) => {
        vswitch(cbTop, x, yTop + D.cb);
        node(nTop, x - NODE_W / 2, x + NODE_W / 2, yTop + D.node);
        node(nBot, x - NODE_W / 2, x + NODE_W / 2, yBot - D.node);
        vswitch(cbBot, x, yBot - D.cb);
    };

    // ---- columns along the main boards ----------------------------------------------------------------------------
    let x = 200;
    const col = {};
    for (const k of ['S2A', 'S1A', 'GT_MVA', 'GEN', 'PCS5', 'IT_cordA', 'OTHER_A', 'E2A', 'E1A']) { col[k] = x; x += PITCH; }
    // BESS1 (inner) sits between E1A and E1B with PCS1, its earthing and PCS2; the tie is under it
    const e1aX = col.E1A;
    col.PCS1 = e1aX + PITCH; col.GT_BESS1 = e1aX + 2 * PITCH; col.PCS2 = e1aX + 3 * PITCH; col.E1B = e1aX + 4 * PITCH;
    const tieX = col.GT_BESS1;
    x = col.E1B + PITCH;
    for (const k of ['E2B', 'OTHER_B', 'IT_cordB', 'PCS6', 'GT_MVB']) { col[k] = x; x += PITCH; }

    // ---- SOFC block A: SOFC1A over SOFC2A, the dual-fed units between; S2A passes left of SOFC1A -----------------
    const unitsA = ['01', '02', '03', '04', '05', '11', '12', '13', '14', '15'].filter((u) => has('TR_SOFC' + u));
    const unitsB = ['06', '07', '08', '09', '10', '16', '17', '18', '19'].filter((u) => has('TR_SOFC' + u));
    const a1x0 = col.S2A + 100;
    let ux = col.S1A + PITCH;
    const unitBay = (u, cx) => {
        vswitch(`CB_SOFC${u}_1`, cx, ROW.GEN1 + D.cb);
        node(`SOFC${u}_HV`, cx - NODE_W / 2, cx + 90 + NODE_W / 2, ROW.GEN1 + D.node);
        putTop(`TR_SOFC${u}`, cx + 90, ROW.GEN1 + D.tr);
        node(`SOFC${u}_LV`, cx + 90 - NODE_W / 2, cx + 90 + NODE_W / 2, ROW.GEN1 + D.lv);
        putTop(`pcs:SOFC${u}`, cx + 90, ROW.GEN1 + D.pcs);
        putTop(`src:SOFC${u}`, cx + 90, ROW.GEN1 + D.src);
        vswitch(`CB_SOFC${u}_2`, cx, ROW.GEN2 - D.cb);
    };
    for (const u of unitsA) { unitBay(u, ux); ux += UNIT; }
    const a1x1 = ux - UNIT + 90 + 60;
    node('SOFC1A', a1x0, a1x1, ROW.GEN1);
    node('SOFC2A', col.S2A - 50, a1x1, ROW.GEN2);
    // bus sections: the coupler sits in the gap at bar height
    const b1x0 = a1x1 + 140;
    hswitch('CB_BS1', (a1x1 + b1x0) / 2, ROW.GEN1);
    hswitch('CB_BS2', (a1x1 + b1x0) / 2, ROW.GEN2);

    // ---- SOFC block B, mirrored: S1B over SOFC1B, S2B passes right of it -------------------------------------------
    col.S1B = Math.max(x, b1x0 + 100);
    ux = col.S1B + PITCH;
    for (const u of unitsB) { unitBay(u, ux); ux += UNIT; }
    const b1x1 = ux - UNIT + 90 + 60;
    col.S2B = b1x1 + 100;
    node('SOFC1B', b1x0, b1x1, ROW.GEN1);
    node('SOFC2B', b1x0, col.S2B + 50, ROW.GEN2);

    // ---- main boards and their bays ---------------------------------------------------------------------------------
    node('MVA', col.S2A - 50, tieX - 70, ROW.MV);
    node('MVB', tieX + 70, col.S2B + 50, ROW.MV);
    hswitch('CB_TIE', tieX, ROW.MV);
    putTop('GT_MVA', col.GT_MVA, ROW.MV + D.gt);
    putTop('GT_MVB', col.GT_MVB, ROW.MV + D.gt);
    if (has('CB_GEN')) {
        vswitch('CB_GEN', col.GEN, ROW.MV + D.cb);
        node('GEN_HV', col.GEN - NODE_W / 2, col.GEN + NODE_W / 2, ROW.MV + D.node);
        putTop('TR_GEN', col.GEN, ROW.MV + D.tr);
        node('GEN_LV', col.GEN - NODE_W / 2, col.GEN + JOG + NODE_W / 2, ROW.MV + D.lv);
        putTop('GEN_BS', col.GEN + JOG, ROW.MV + D.gen);
    }
    pcsBay(col.PCS5, ROW.MV, 'CB_PCS5', 'PCS5_HV', 'TR_PCS5', 'PCS5_LV', 'pcs:PCS5', 'src:PCS5');
    pcsBay(col.PCS6, ROW.MV, 'CB_PCS6', 'PCS6_HV', 'TR_PCS6', 'PCS6_LV', 'pcs:PCS6', 'src:PCS6');
    loadBay(col.IT_cordA, ROW.MV, 'CB_L_IT_cordA', 'IT_cordA_N', 'IT_cordA');
    loadBay(col.OTHER_A, ROW.MV, 'CB_L_OTHER_A', 'OTHER_A_N', 'OTHER_A');
    loadBay(col.IT_cordB, ROW.MV, 'CB_L_IT_cordB', 'IT_cordB_N', 'IT_cordB');
    loadBay(col.OTHER_B, ROW.MV, 'CB_L_OTHER_B', 'OTHER_B_N', 'OTHER_B');

    // SOFC feeders: main board down to the SOFC boards
    feeder(col.S1A, ROW.MV, 'CB_F_S1A_FAR', 'F_S1A_FAR_N', 'F_S1A_N', 'CB_F_S1A', ROW.GEN1);
    feeder(col.S2A, ROW.MV, 'CB_F_S2A_FAR', 'F_S2A_FAR_N', 'F_S2A_N', 'CB_F_S2A', ROW.GEN2);
    feeder(col.S1B, ROW.MV, 'CB_F_S1B_FAR', 'F_S1B_FAR_N', 'F_S1B_N', 'CB_F_S1B', ROW.GEN1);
    feeder(col.S2B, ROW.MV, 'CB_F_S2B_FAR', 'F_S2B_FAR_N', 'F_S2B_N', 'CB_F_S2B', ROW.GEN2);

    // ---- BESS boards above, nested: BESS2 spans E2A..E2B, BESS1 spans E1A..E1B ----------------------------------------
    node('BESS1', col.E1A - 50, col.E1B + 50, ROW.BESS1);
    node('BESS2', col.E2A - 50, col.E2B + 50, ROW.BESS2);
    pcsBay(col.PCS1, ROW.BESS1, 'CB_PCS1', 'PCS1_HV', 'TR_PCS1', 'PCS1_LV', 'pcs:PCS1', 'src:PCS1');
    pcsBay(col.PCS2, ROW.BESS1, 'CB_PCS2', 'PCS2_HV', 'TR_PCS2', 'PCS2_LV', 'pcs:PCS2', 'src:PCS2');
    putTop('GT_BESS1', col.GT_BESS1, ROW.BESS1 + D.gt);
    pcsBay(col.PCS1, ROW.BESS2, 'CB_PCS3', 'PCS3_HV', 'TR_PCS3', 'PCS3_LV', 'pcs:PCS3', 'src:PCS3');
    pcsBay(col.PCS2, ROW.BESS2, 'CB_PCS4', 'PCS4_HV', 'TR_PCS4', 'PCS4_LV', 'pcs:PCS4', 'src:PCS4');
    putTop('GT_BESS2', col.GT_BESS1, ROW.BESS2 + D.gt);
    // BESS feeders: board down to the main boards (the BESS end is the "_N" node, the main-board end "_FAR_N")
    feeder(col.E1A, ROW.BESS1, 'CB_F_E1A', 'F_E1A_N', 'F_E1A_FAR_N', 'CB_F_E1A_FAR', ROW.MV);
    feeder(col.E1B, ROW.BESS1, 'CB_F_E1B', 'F_E1B_N', 'F_E1B_FAR_N', 'CB_F_E1B_FAR', ROW.MV);
    feeder(col.E2A, ROW.BESS2, 'CB_F_E2A', 'F_E2A_N', 'F_E2A_FAR_N', 'CB_F_E2A_FAR', ROW.MV);
    feeder(col.E2B, ROW.BESS2, 'CB_F_E2B', 'F_E2B_N', 'F_E2B_FAR_N', 'CB_F_E2B_FAR', ROW.MV);

    // every bus must have been placed
    const missing = graph.getChildVertices(parent).filter((c) => shapeOf(c) === 'Bus' && !bars.has(c)).map((c) => attr(c, 'name'));
    if (missing.length) throw new Error('C003 layout: buses not placed: ' + missing.join(', '));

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
            const bar = bars.get(c);
            return bar ? (bar.x0 + bar.x1) / 2 : null;
        };
        const edges = graph.getChildEdges(parent);
        for (const e of edges) {
            const s = e.source, t = e.target;
            if (!s || !t) continue;
            const keys = {};
            for (const [end, other, pre] of [[s, t, 'exit'], [t, s, 'entry']]) {
                const bar = bars.get(end);
                if (!bar) continue;
                let px;
                if (shapeOf(other) === 'Switch' && rot.get(other) === 0) {
                    // a bus coupler: the wire leaves the bar end that faces it
                    px = centreX(other) < bar.x0 ? bar.x0 : bar.x1;
                } else if (bars.has(other)) {
                    px = (Math.max(bar.x0, bars.get(other).x0) + Math.min(bar.x1, bars.get(other).x1)) / 2;   // cable between two nodes
                } else {
                    px = Math.min(bar.x1, Math.max(bar.x0, centreX(other)));
                }
                const f = (px - bar.x0) / (bar.x1 - bar.x0);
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
}
