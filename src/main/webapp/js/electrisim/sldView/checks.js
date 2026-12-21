/**
 * Live connectivity checks for the new SLD view (SLD plan §4 "must have": floating elements, a bus
 * without a slack in its island, voltage mismatch on a line between buses of different vn_kv).
 *
 * runChecks(view) reads the shared model and returns the problems; drawCheckMarkers(view, issues)
 * puts a marker on each element concerned. Nothing here edits the model, except an issue's fix(view),
 * run only when the user presses its Fix button (one undo step).
 *
 * Drawing check (user's choice 21 Dec 2026, "Check + one-click fix"): two wires leaving a bus at the same
 * point on the same side lie on top of each other, and a line arriving where a load (or another one-wire
 * element) leaves on the other side looks as if it ran on into it; the fix slides the element's tap to a
 * free spot.
 */

import { BUS_TYPES, SWITCH_TYPES, CONTROLLER_TYPES } from './ports.js';
import { itemBox } from './editTools.js';

const SVG = 'http://www.w3.org/2000/svg';
/** Elements that can hold an island's voltage (a slack): grid, synchronous generator, sources. */
const SOURCE_TYPES = new Set(['External Grid', 'Generator', 'Source 1ph', 'Source DC']);
const LINE_EDGE_TYPES = new Set(['Line', 'DC Line']);
const MAX_MARKERS = 400;
const MAX_NAMES = 4;

const typeOf = (cell) => {
    const m = /(?:^|;)shapeELXXX=([^;]+)/.exec(String((cell && cell.style) || ''));
    return m ? m[1] : null;
};
const attr = (cell, k) => (cell && cell.value && cell.value.getAttribute ? cell.value.getAttribute(k) : null);
/** Drawing aids, not network elements. */
const DECORATION_TYPES = new Set(['FlowArrow']);
const isNetworkType = (t) => !!t && !/^Result/.test(t) && !DECORATION_TYPES.has(t) && !CONTROLLER_TYPES.has(t) && !/Control(ler)?$/.test(t);

function nameOf(cell, type) {
    const n = attr(cell, 'name') || attr(cell, 'label');
    if (n && String(n).trim()) return String(n).trim();
    return type || 'element';
}

/**
 * Why a two-winding transformer's vector group and shift_degree disagree, or null.
 * With a clock number (Dyn5, YNd11) the shift must be clock x 30 degrees; without one, a delta-wye group
 * shifts an odd multiple of 30 degrees and a wye-wye or delta-delta one an even multiple (a phase shifter
 * on YNyn may have any shift).
 */
export function shiftMismatch(group, shift) {
    const m = /^\s*([YDZ])N?([ydz])n?(\d{1,2})?\s*$/i.exec(String(group || ''));
    const s = parseFloat(shift);
    if (!m || !Number.isFinite(s)) return null;
    const off = (a, b) => { const d = Math.abs((((a - b) % 360) + 360) % 360); return Math.min(d, 360 - d); };
    if (m[3] !== undefined) {
        const want = (parseInt(m[3], 10) * 30) % 360;
        return off(s, want) > 0.5 ? `vector group ${group} means ${want} degrees but shift_degree is ${s}` : null;
    }
    const hv = m[1].toUpperCase(), lv = m[2].toUpperCase();
    if (hv === 'Z' || lv === 'Z' || hv === lv) return null;
    const odd = Math.abs(off(s, 30) % 60) <= 0.5 || Math.abs(60 - (off(s, 30) % 60)) <= 0.5;
    return odd ? null : `${group} (delta-wye) shifts an odd multiple of 30 degrees but shift_degree is ${s}; `
        + 'OpenDSS uses 30 and pandapower the shift. Use YNyn if the windings shift nothing, or set the shift';
}

