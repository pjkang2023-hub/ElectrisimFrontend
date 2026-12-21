/**
 * Macros for the new SLD view (SLD plan §4 "Templates and macros"; phase 4, user's choice 21 Dec 2026: "Macros").
 *
 * Record around an anchor: select one element (a bus, a transformer ...) and start recording, then edit as
 * usual. Stop compares the network with how it was at the start and keeps:
 *   - the elements added, with the wires among them and the wires that join them to the anchor, placed
 *     relative to the anchor;
 *   - the data changed on the anchor, and on elements of its bay (reached from it through wires without
 *     crossing another bus), by element type.
 * Changes elsewhere are left out (the stop message says how many). Run a macro with one or more elements of
 * the anchor's type selected: each gets the same additions and data changes, all as one undo step.
 * Macros are kept in this browser, as your bays are.
 */

import { shapeOf } from './diagramSource.js';
import { BUS_TYPES } from './ports.js';
import { styleResultsNow } from '../sldStyle.js';

const STORE = 'electrisim.sldView.macros';
const SKIP = new Set(['Result', 'FlowArrow', 'FaultMarker']);
const attrsOf = (cell) => {
    const v = cell && cell.value;
    const out = {};
    if (v && v.attributes) for (const a of v.attributes) out[a.name] = a.value;
    return out;
};
/** Network cells: typed elements, and every wire (plain wires carry no type). */
const isNet = (model, c) => !!c && !SKIP.has(shapeOf(c)) && (model.isEdge(c) || (model.isVertex(c) && !!shapeOf(c)));

export function listMacros() {
    try { return JSON.parse(localStorage.getItem(STORE) || '[]'); } catch (e) { return []; }
}
function storeMacros(list) { localStorage.setItem(STORE, JSON.stringify(list)); }
export function removeMacro(name) { storeMacros(listMacros().filter((m) => m.name !== name)); }

/** Elements of an element's bay: reached through wires without passing through another bus (the start excluded). */
function bayOf(model, start, limit = 60) {
    const seen = new Set([start]), out = [];
    const queue = [start];
    while (queue.length && out.length < limit) {
        const c = queue.shift();
        for (const e of model.getEdges(c) || []) {
            if (!seen.has(e)) { seen.add(e); if (isNet(model, e)) out.push(e); }
            for (const t of [model.getTerminal(e, true), model.getTerminal(e, false)]) {
                if (!t || seen.has(t)) continue;
                seen.add(t);
                if (!isNet(model, t)) continue;
                out.push(t);
                if (!BUS_TYPES.has(shapeOf(t))) queue.push(t);   // stop at the next bus
            }
        }
    }
    return out;
}

/** Start recording around the anchor: what the network is now. */
export function startRecording(view, anchor) {
    const model = view.model;
    const before = new Map();
    for (const c of Object.values(model.cells || {})) if (isNet(model, c)) before.set(c.id, attrsOf(c));
    const g = anchor.geometry;
    return { anchor, type: shapeOf(anchor), before, at: { x: g.x, y: g.y, w: g.width, h: g.height } };
}

/**
 * Stop: what changed, as a macro { name, type, at, xml, links, sets }, plus counts for the message.
 * xml holds the added elements and their own wires; links the wires from them to the anchor; sets the data
 * changes ({ rel: 'anchor' | 'bay', type, attrs }).
 */
