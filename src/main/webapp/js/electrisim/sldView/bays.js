/**
 * Bay templates for the new SLD view (SLD plan §4 "Templates and macros"; user's choice 21 Dec 2026: "Bay templates").
 *
 * A bay is placed as one undo step. Dropped on a bus, it hangs from that bus at the drop point;
 * dropped on empty space, it brings its own bus. Built-in bays are made of fresh palette elements,
 * configured by the old canvas's own code (as a drop there would be), and wired by the view's own
 * connection rules, so they are the same network a hand-drawn bay would be.
 *
 * Your own bays: select elements and their wires, Save selection; they are kept in this browser and
 * placed as a copy with their data, as Copy and Paste would.
 */

import { readCatalog, entryHref } from './palette.js';
import { portsFor, BUS_TYPES } from './ports.js';
import { createElement, connectEnds } from './authoring.js';

const GAP = 26;           // between stacked symbols
const LINE_GAP = 90;      // a line between two switches
const STORE = 'electrisim.sldView.bays';

/**
 * Built-in bays. items stack downward under the host bus in order (rot: degrees; w: bus width;
 * gap: space above it). wires join 'host' (the bus it hangs from) or 'k.port' ends; a bare 'k' is a bus.
 */
export const BAYS = [
    { id: 'load', title: 'Load feeder', tags: 'bay feeder load breaker',
        items: [{ k: 'cb', type: 'Switch', rot: 90 }, { k: 'ld', type: 'Load' }],
        wires: [['host', 'cb.a'], ['cb.b', 'ld.t']] },
    { id: 'gen', title: 'Generator bay', tags: 'bay generator breaker',
        items: [{ k: 'cb', type: 'Switch', rot: 90 }, { k: 'g', type: 'Generator' }],
        wires: [['host', 'cb.a'], ['cb.b', 'g.t']] },
    { id: 'cap', title: 'Capacitor bank bay', tags: 'bay capacitor compensation breaker',
        items: [{ k: 'cb', type: 'Switch', rot: 90 }, { k: 'c', type: 'Capacitor' }],
        wires: [['host', 'cb.a'], ['cb.b', 'c.t']] },
    { id: 'trafo', title: 'Transformer bay', tags: 'bay transformer breaker lv bus',
        items: [{ k: 'cb1', type: 'Switch', rot: 90 }, { k: 'tr', type: 'Transformer' }, { k: 'cb2', type: 'Switch', rot: 90 },
            { k: 'lv', type: 'Bus', w: 160, kvFrom: 'tr.vn_lv_kv' }],
        wires: [['host', 'cb1.a'], ['cb1.b', 'tr.hv'], ['tr.lv', 'cb2.a'], ['cb2.b', 'lv']] },
    { id: 'line', title: 'Line feeder', tags: 'bay line feeder breaker remote bus',
        items: [{ k: 'cb1', type: 'Switch', rot: 90 }, { k: 'cb2', type: 'Switch', rot: 90, gap: LINE_GAP }, { k: 'far', type: 'Bus', w: 160 }],
        wires: [['host', 'cb1.a'], ['cb1.b', 'cb2.a'], ['cb2.b', 'far']] },
    { id: 'bah', title: 'Breaker-and-a-half diameter', tags: 'bay breaker and a half 1.5 diameter substation two buses',
        items: [{ k: 'cb1', type: 'Switch', rot: 90 }, { k: 'n1', type: 'Bus', w: 60 }, { k: 'cb2', type: 'Switch', rot: 90 },
            { k: 'n2', type: 'Bus', w: 60 }, { k: 'cb3', type: 'Switch', rot: 90 }, { k: 'b2', type: 'Bus', w: 200 }],
        wires: [['host', 'cb1.a'], ['cb1.b', 'n1'], ['n1', 'cb2.a'], ['cb2.b', 'n2'], ['n2', 'cb3.a'], ['cb3.b', 'b2']] },
    { id: 'section', title: 'Bus section', tags: 'bay bus section coupler tie breaker', row: true,
        items: [{ k: 'cb', type: 'Switch' }, { k: 'b2', type: 'Bus', w: 160 }],
        wires: [['host', 'cb.a'], ['cb.b', 'b2']] },
];

// ---------- typical data (user's choice 21 Dec 2026: "Typical data") ----------
// A bay runs as soon as it is dropped. Values are pandapower's standard types for the voltage level;
// change them in the element's data window.