/** The problems in the diagram: [{ level: 'error'|'warn', kind, text, cells: [cell, ...] }]. */
export function runChecks(view) {
    const model = view.model;
    const issues = [];
    const cells = Object.values(model.cells || {});
    const vertices = [], edges = [];
    for (const c of cells) {
        if (!c) continue;
        if (model.isEdge(c)) edges.push(c);
        else if (model.isVertex(c) && isNetworkType(typeOf(c))) vertices.push(c);
    }

    // Wires loose at one end.
    for (const e of edges) {
        if (!isNetworkType(typeOf(e)) && typeOf(e) !== null) continue;
        if (!e.source || !e.target) {
            const end = e.source || e.target;
            const what = LINE_EDGE_TYPES.has(typeOf(e)) ? `${nameOf(e, typeOf(e))}` : 'A wire';
            issues.push({ level: 'error', kind: 'loose', cells: [e],
                text: end ? `${what} from ${nameOf(end, typeOf(end))} is not connected at its other end` : `${what} is not connected at either end` });
        }
    }

    // Elements with a terminal and no wire; buses with no wire at all.
    for (const c of vertices) {
        const t = typeOf(c);
        const wired = (model.getEdges(c) || []).filter((e) => model.isEdge(e)).length;
        if (BUS_TYPES.has(t)) {
            if (!wired) issues.push({ level: 'warn', kind: 'floating', cells: [c], text: `${nameOf(c, t)} has nothing connected` });
            continue;
        }
        const n = view.nodeOf(c.id);
        const e = n && n.item ? view.endOf(n.item) : null;
        const need = e && e.ports ? e.ports.length : 1;
        if (!wired) issues.push({ level: 'warn', kind: 'floating', cells: [c], text: `${nameOf(c, t)} is not connected` });
        else if (wired < need) issues.push({ level: 'warn', kind: 'floating', cells: [c],
            text: `${nameOf(c, t)} has ${need - wired === 1 ? 'a terminal' : (need - wired) + ' terminals'} with no wire` });
    }

    // A line between buses of different voltage.
    for (const e of edges) {
        if (!LINE_EDGE_TYPES.has(typeOf(e)) || !e.source || !e.target) continue;
        const a = e.source, b = e.target;
        if (!BUS_TYPES.has(typeOf(a)) || !BUS_TYPES.has(typeOf(b))) continue;
        const va = parseFloat(attr(a, 'vn_kv')), vb = parseFloat(attr(b, 'vn_kv'));
        if (va > 0 && vb > 0 && Math.abs(va - vb) > 0.01 * Math.max(va, vb)) {
            issues.push({ level: 'error', kind: 'voltage', cells: [e, a, b],
                text: `${nameOf(e, typeOf(e))} joins ${nameOf(a, 'Bus')} (${va} kV) and ${nameOf(b, 'Bus')} (${vb} kV): use a transformer` });
        }
    }

    // A transformer whose vector group and phase shift disagree: pandapower uses shift_degree, OpenDSS the
    // windings (30 degrees per delta-wye), so the two tools solve different networks (case300: 0.18 pu).
    for (const c of vertices) {
        if (typeOf(c) !== 'Transformer') continue;
        const why = shiftMismatch(attr(c, 'vector_group'), attr(c, 'shift_degree'));
        if (why) issues.push({ level: 'warn', kind: 'shift', cells: [c], text: `${nameOf(c, 'Transformer')}: ${why}` });
    }

    // Islands (open switches separate them) with buses and no source.
    const parent = new Map();
    const find = (x) => { let r = x; while (parent.get(r) !== r) r = parent.get(r); while (parent.get(x) !== r) { const n = parent.get(x); parent.set(x, r); x = n; } return r; };
    const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
    const isOpen = (c) => SWITCH_TYPES.has(typeOf(c)) && String(attr(c, 'closed')).toLowerCase() === 'false';
    for (const c of vertices) parent.set(c.id, c.id);
    for (const e of edges) {
        const a = e.source, b = e.target;
        if (!a || !b || !parent.has(a.id) || !parent.has(b.id) || isOpen(a) || isOpen(b)) continue;
        union(a.id, b.id);
    }
    const islands = new Map();
    for (const c of vertices) {
        const r = find(c.id);
        if (!islands.has(r)) islands.set(r, { buses: [], source: false });
        const isl = islands.get(r);
        const t = typeOf(c);
        if (BUS_TYPES.has(t)) isl.buses.push(c);
        if (SOURCE_TYPES.has(t) && attr(c, 'in_service') !== 'false') isl.source = true;
    }
    for (const isl of islands.values()) {
        if (!isl.buses.length || isl.source) continue;
        if (isl.buses.length === 1 && !(model.getEdges(isl.buses[0]) || []).length) continue;   // already reported as unconnected
        const names = isl.buses.slice(0, MAX_NAMES).map((b) => nameOf(b, 'Bus')).join(', ') + (isl.buses.length > MAX_NAMES ? ', …' : '');
        issues.push({ level: 'warn', kind: 'island', cells: isl.buses,
            text: `No source for ${isl.buses.length === 1 ? 'bus' : isl.buses.length + ' buses'} ${names}: add an external grid or generator, or close a switch` });
    }
    issues.push(...sharedTaps(view));

    const rank = { error: 0, warn: 1 };
    issues.sort((p, q) => rank[p.level] - rank[q.level]);
    return issues;
}

