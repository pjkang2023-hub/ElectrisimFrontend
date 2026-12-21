/**
 * Terminals ("ports") of each element and the rules for connecting them (SLD plan §7, phase 2).
 *
 * A port is a point on the element's box, as fractions of its width and height before rotation:
 * the same exitX/exitY (entryX/entryY) the old canvas stores on a wire, so a wire drawn in the new
 * view sits on the same terminal in both views. Positions come from the IEC symbol files (the end of
 * each symbol's stub). Buses take a wire anywhere along their length.
 *
 * Connection rules (user's choice, 21 Dec 2026: "block and explain"): an invalid connection is
 * refused with a one-line reason. Existing diagrams are never changed by these rules.
 */

export const BUS_TYPES = new Set(['Bus', 'DC Bus']);
export const SWITCH_TYPES = new Set(['Switch', 'DC Breaker']);
export const CONTROLLER_TYPES = new Set(['RegControl', 'CapControl', 'StorageController', 'WindTurbineController',
    'WindTurbineDynamicController', 'ParkController']);
// Elements that work on the DC side only.
const DC_TYPES = new Set(['DC Bus', 'Load DC', 'Source DC', 'DC Capacitor', 'Battery', 'Supercapacitor', 'Flywheel',
    'SOFC', 'PV Array', 'DC Breaker', 'DC Diode', 'DC/DC Converter', 'DC Line']);
// Converters join AC and DC: any bus.
const MIXED_TYPES = new Set(['VSC', 'B2B VSC', 'PCS', 'Solid-State Transformer']);

const TOP = [{ id: 't', fx: 0.5, fy: 0 }];
const BOTTOM = [{ id: 't', fx: 0.5, fy: 1 }];
const LEFT_RIGHT = (fy = 0.5) => [{ id: 'a', fx: 0, fy }, { id: 'b', fx: 1, fy }];

// By symbol file (images/electrical/sym-<name>.svg): where the symbol's stub ends.
const SYMBOL_PORTS = {
    'generator': TOP, 'static-gen': TOP, 'asym-static-gen': TOP, 'wind-turbine': TOP, 'load': TOP, 'asym-load': TOP,
    'capacitor': TOP, 'shunt': TOP, 'ward': TOP, 'ext-ward': TOP, 'svc': TOP, 'ssc': TOP, 'grounding-transformer': TOP,
    'battery': TOP, 'flywheel': TOP, 'supercap': TOP, 'sofc': TOP, 'pv-array': TOP, 'load-dc': TOP, 'dc-capacitor': TOP,
    'storage-v': TOP, 'pv': TOP, 'source-dc': TOP,
    'generator-down': BOTTOM, 'static-gen-down': BOTTOM, 'ext-grid': BOTTOM, 'motor': BOTTOM,
    'storage': [{ id: 't', fx: 0, fy: 0.5 }],
    'transformer-v': [{ id: 'hv', fx: 0.5, fy: 0.044, label: 'HV' }, { id: 'lv', fx: 0.5, fy: 0.956, label: 'LV' }],
    'transformer': [{ id: 'hv', fx: 0.04, fy: 0.52, label: 'HV' }, { id: 'lv', fx: 0.96, fy: 0.52, label: 'LV' }],
    '3w-transformer-v': [{ id: 'hv', fx: 0.5, fy: 0.04, label: 'HV' }, { id: 'mv', fx: 0.375, fy: 0.94, label: 'MV' },
        { id: 'lv', fx: 0.625, fy: 0.94, label: 'LV' }],
    // The horizontal 3-winding symbol does not say which side is which; the studies rank windings by voltage.
    '3w-transformer': [{ id: 'a', fx: 0.033, fy: 0.389 }, { id: 'b', fx: 0.967, fy: 0.389 }, { id: 'c', fx: 0.5, fy: 0.916 }],
    'impedance': LEFT_RIGHT(), 'vsc': LEFT_RIGHT(), 'b2b-vsc': LEFT_RIGHT(), 'dc-dc': LEFT_RIGHT(),
    'dc-diode': LEFT_RIGHT(), 'dc-diode-r': LEFT_RIGHT(),
    'switch': LEFT_RIGHT(0.55), 'switch-closed': LEFT_RIGHT(0.55), 'dc-breaker': LEFT_RIGHT(0.55),
    'dc-breaker-closed': LEFT_RIGHT(0.55), 'tcsc': LEFT_RIGHT(0.58),
    'pcs': [{ id: 'ac', fx: 0.5, fy: 0, label: 'AC' }, { id: 'dc', fx: 0.5, fy: 1, label: 'DC' }],
    'sst': [{ id: 'a', fx: 0, fy: 0.47 }, { id: 'b', fx: 1, fy: 0.47 }, { id: 'c', fx: 0.5, fy: 1 }],
    'dc-line': [{ id: 'a', fx: 0.03, fy: 0.25 }, { id: 'b', fx: 0.97, fy: 0.25 }],
};