export function stopRecording(view, rec, name) {
    const model = view.model, graph = view.graph;
    if (!model.contains(rec.anchor)) return { ok: false, reason: 'The anchor element was deleted while recording.' };
    const added = [], addedEdges = [];
    for (const c of Object.values(model.cells || {})) {
        if (!isNet(model, c) || rec.before.has(c.id)) continue;
        if (model.isVertex(c) && model.isVertex(model.getParent(c))) continue;   // children come with their element
        (model.isEdge(c) ? addedEdges : added).push(c);
    }
    const addedSet = new Set(added);
    const inner = [], links = [];
    for (const e of addedEdges) {
        const s = model.getTerminal(e, true), t = model.getTerminal(e, false);
        const sNew = addedSet.has(s), tNew = addedSet.has(t);
        if (sNew && tNew) inner.push(e);
        else if ((sNew && t === rec.anchor) || (tNew && s === rec.anchor)) {
            const g = e.geometry;
            links.push({
                newIndex: added.indexOf(sNew ? s : t), anchorIsSource: !sNew,
                style: e.style, value: e.value && e.value.cloneNode ? mxUtils.getXml(e.value) : (e.value || ''),
                points: (g && g.points ? g.points : []).map((p) => ({ x: p.x - rec.at.x, y: p.y - rec.at.y })),
            });
        }
    }
    let xml = '';
    if (added.length) {
        const clones = graph.cloneCells([...added, ...inner], false);
        const strip = (c) => { for (const ch of [...(c.children || [])]) { if (/shapeELXXX=Result/.test(String(ch.style || ''))) c.remove(c.getIndex(ch)); else strip(ch); } };
        clones.forEach(strip);
        // positions relative to the anchor's top-left corner
        for (const c of clones) {
            const g = c.geometry;
            if (!g) continue;
            if (c.vertex) { g.x -= rec.at.x; g.y -= rec.at.y; }
            else if (g.points) g.points = g.points.map((p) => new mxPoint(p.x - rec.at.x, p.y - rec.at.y));
        }
        xml = mxUtils.getXml(graph.encodeCells(clones));
    }
    // data changed on cells that were there before
    const bay = new Set(bayOf(model, rec.anchor));
    const sets = [];
    let outside = 0;
    for (const [id, was] of rec.before) {
        const c = model.getCell(id);
        if (!c) continue;
        const now = attrsOf(c);
        const diff = {};
        for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
            if (k === 'label' || k === 'name' || k === 'placeholders') continue;   // names stay each element's own
            if (was[k] !== now[k] && now[k] != null) diff[k] = now[k];
        }
        if (!Object.keys(diff).length) continue;
        const rel = c === rec.anchor ? 'anchor' : bay.has(c) ? 'bay' : null;
        if (!rel) { outside++; continue; }
        const same = sets.find((s) => s.rel === rel && s.type === shapeOf(c));
        if (same) Object.assign(same.attrs, diff);
        else sets.push({ rel, type: shapeOf(c), attrs: diff });
    }
    if (!added.length && !sets.length) return { ok: false, reason: 'Nothing to keep: no elements were added and no data changed on the anchor or its bay.' + (outside ? ` (${outside} change${outside === 1 ? '' : 's'} elsewhere left out.)` : '') };
    const macro = { name, type: rec.type, at: rec.at, xml, links, sets, n: added.length, wires: inner.length + links.length };
    storeMacros([...listMacros().filter((m) => m.name !== name), macro]);
    return { ok: true, macro, outside };
}