/** A transformer for this HV voltage: [LV kV, attributes]. */
function typicalTrafo(hv) {
    if (hv >= 60) return [20, { sn_mva: 25, vn_lv_kv: 20, vk_percent: 12, vkr_percent: 0.41, pfe_kw: 14, i0_percent: 0.07, shift_degree: 150, vector_group: 'YNd5', std_type: '25 MVA 110/20 kV' }];
    if (hv >= 3) return [0.4, { sn_mva: 0.63, vn_lv_kv: 0.4, vk_percent: 6, vkr_percent: 1.206, pfe_kw: 1.65, i0_percent: 0.2619, shift_degree: 150, vector_group: 'Dyn5', std_type: '0.63 MVA 20/0.4 kV' }];
    const lv = Math.round(hv * 1000 / 2) / 1000;
    return [lv, { sn_mva: 0.25, vn_lv_kv: lv, vk_percent: 4, vkr_percent: 1.2, pfe_kw: 0.6, i0_percent: 0.3, shift_degree: 150, vector_group: 'Dyn5', std_type: '' }];
}

/** 1 km of the usual line for this voltage. */
function typicalLine(kv) {
    const t = kv >= 60 ? { std_type: '149-AL1/24-ST1A 110.0', r_ohm_per_km: 0.194, x_ohm_per_km: 0.41, c_nf_per_km: 9.7, max_i_ka: 0.47, type: 'ol' }
        : kv >= 3 ? { std_type: 'NA2XS2Y 1x185 RM/25 12/20 kV', r_ohm_per_km: 0.161, x_ohm_per_km: 0.117, c_nf_per_km: 273, max_i_ka: 0.362, type: 'cs' }
            : { std_type: 'NAYY 4x150 SE', r_ohm_per_km: 0.208, x_ohm_per_km: 0.08, c_nf_per_km: 261, max_i_ka: 0.27, type: 'cs' };
    return { length_km: 1, ...t };
}

/** A load, generator or capacitor sized for this voltage: 10, 1 or 0.1 MW (MVar) at HV, MV, LV. */
function typicalElement(type, kv) {
    const k = kv >= 60 ? 10 : kv >= 3 ? 1 : 0.1;
    if (type === 'Load') return { p_mw: k, q_mvar: Math.round(k * 0.33 * 1000) / 1000, sn_mva: Math.round(k / 0.95 * 1000) / 1000 };
    if (type === 'Generator') return { p_mw: 2 * k, vm_pu: 1, sn_mva: Math.round(2 * k / 0.9 * 1000) / 1000, vn_kv: kv, cos_phi: 0.9, xdss_pu: 0.2 };
    if (type === 'Capacitor') return { q_mvar: k, vn_kv: kv, loss_factor: 0 };
    return null;
}

function setAttrs(model, cell, attrs) {
    if (!cell || !cell.value || !cell.value.cloneNode) return;
    const val = cell.value.cloneNode(true);
    for (const [k, v] of Object.entries(attrs)) if (v !== '' || val.hasAttribute(k)) val.setAttribute(k, String(v));
    model.setValue(cell, val);
}

// ---------- icons ----------

const ICON_PARTS = {
    sw: (y) => `<path d="M12 ${y}v3l4 5M12 ${y + 9}v3" />`,
    bus: (y, w = 16) => `<path d="M${12 - w / 2} ${y}h${w}" stroke-width="2.4"/>`,
};
export function bayIcon(bay) {
    let s = '', y = 4;
    if (bay.row) {
        s = '<path d="M1 12h8" stroke-width="2.4"/><path d="M9 12h3l4-3M16 12h1" /><path d="M17 12h6" stroke-width="2.4"/>';
    } else {
        s += ICON_PARTS.bus(y);
        y += 1;
        for (const it of bay.items) {
            if (it.type === 'Switch') { s += ICON_PARTS.sw(y); y += 12; }
            else if (it.type === 'Bus') { s += ICON_PARTS.bus(y, it.w && it.w < 100 ? 8 : 16); y += 1; }
            else if (it.type === 'Transformer') { s += `<circle cx="12" cy="${y + 3}" r="3"/><circle cx="12" cy="${y + 7}" r="3"/>`; y += 10; }
            else if (it.type === 'Load') { s += `<path d="M12 ${y}v4M9.5 ${y + 4}h5l-2.5 3.5z" />`; y += 8; }
            else if (it.type === 'Generator') { s += `<path d="M12 ${y}v1"/><circle cx="12" cy="${y + 4}" r="3.2"/>`; y += 8; }
            else if (it.type === 'Capacitor') { s += `<path d="M12 ${y}v2M9 ${y + 2}h6M9 ${y + 4}h6M12 ${y + 4}v2" />`; y += 7; }
            if (it.gap) y += 2;
        }
    }
    const h = Math.max(24, y + 2);
    return `<svg viewBox="0 0 24 ${h}" width="${Math.round(26 * 24 / h)}" height="26" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round">${s}</svg>`;
}