const symbolName = (href) => {
    const m = /sym-([\w-]+)\.svg/.exec(href || '');
    return m ? m[1] : null;
};

/** Ports of an element drawn with this symbol file, or null when it takes a wire anywhere (buses, unknown). */
export function portsFor(type, href) {
    if (BUS_TYPES.has(type) || CONTROLLER_TYPES.has(type)) return null;
    const p = SYMBOL_PORTS[symbolName(href)];
    return p || null;
}

/** A port's point in diagram coordinates, after the element's rotation and flips. */
export function portPoint(item, port) {
    const fx = item.flipH ? 1 - port.fx : port.fx;
    const fy = item.flipV ? 1 - port.fy : port.fy;
    const cx = item.x + item.w / 2, cy = item.y + item.h / 2;
    const dx = item.x + item.w * fx - cx, dy = item.y + item.h * fy - cy;
    const r = ((item.rot || 0) * Math.PI) / 180;
    return { x: cx + dx * Math.cos(r) - dy * Math.sin(r), y: cy + dx * Math.sin(r) + dy * Math.cos(r) };
}

/** Where along a bus a wire lands: the fraction (snapped to 1/20, the bus's own connection points) nearest p. */
export function busPort(item, p) {
    const r = ((item.rot || 0) * Math.PI) / 180;
    const cx = item.x + item.w / 2, cy = item.y + item.h / 2;
    // Back into the bus's own frame.
    const lx = (p.x - cx) * Math.cos(-r) - (p.y - cy) * Math.sin(-r) + cx;
    const f = Math.min(1, Math.max(0, Math.round(((lx - item.x) / Math.max(item.w, 1)) * 20) / 20));
    return { id: 'bar', fx: f, fy: 0.5, bus: true };
}

/**
 * The bus port straight in line with a terminal at point q (a horizontal bus: same x), so the wire
 * drops without a jog; null when the bus is turned or q is beyond its ends.
 */
export function busPortInLine(item, q) {
    if (item.rot && item.rot % 180) return null;
    if (q.x < item.x || q.x > item.x + item.w) return null;
    return { id: 'bar', fx: Math.round(((q.x - item.x) / Math.max(item.w, 1)) * 1000) / 1000, fy: 0.5, bus: true };
}

const num = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
};
const attr = (cell, name) => (cell && cell.value && cell.value.getAttribute ? cell.value.getAttribute(name) : null);
const nameOf = (cell, type) => attr(cell, 'name') || type;
const article = (t) => (/^[aeiou]/i.test(t) ? 'An ' : 'A ') + t;

/** The pin an edge uses on a cell, or null when it floats. */
function pinOf(edge, cell) {
    const style = String((edge && edge.style) || '');
    const side = edge.source === cell ? 'exit' : 'entry';
    const x = new RegExp(`(?:^|;)${side}X=([-0-9.]+)`).exec(style);
    const y = new RegExp(`(?:^|;)${side}Y=([-0-9.]+)`).exec(style);
    return x && y ? { fx: parseFloat(x[1]), fy: parseFloat(y[1]) } : null;
}

/** Does a wire already end on this port? (An element with one port: any wire at all.) */
function portTaken(model, cell, port, ports) {
    const edges = (model.getEdges(cell) || []).filter((e) => model.isEdge(e));
    if (!edges.length) return false;
    if (!ports || ports.length === 1) return true;
    for (const e of edges) {
        const pin = pinOf(e, cell);
        if (!pin) continue;
        if (Math.abs(pin.fx - port.fx) < 0.03 && Math.abs(pin.fy - port.fy) < 0.03) return true;
    }
    // Wires without pins (older diagrams): count them against the free terminals.
    const floating = edges.filter((e) => !pinOf(e, cell)).length;
    return floating >= ports.length;
}