/** Run a macro on every selected element of its anchor type (one undo step). */
export function runMacro(view, macro) {
    const graph = view.graph, model = view.model;
    const targets = graph.getSelectionCells().map((c) => view.topLevel(c)).filter((c) => c && model.isVertex(c) && shapeOf(c) === macro.type);
    if (!targets.length) return { ok: false, reason: `Select one or more ${macro.type} elements to run "${macro.name}" on.` };
    const placedAll = [];
    let changed = 0;
    model.beginUpdate();
    try {
        for (const target of targets) {
            const tg = target.geometry;
            // data first, on the target and its bay as it is now
            const bay = bayOf(model, target);
            for (const s of macro.sets) {
                const cells = s.rel === 'anchor' ? [target] : bay.filter((c) => shapeOf(c) === s.type);
                for (const c of cells) changed += setAttrs(model, c, s.attrs);
            }
            // then the added elements, placed as they were around the anchor
            if (macro.xml) {
                const cells = view.ui.stringToCells(macro.xml);
                if (cells && cells.length) {
                    const isBus = BUS_TYPES.has(macro.type);
                    const shift = isBus ? freeShift(model, target, macro) : 0;
                    const placed = graph.importCells(cells, tg.x + shift, tg.y, graph.getDefaultParent());
                    placedAll.push(...placed);
                    const verts = placed.filter((c) => model.isVertex(c));
                    for (const l of macro.links) {
                        const other = verts[l.newIndex];
                        if (!other) continue;
                        const style = isBus ? busPin(l.style, l.anchorIsSource, macro.at.w, tg.width, shift) : l.style;
                        let value = l.value;
                        if (value && /^</.test(value)) value = mxUtils.parseXml(value).documentElement;
                        const src = l.anchorIsSource ? target : other, trg = l.anchorIsSource ? other : target;
                        const e = graph.insertEdge(graph.getDefaultParent(), null, value || '', src, trg, style);
                        if (l.points.length) {
                            const g = e.geometry.clone();
                            g.points = l.points.map((p) => new mxPoint(p.x + tg.x + shift, p.y + tg.y));
                            model.setGeometry(e, g);
                        }
                        placedAll.push(e);
                    }
                }
            }
        }
        styleResultsNow(model, placedAll);   // the result boxes the new wires bring, styled in this same undo step
    } finally {
        model.endUpdate();
    }
    if (placedAll.length) graph.setSelectionCells(placedAll);
    return { ok: true, targets: targets.length, placed: placedAll.filter((c) => model.isVertex(c)).length, changed };
}

function setAttrs(model, cell, attrs) {
    const v = cell.value;
    if (!v || !v.cloneNode) return 0;
    const obj = v.cloneNode(true);
    let n = 0;
    for (const [k, val] of Object.entries(attrs)) {
        if (obj.getAttribute(k) !== val) { obj.setAttribute(k, val); n++; }
    }
    if (n) model.setValue(cell, obj);
    return n;
}

const pinKey = (anchorIsSource) => (anchorIsSource ? 'exitX' : 'entryX');
function pinFrac(style, key) {
    const m = new RegExp(`(?:^|;)${key}=([^;]*)`).exec(String(style || ''));
    return m ? parseFloat(m[1]) : NaN;
}

/** A wire's pin on a bus is a fraction of its width: keep the recorded distance from the bus's left end, plus shift. */
function busPin(style, anchorIsSource, wasW, nowW, shift) {
    const key = pinKey(anchorIsSource), f0 = pinFrac(style, key);
    if (!(f0 >= 0) || !wasW || !nowW) return style;
    const f = Math.min(0.98, Math.max(0.02, (f0 * wasW + shift) / nowW));
    return String(style).replace(new RegExp(`(^|;)${key}=[^;]*`), `$1${key}=${Math.round(f * 1000) / 1000}`);
}

/**
 * How far to slide the added elements along the bus so that none of their wires meets the bus where a wire
 * already does (the "drawn over each other" check): the nearest free offset, in 10-unit steps either way.
 */
function freeShift(model, bus, macro) {
    const W = bus.geometry.width, clear = 24;
    const taps = [];
    for (const e of model.getEdges(bus) || []) {
        const asSource = model.getTerminal(e, true) === bus;
        const f = pinFrac(e.style, pinKey(asSource));
        if (f >= 0) taps.push(f * W);
    }
    const pins = macro.links.map((l) => pinFrac(l.style, pinKey(l.anchorIsSource)) * macro.at.w).filter((x) => x >= 0);
    if (!taps.length || !pins.length) return 0;
    const ok = (d) => pins.every((x) => x + d > 6 && x + d < W - 6 && taps.every((t) => Math.abs(x + d - t) >= clear));
    for (let k = 0; k <= Math.ceil(W / 10); k++) {
        for (const d of k ? [k * 10, -k * 10] : [0]) if (ok(d)) return d;
    }
    return 0;   // the bus is full: leave it where it was recorded; the drawing check will point it out
}