const TAP_TOL = 8;      // diagram units: taps nearer than this share a spot
const TAP_GAP = 30;     // how far apart the fix puts them

/** Where each wire meets each bus: [{ bus, busItem, edge, far, x, side, end }] (horizontal buses only). */
function busTaps(view) {
    const model = view.model;
    const taps = [];
    for (const n of view.nodes.values()) {
        const it = n.item;
        if (it.kind !== 'wire' || it.type === 'Result' || !it.points || it.points.length < 2) continue;
        const e = model.getCell(it.id);
        if (!e || !model.isEdge(e)) continue;
        for (const atEnd of [false, true]) {
            const bus = model.getTerminal(e, !atEnd);
            if (!bus || !BUS_TYPES.has(typeOf(bus))) continue;
            const bn = view.nodeOf(bus.id);
            if (!bn || (bn.item.rot && bn.item.rot % 180)) continue;
            const P = it.points, p = atEnd ? P[P.length - 1] : P[0], q = atEnd ? P[P.length - 2] : P[1];
            const side = Math.abs(q.y - p.y) > 0.5 ? Math.sign(q.y - p.y) : 0;
            if (!side) continue;
            taps.push({ bus, busItem: bn.item, edge: e, far: model.getTerminal(e, atEnd), x: p.x, side, end: atEnd ? 'entry' : 'exit' });
        }
    }
    return taps;
}

/** A tap's name: the line it is, else the element at its far end. */
const what = (t) => (LINE_EDGE_TYPES.has(typeOf(t.edge)) ? nameOf(t.edge, typeOf(t.edge)) : nameOf(t.far, typeOf(t.far)));

/** Two wires leaving a bus at the same point on the same side, drawn over each other. */
function sharedTaps(view) {
    const issues = [];
    const taps = busTaps(view);
    const byBus = new Map();
    for (const t of taps) { if (!byBus.has(t.bus.id)) byBus.set(t.bus.id, []); byBus.get(t.bus.id).push(t); }
    for (const list of byBus.values()) {
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
            const a = list[i], b = list[j];
            if (Math.abs(a.x - b.x) >= TAP_GAP / 3 || a.edge === b.edge) continue;
            // move the tap of the element hanging off the bus, not a line to another bus
            const movable = (t) => t.far && !BUS_TYPES.has(typeOf(t.far)) && (view.model.getEdges(t.far) || []).length === 1;
            const mv = movable(b) ? b : movable(a) ? a : null;
            // Opposite sides: a line arriving where an element leaves looks as if it ran on into the element.
            if (a.side !== b.side && !mv) continue;
            const stay = mv === a ? b : a;
            const bus = a.bus;
            const across = a.side !== b.side;
            issues.push({ level: 'warn', kind: 'tap', cells: [mv ? mv.far : a.edge, stay.far || stay.edge, bus],
                text: across
                    ? `${what(stay)} and ${what(mv)} meet ${nameOf(bus, 'Bus')} at the same point from opposite sides, so the line seems to run on into ${what(mv)}`
                    : `${what(a)} and ${what(b)} leave ${nameOf(bus, 'Bus')} at the same point and are drawn over each other`,
                fix: mv ? { label: 'Spread', run: (v) => {
                    // look again: the list may be older than the diagram
                    const fresh = busTaps(v).filter((t) => t.bus === bus);
                    const me = fresh.find((t) => t.edge === mv.edge);
                    if (!me) return false;
                    if (!fresh.some((t) => t !== me && (across || t.side === me.side) && Math.abs(t.x - me.x) < TAP_GAP / 3)) return true;
                    return spreadTap(v, me, fresh);
                } } : null });
        }
    }
    return issues;
}

