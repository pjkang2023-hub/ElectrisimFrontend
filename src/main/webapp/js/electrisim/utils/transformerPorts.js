/**
 * Transformer sides from the terminals the wires are pinned to (SLD plan §4, "ports in the studies";
 * user's choice 21 Dec 2026: "Ports in the studies").
 *
 * A wire stores which terminal of the transformer it ends on: exitX/exitY when the transformer is the
 * wire's source, entryX/entryY when it is the target, as fractions of the symbol's box before rotation
 * and flips. The IEC symbols name those terminals (sldView/ports.js): HV and LV, plus MV on a
 * three-winding transformer. When every winding's bus can be told this way, that is the answer;
 * otherwise callers keep ranking the buses by vn_kv, as before.
 *
 * Measured on the 15 golden diagrams before this change: every two-winding transformer whose terminals are
 * named already agreed with the vn_kv ranking, so the payloads do not change; for three-winding ones only
 * the HV terminal is used (see below). Terminals decide when the two
 * buses have the same or no voltage, or when a bus voltage is set wrongly (then the existing
 * winding-voltage check reports it instead of the windings being swapped silently).
 */

import { portsFor } from '../sldView/ports.js';

// The IEC symbol each transformer type is drawn with when its style names no picture (as in sldStyle.js).
const SYMBOL = { 'Transformer': 'transformer-v', 'Three Winding Transformer': '3w-transformer-v' };

const TOL = 0.12;   // how far (in box fractions) a pinned point may sit from a terminal

const styleOf = (c) => String((c && c.style) || '');
const shapeOf = (c) => (/(?:^|;)\s*shapeELXXX=([^;]+)/.exec(styleOf(c)) || [])[1] || null;
const styleKey = (c, k) => {
    const m = new RegExp('(?:^|;)\\s*' + k + '=([^;]*)').exec(styleOf(c));
    return m ? m[1] : undefined;
};
const isBus = (c) => !!c && !c.edge && (shapeOf(c) === 'Bus' || styleOf(c).includes('mxgraph.electrical.transmission.busbar'));

/** The symbol file a transformer cell is drawn with (as the new SLD view draws it). */
function symbolHref(cell) {
    const img = styleKey(cell, 'image');
    if (img && styleKey(cell, 'shape') === 'image') return img;
    const name = SYMBOL[shapeOf(cell)];
    return name ? `images/electrical/sym-${name}.svg` : null;
}

/** The named terminal ('hv', 'mv', 'lv') this wire is pinned to on the transformer, or null. */
export function terminalOf(edge, cell, ports) {
    const src = edge.source === cell;
    const fx = parseFloat(styleKey(edge, src ? 'exitX' : 'entryX'));
    const fy = parseFloat(styleKey(edge, src ? 'exitY' : 'entryY'));
    if (!Number.isFinite(fx) || !Number.isFinite(fy)) return null;
    let best = null, bestD = Infinity;
    for (const p of ports) {
        const d = Math.hypot(p.fx - fx, p.fy - fy);
        if (d < bestD) { bestD = d; best = p; }
    }
    return best && bestD <= TOL && /^(hv|mv|lv)$/.test(best.id) ? best.id : null;
}

/** The bus at the far end of a transformer wire: directly, as a bus's child, or across one switch or line. */
function busVia(edge, cell) {
    const other = (e, from) => (e.source === from ? e.target : e.source);
    const asBus = (v) => (isBus(v) ? v : v && v.parent && isBus(v.parent) ? v.parent : null);
    const n = other(edge, cell);
    if (!n) return null;
    const direct = asBus(n);
    if (direct) return direct;
    if (/^(Switch|switch|Line)$/.test(shapeOf(n) || '')) {
        for (const e of n.edges || []) {
            if (e === edge) continue;
            const b = asBus(other(e, n));
            if (b) return b;
        }
    }
    return null;
}

/**
 * { hv, mv, lv } bus cells of a transformer, from its pinned terminals; null when the terminals do not
 * settle every winding (no named terminals, a wire not on one, two windings on one bus...).
 * windings: 2 or 3.
 */
export function transformerSidesByPorts(cell, windings = 2) {
    if (!cell || !cell.edges || !cell.edges.length) return null;
    const ports = portsFor(shapeOf(cell), symbolHref(cell));
    if (!ports || !ports.some((p) => p.id === 'hv')) return null;
    const want = windings === 3 ? ['hv', 'mv', 'lv'] : ['hv', 'lv'];
    const sides = {};
    const unnamed = [];
    for (const e of cell.edges) {
        const bus = busVia(e, cell);
        if (!bus) continue;
        const t = terminalOf(e, cell, ports);
        if (t && want.includes(t)) {
            if (sides[t] && sides[t] !== bus) return null;   // one terminal, two buses: unclear
            sides[t] = bus;
        } else unnamed.push(bus);
    }
    // a single wire off its terminal: it is the one winding left
    const missing = want.filter((w) => !sides[w]);
    const spare = [...new Set(unnamed)].filter((b) => !Object.values(sides).includes(b));
    if (missing.length === 1 && spare.length === 1) sides[missing[0]] = spare[0];
    if (!want.every((w) => sides[w])) return null;
    if (new Set(want.map((w) => sides[w])).size !== want.length) return null;
    if (windings === 3) {
        // The two lower terminals of the three-winding symbol look alike and carry no label, and drawings
        // wire them either way round (multivoltage template: left one to the 10 kV bus, MV winding 20 kV).
        // Only the HV terminal is trusted; MV and LV go by bus voltage, the drawing deciding only a tie.
        const kv = (b) => parseFloat(b && b.value && b.value.getAttribute ? b.value.getAttribute('vn_kv') : NaN);
        const a = kv(sides.mv), z = kv(sides.lv);
        if (Number.isFinite(a) && Number.isFinite(z) && z > a) [sides.mv, sides.lv] = [sides.lv, sides.mv];
    }
    return sides;
}