// ---------- your own bays ----------

export function userBays() {
    try { return JSON.parse(localStorage.getItem(STORE) || '[]').filter((b) => b && b.name && b.xml); } catch (e) { return []; }
}
function storeUserBays(list) { localStorage.setItem(STORE, JSON.stringify(list)); }
export function removeUserBay(name) { storeUserBays(userBays().filter((b) => b.name !== name)); }

/** The selection as a bay: its elements and the wires among them (result boxes left out). Returns a count or a reason. */
export function saveSelectionAsBay(view, name) {
    const graph = view.graph, model = view.model;
    const picked = new Set(graph.getSelectionCells().map((c) => view.topLevel(c)).filter(Boolean));
    const vertices = [...picked].filter((c) => model.isVertex(c));
    if (!vertices.length) return { ok: false, reason: 'Select the elements of the bay first.' };
    const vs = new Set(vertices);
    const edges = [];
    for (const v of vertices) {
        for (const e of model.getEdges(v) || []) {
            if (vs.has(model.getTerminal(e, true)) && vs.has(model.getTerminal(e, false)) && !edges.includes(e)) edges.push(e);
        }
    }
    const clones = graph.cloneCells([...vertices, ...edges], false);
    const strip = (c) => {
        for (const ch of [...(c.children || [])]) {
            if (/shapeELXXX=Result/.test(String(ch.style || ''))) c.remove(c.getIndex(ch));
            else strip(ch);
        }
    };
    clones.forEach(strip);
    const xml = mxUtils.getXml(graph.encodeCells(clones));
    const list = userBays().filter((b) => b.name !== name);
    list.push({ name, xml, n: vertices.length });
    storeUserBays(list);
    return { ok: true, n: vertices.length, wires: edges.length };
}

function placeUserBay(view, bay, p) {
    const graph = view.graph, model = view.model;
    const cells = view.ui.stringToCells(bay.xml);
    if (!cells || !cells.length) return null;
    const box = graph.getBoundingBoxFromGeometry(cells, true);
    const dx = Math.round((p.x - (box.x + box.width / 2)) / 10) * 10, dy = Math.round((p.y - box.y) / 10) * 10;
    let placed = null;
    model.beginUpdate();
    try {
        placed = graph.importCells(cells, dx, dy, graph.getDefaultParent());
    } finally {
        model.endUpdate();
    }
    if (placed && placed.length) graph.setSelectionCells(placed);
    return placed && placed[0];
}

// ---------- placing a built-in bay ----------

const entryOf = (() => {
    let byType = null;
    return (type) => {
        if (!byType) byType = new Map(readCatalog().flatMap((g) => g.entries).map((e) => [e.type, e]));
        return byType.get(type);
    };
})();

/** The bus under p, if any (diagram coordinates). */
function busAt(view, p) {
    const m = 8 / view.scale;
    let best = null;
    for (const n of view.nodes.values()) {
        const it = n.item;
        if (it.kind !== 'element' || !BUS_TYPES.has(it.type) || (it.rot && it.rot % 180)) continue;
        if (p.x < it.x - m || p.x > it.x + it.w + m || p.y < it.y - m - 6 || p.y > it.y + it.h + m + 6) continue;
        const d = Math.abs(p.y - (it.y + it.h / 2));
        if (!best || d < best.d) best = { it, d };
    }
    return best && view.model.getCell(best.it.id);
}

const attrOf = (cell, k) => (cell && cell.value && cell.value.getAttribute ? cell.value.getAttribute(k) : null);
function setAttr(model, cell, k, v) {
    if (!cell || !cell.value || !cell.value.cloneNode || v == null) return;
    const val = cell.value.cloneNode(true);
    val.setAttribute(k, v);
    model.setValue(cell, val);
}