/**
 * Can end a (at port pa) connect to end b (at port pb)?
 * Each end: { cell, type, ports, port }. ports is null for a bus.
 * @returns {{ok: true, kind: 'line'|'stub'} | {ok: false, reason: string}}
 */
export function checkConnection(model, a, b) {
    if (!a || !b || !a.cell || !b.cell) return { ok: false, reason: 'Release on a terminal or a bus.' };
    if (a.cell === b.cell) return { ok: false, reason: 'Both ends are on the same element.' };
    for (const e of [a, b]) {
        if (CONTROLLER_TYPES.has(e.type)) {
            return { ok: false, reason: `${article(e.type)} is not wired: choose what it controls in its data window (double-click it).` };
        }
        if (!e.type) return { ok: false, reason: 'That is not a network element.' };
    }
    const aBus = BUS_TYPES.has(a.type), bBus = BUS_TYPES.has(b.type);
    const aSw = SWITCH_TYPES.has(a.type), bSw = SWITCH_TYPES.has(b.type);

    // Already joined at these terminals?
    for (const e of model.getEdges(a.cell) || []) {
        const other = e.source === a.cell ? e.target : e.source;
        if (other !== b.cell) continue;
        if (aBus && bBus) return { ok: false, reason: `${nameOf(a.cell, a.type)} and ${nameOf(b.cell, b.type)} are already joined by a line.` };
        if (!aBus && !bBus) return { ok: false, reason: 'These two are already connected.' };
        const elem = aBus ? b : a;
        const pin = pinOf(e, elem.cell);
        if (!pin || !elem.port || (Math.abs(pin.fx - elem.port.fx) < 0.03 && Math.abs(pin.fy - elem.port.fy) < 0.03)) {
            return { ok: false, reason: 'This terminal is already on that bus.' };
        }
    }

    const verdict = typeRule(a, b, aBus, bBus, aSw, bSw);
    if (!verdict.ok) return verdict;
    for (const e of [a, b]) {
        if (!BUS_TYPES.has(e.type) && e.port && portTaken(model, e.cell, e.port, e.ports)) {
            return { ok: false, reason: `This terminal of ${nameOf(e.cell, e.type)} already has a wire.` };
        }
    }
    return verdict;
}

/** The rules that depend only on what the two ends are. */
function typeRule(a, b, aBus, bBus, aSw, bSw) {
    if (aBus && bBus) {
        if (a.type !== b.type) return { ok: false, reason: 'An AC bus and a DC bus join through a converter (VSC or PCS).' };
        if (a.type === 'DC Bus') return { ok: false, reason: 'Join two DC buses with a DC Line element from the palette.' };
        const va = num(attr(a.cell, 'vn_kv')), vb = num(attr(b.cell, 'vn_kv'));
        if (va && vb && Math.abs(va - vb) > 0.01 * Math.max(va, vb)) {
            return { ok: false, reason: `These buses are at ${va} kV and ${vb} kV: join them through a transformer.` };
        }
        return { ok: true, kind: 'line' };
    }
    if (aSw && bSw) return { ok: true, kind: 'line' };
    if (aBus || bBus) {
        const bus = aBus ? a : b, el = aBus ? b : a;
        if (!MIXED_TYPES.has(el.type)) {
            if (bus.type === 'Bus' && DC_TYPES.has(el.type)) {
                return { ok: false, reason: `${article(el.type)} is a DC element: connect it to a DC bus.` };
            }
            if (bus.type === 'DC Bus' && !DC_TYPES.has(el.type)) {
                return { ok: false, reason: `${article(el.type)} is an AC element: connect it to an AC bus.` };
            }
        }
        return { ok: true, kind: 'stub' };
    }
    if (aSw || bSw) return { ok: true, kind: 'stub' };
    return { ok: false, reason: `${article(a.type)} connects to a bus or a switch, not directly to ${article(b.type).toLowerCase()}.` };
}