/** Slide an element (and its wire's tap) along its bus to the nearest spot clear of the other taps. */
export function spreadTap(view, tap, busTapsList) {
    const m = view.model;
    const it = tap.busItem;
    const rest = (busTapsList || busTaps(view).filter((t) => t.bus === tap.bus)).filter((t) => t.edge !== tap.edge);
    // clear of every tap if the bus has room, else of the taps on the same side; a half step if that is all there is
    const tries = [[rest, TAP_GAP], [rest.filter((t) => t.side === tap.side), TAP_GAP], [rest.filter((t) => t.side === tap.side), TAP_GAP / 2]];
    let dx = null;
    for (const [others, gap] of tries) {
        for (let k = 1; k <= 24 && dx === null; k++) {
            for (const sgn of [1, -1]) {
                const x = tap.x + sgn * k * gap;
                if (x < it.x + 4 || x > it.x + it.w - 4) continue;
                if (others.every((o) => Math.abs(o.x - x) >= gap * 0.8)) { dx = sgn * k * gap; break; }
            }
        }
        if (dx !== null) break;
    }
    if (dx === null) return false;
    m.beginUpdate();
    try {
        const g = m.getGeometry(tap.far);
        if (g) { const ng = g.clone(); ng.translate(dx, 0); m.setGeometry(tap.far, ng); }
        const eg = m.getGeometry(tap.edge);
        if (eg && eg.points && eg.points.length) {
            const ng = eg.clone();
            ng.points = eg.points.map((p) => new mxPoint(p.x + dx, p.y));
            m.setGeometry(tap.edge, ng);
        }
        const fx = Math.round(((tap.x + dx - it.x) / Math.max(it.w, 1)) * 1000) / 1000;
        let st = String(tap.edge.style || '');
        st = mxUtils.setStyle(st, tap.end + 'X', fx);
        st = mxUtils.setStyle(st, tap.end + 'Y', 0.5);
        if (st !== tap.edge.style) m.setStyle(tap.edge, st);
        view.source.invalidate && view.source.invalidate();
    } finally {
        m.endUpdate();
    }
    return true;
}

/** One marker per element concerned, sized for the screen at the view's zoom. */
export function drawCheckMarkers(view, issues, layer) {
    layer.textContent = '';
    if (!issues || !issues.length) return;
    const r = 7 / view.scale, sw = 1.5 / view.scale, fs = 10 / view.scale;
    const done = new Set();
    let n = 0;
    const frag = document.createDocumentFragment();
    for (const is of issues) {
        for (const c of is.cells) {
            if (n >= MAX_MARKERS) break;
            if (done.has(c.id)) continue;
            const p = markerPoint(view, c);
            if (!p) continue;
            done.add(c.id);
            n++;
            const g = document.createElementNS(SVG, 'g');
            g.setAttribute('class', 'sldv-check ' + is.level);
            g.setAttribute('data-id', c.id);
            g.innerHTML = `<title>${esc(is.text)}</title><circle cx="${p.x}" cy="${p.y}" r="${r}" stroke-width="${sw}"/>`
                + `<text x="${p.x}" y="${p.y + fs * 0.36}" font-size="${fs}">!</text>`;
            frag.appendChild(g);
        }
    }
    layer.appendChild(frag);
}

/** Top-right corner of an element's symbol; the middle of a wire. */
function markerPoint(view, cell) {
    const n = view.nodeOf(cell.id);
    if (!n || !n.item) return null;
    const it = n.item;
    if (it.kind === 'wire') {
        const pts = it.points || [];
        if (!pts.length) return null;
        let len = 0;
        for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        let half = len / 2;
        for (let i = 1; i < pts.length; i++) {
            const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
            if (d >= half && d > 0) return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * half / d, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * half / d };
            half -= d;
        }
        return pts[0];
    }
    const b = itemBox(it);
    return { x: b.x + b.w, y: b.y };
}

function esc(s) {
    return String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}