/** Place entry.bay (built-in) or entry.userBay with its top at p. Returns the first new cell. */
export function placeBay(view, entry, p) {
    if (entry.userBay) return placeUserBay(view, entry.userBay, p);
    const bay = entry.bay;
    const graph = view.graph, model = view.model;
    const snap = (v) => Math.round(v / 10) * 10;
    const made = {};
    const failures = [];
    let host = busAt(view, p);
    model.beginUpdate();
    try {
        if (!host) {
            const be = entryOf('Bus');
            host = createElement(view, { ...be, w: 160 }, { x: p.x, y: p.y });
            made.host = host;
        }
        const hg = host.geometry;
        const hostKv = attrOf(host, 'vn_kv');
        // where the bay leaves the host: the drop point on it, kept inside the bus
        const x0 = bay.row ? hg.x + hg.width : snap(Math.min(hg.x + hg.width - 10, Math.max(hg.x + 10, p.x)));
        let y = hg.y + hg.height / 2;
        let x = x0;
        const cells = {};
        for (const it of bay.items) {
            const e = entryOf(it.type);
            if (!e) { failures.push(`no ${it.type} in the palette`); continue; }
            const style = it.rot ? mxUtils.setStyle(e.style, 'rotation', it.rot) : e.style;
            const w = it.w || e.w, h = e.h;
            const vw = it.rot && it.rot % 180 ? h : w, vh = it.rot && it.rot % 180 ? w : h;
            // Where its terminals sit off its centre, across the bay's line: the switch's stubs are at
            // 0.55 of its height, so turned it stands that much aside. Placed exactly, not grid-snapped,
            // so terminal meets terminal and every wire is straight.
            const ports = portsFor(it.type, entryHref(e));
            const off = ports && ports.length ? (ports[0].fy - 0.5) * h : 0;
            let c, cx, cy;
            if (bay.row) {
                x += GAP;
                cx = x + vw / 2; cy = y - off;
                x += vw;
            } else {
                y += (it.gap || GAP);
                cx = x0 + (it.rot === 90 ? off : 0); cy = y + vh / 2;
                y += vh;
            }
            c = createElement(view, { ...e, style, w, h }, { x: cx, y: cy });
            const geo = c.geometry.clone();
            geo.x = cx - w / 2; geo.y = cy - h / 2;
            model.setGeometry(c, geo);
            cells[it.k] = { cell: c, item: it, entry: e };
            made[it.k] = c;
        }
        // voltages: new buses take the host's, or the transformer's LV side
        for (const it of bay.items) {
            if (it.type !== 'Bus' || !cells[it.k]) continue;
            let kv = hostKv;
            if (it.kvFrom) {
                const [k] = it.kvFrom.split('.');
                const tr = cells[k] && cells[k].cell;
                const [lv, data] = typicalTrafo(parseFloat(hostKv) || 20);
                setAttrs(model, tr, data);
                kv = String(lv);
            }
            setAttr(model, cells[it.k].cell, 'vn_kv', kv);
        }
        if (hostKv) for (const c of Object.values(cells)) if (c.item.type === 'Transformer') setAttr(model, c.cell, 'vn_hv_kv', hostKv);
        for (const c of Object.values(cells)) {
            const data = typicalElement(c.item.type, parseFloat(hostKv) || 20);
            if (data) setAttrs(model, c.cell, data);
        }

        const end = (ref, toward) => {
            const [k, portId] = ref.split('.');
            const cell = k === 'host' ? host : cells[k] && cells[k].cell;
            if (!cell) return null;
            const type = k === 'host' ? 'Bus' : cells[k].item.type;
            if (BUS_TYPES.has(type)) {
                const g = cell.geometry;
                const fx = bay.row ? (k === 'host' ? 1 : 0) : Math.min(1, Math.max(0, (toward - g.x) / Math.max(g.width, 1)));
                return { cell, type, ports: null, port: { id: 'bar', fx: Math.round(fx * 1000) / 1000, fy: 0.5, bus: true } };
            }
            const ports = portsFor(type, entryHref(cells[k].entry));
            return { cell, type, ports, port: ports && ports.find((q) => q.id === portId) };
        };
        for (const [ra, rb] of bay.wires) {
            const a = end(ra, x0), b = end(rb, x0);
            const res = a && b ? connectEnds(view, a, b) : { ok: false, reason: 'missing end' };
            if (!res.ok) failures.push(`${ra} - ${rb}: ${res.reason}`);
            else if (res.kind === 'line' && res.edge) setAttrs(model, res.edge, typicalLine(parseFloat(hostKv) || 20));
        }
    } finally {
        model.endUpdate();
    }
    if (failures.length) console.warn('SLD view: bay', bay.id, 'placed with gaps:', failures);
    const all = Object.values(made);
    graph.setSelectionCells(all);
    return all[0] || null;
}

/** Palette entries: the built-in bays, your own, and the Save selection tile. */
export function bayEntries() {
    return [
        ...BAYS.map((b) => ({ title: b.title, type: '', bayId: b.id, bay: b, tags: b.tags, w: 0, h: 0 })),
        ...userBays().map((u) => ({ title: u.name, type: '', userBay: u, tags: `bay my own saved ${u.name}`, w: 0, h: 0 })),
        { title: 'Save selection as a bay', type: '', action: 'saveBay', tags: 'bay save template selection my own' },
    ];
}
