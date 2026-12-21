/**
 * Reading and changing the open diagram by element id, for the Electrisim MCP's read_diagram and
 * edit_diagram tools (SLD plan phase 3, MCP slice). The bridge script (utils/mcpBridge.js) hands
 * each job here; nothing in this module talks to the bridge.
 *
 * Edits go through the new SLD view's own code (createElement, connectEnds, moveCells), so they are
 * the same elements and wires the view makes by hand. One edit_diagram call is one undo step; if any
 * operation in it fails, the step is undone and nothing is left changed.
 *
 * Diagram names (21 Dec 2026): both tools take an optional `diagram`, the name of a sub-diagram (see
 * subDiagrams.js; "Diagram 1" is the network as drawn). read_diagram then lists only the elements shown
 * there, at their places in it. edit_diagram then moves elements within that diagram only, and adds
 * new elements to it as well as to the network. Its ops show / hide put elements on or off a diagram,
 * and new_diagram makes one. Parameters, wires and deletions always act on the one network.
 */

import { BUS_TYPES, busPort, busPortInLine, portPoint, checkConnection } from './ports.js';
import { createElement, connectEnds } from './authoring.js';
import { readCatalog } from './palette.js';
import { listDiagrams, diagramName, refId, netCellOf, createDiagram, addToDiagram, refsTo, SubDiagramSource } from './subDiagrams.js';

const MAIN = 'diagram 1';

/** The sub-diagram layer a name gives (null for Diagram 1 or no name); throws with the names when unknown. */
function diagramLayer(model, name) {
    const want = String(name ?? '').trim().toLowerCase();
    if (!want || want === MAIN) return null;
    const layer = listDiagrams(model).find((l) => diagramName(l).trim().toLowerCase() === want);
    if (!layer) {
        const names = ['Diagram 1', ...listDiagrams(model).map(diagramName)];
        throw new Error(`No diagram named ${JSON.stringify(String(name))}; the diagrams are: ${names.join(', ')}`);
    }
    return layer;
}

/** A network element's reference in a diagram layer, or null. */
function refIn(model, layer, cell) {
    return (model.getChildren(layer) || []).find((r) => refId(r) === cell.id) || null;
}

const MAX_ELEMENTS = 400;
const typeOf = (c) => (c && c.style && (/(?:^|;)shapeELXXX=([^;]+)/.exec(c.style) || [])[1]) || null;
const NOT_ELEMENTS = new Set(['Result', 'NotEditableLine', 'FaultMarker', 'FlowArrow']);
const isElement = (c) => { const t = typeOf(c); return !!t && !NOT_ELEMENTS.has(t) && !/^Result/.test(t); };
const SKIP_ATTR = /^(label|placeholders|parameters|rowDefs.*|.*_parameters)$/i;
const round = (v) => Math.round(v * 10) / 10;

const editorUi = () => (window.App && window.App._editorUi) || window.editorUi || null;

function textOf(html) {
    const d = document.createElement('div');
    d.innerHTML = String(html ?? '');
    return (d.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

function nameOf(c) {
    const v = c && c.value;
    const n = v && typeof v === 'object' && v.getAttribute ? v.getAttribute('name') : null;
    if (n) return n;
    const shown = (c && c.children || []).find((k) => !typeOf(k) && typeof k.value === 'string' && k.value.trim());
    if (shown) return textOf(shown.value);
    return typeof v === 'string' ? textOf(v) : '';
}

function paramsOf(c, all) {
    const out = {};
    const v = c && c.value;
    if (!v || typeof v !== 'object' || !v.attributes) return out;
    for (const a of Array.from(v.attributes)) {
        if (SKIP_ATTR.test(a.name)) continue;
        const val = String(a.value);
        if (val === '' || /^mxCell#/.test(val) || (!all && val.length > 60)) continue;
        out[a.name] = val;
    }
    if (all) return out;
    const keep = {};
    Object.keys(out).filter((k) => k !== 'name').slice(0, 14).forEach((k) => { keep[k] = out[k]; });
    return keep;
}

/** Top-level absolute box of a vertex (its parents are other vertices only for nested cells). */
function boxOf(model, c) {
    const g = model.getGeometry(c);
    if (!g) return null;
    let x = g.x, y = g.y;
    let p = model.getParent(c);
    while (p && model.isVertex(p)) {
        const pg = model.getGeometry(p);
        if (pg) { x += pg.x; y += pg.y; }
        p = model.getParent(p);
    }
    return { x, y, w: g.width, h: g.height };
}

function connectionsOf(model, c) {
    const out = [];
    const add = (o, via) => {
        if (!o || o === c) return;
        if (!isElement(o)) return;
        if (out.some((x) => x.id === o.id)) return;
        out.push({ id: o.id, type: typeOf(o), name: nameOf(o), ...(via ? { wire: via } : {}) });
    };
    if (model.isEdge(c)) { add(c.source); add(c.target); return out; }
    for (const e of model.getEdges(c) || []) {
        const t = typeOf(e);
        if (t === 'Result') continue;
        if (isElement(e)) { add(e); continue; }          // a Line edge is itself the element
        add(e.source === c ? e.target : e.source, e.id);
    }
    return out;
}

function resultsOf(graph) {
    const out = {};
    for (const r of Object.values(graph.getModel().cells || {})) {
        if (typeOf(r) !== 'Result') continue;
        const text = textOf(graph.getLabel(r));
        if (!text || /^click simulate to generate results/i.test(text)) continue;
        const owner = r.parent && isElement(r.parent) ? r.parent : null;
        if (owner) out[owner.id] = (out[owner.id] ? out[owner.id] + '\n' : '') + text;
    }
    return out;
}

function describe(graph, c, opts) {
    const model = graph.getModel();
    const d = { id: c.id, type: typeOf(c), name: nameOf(c) };
    if (model.isEdge(c)) {
        d.from = c.source ? c.source.id : null;
        d.to = c.target ? c.target.id : null;
    } else {
        const b = boxOf(model, c);
        if (b) { d.x = round(b.x + b.w / 2); d.y = round(b.y + b.h / 2); d.w = b.w; d.h = b.h; }
        const rot = /(?:^|;)rotation=([-0-9.]+)/.exec(c.style || '');
        if (rot && parseFloat(rot[1])) d.rotation = parseFloat(rot[1]);
    }
    d.params = paramsOf(c, opts.all);
    d.connects = connectionsOf(model, c);
    if (opts.results && opts.results[c.id]) d.result = opts.results[c.id];
    return d;
}

/** Element types edit_diagram can add, from the palette. */
function catalogTypes() {
    const seen = new Map();
    try {
        for (const g of readCatalog()) for (const e of g.entries) if (e.type && !seen.has(e.type)) seen.set(e.type, e);
    } catch (e) { /* palette not loaded */ }
    return seen;
}

/**
 * The open diagram: elements with ids, types, names, centre positions, main parameters and what each
 * connects to. args: { element_type?, ids?, all_params?, include_results?, include_types? }
 */
export function readDiagram(args = {}) {
    const ui = editorUi();
    const graph = ui && ui.editor && ui.editor.graph;
    if (!graph) return { ok: false, error: 'No diagram is open in Electrisim.' };
    const model = graph.getModel();
    let layer = null;
    try { layer = diagramLayer(model, args.diagram); } catch (e) { return { ok: false, error: e.message }; }
    let all = Object.values(model.cells || {}).filter(isElement);
    const shownAt = new Map();   // network id -> its reference in the asked-for diagram
    if (layer) {
        for (const r of model.getChildren(layer) || []) {
            const net = refId(r) && model.getCell(refId(r));
            if (net && isElement(net)) shownAt.set(net.id, r);
        }
        // a wire element (a Line edge) is shown when both its ends are
        const top = (c) => { while (c && model.isVertex(model.getParent(c))) c = model.getParent(c); return c; };
        all = all.filter((c) => shownAt.has(c.id) || (model.isEdge(c) && shownAt.has((top(c.source) || {}).id) && shownAt.has((top(c.target) || {}).id)));
    }
    const counts = {};
    all.forEach((c) => { const t = typeOf(c); counts[t] = (counts[t] || 0) + 1; });
    let els = all;
    const want = String(args.element_type || '').toLowerCase();
    if (want) els = els.filter((c) => typeOf(c).toLowerCase().includes(want));
    if (Array.isArray(args.ids) && args.ids.length) {
        els = args.ids.map((id) => model.getCell(String(id))).filter(isElement);
    }
    const results = args.include_results ? resultsOf(graph) : null;
    const opts = { all: !!args.all_params || (Array.isArray(args.ids) && args.ids.length > 0), results };
    const listed = els.slice(0, MAX_ELEMENTS).map((c) => {
        const d = describe(graph, c, opts);
        const r = shownAt.get(c.id);
        if (r && r.geometry) {
            const g = r.geometry;
            d.x = round(g.x + g.width / 2); d.y = round(g.y + g.height / 2);
            const rot = /(?:^|;)rotation=([-0-9.]+)/.exec(r.style || '');
            if (rot && parseFloat(rot[1])) d.rotation = parseFloat(rot[1]); else delete d.rotation;
        }
        return d;
    });
    let file = null;
    try { const f = ui.getCurrentFile && ui.getCurrentFile(); file = f ? f.getTitle() : null; } catch (e) { /* ignore */ }
    const content = {
        file,
        diagram: layer ? diagramName(layer) : 'Diagram 1',
        diagrams: ['Diagram 1', ...listDiagrams(model).map(diagramName)],
        counts,
        elements: listed,
        selection: graph.getSelectionCells().map((c) => netCellOf(model, c)).filter(isElement).map((c) => c.id),
    };
    if (els.length > MAX_ELEMENTS) content.note = `${els.length - MAX_ELEMENTS} more elements not listed: filter by element_type or ids.`;
    if (args.include_types) content.addable_types = [...catalogTypes().keys()].sort();
    return { ok: true, content };
}

// ------------------------------------------------------------------------------------------- editing

class OpError extends Error {}

function endFor(view, cell) {
    view.source.invalidate();
    const item = view.source.item(cell);
    if (!item) throw new OpError(`element ${cell.id} is not drawn in the view`);
    const end = view.endOf(item);
    if (!end) throw new OpError(`${typeOf(cell)} ${cell.id} cannot take a wire`);
    return end;
}

const centreOf = (it) => ({ x: it.x + it.w / 2, y: it.y + it.h / 2 });

/** Pick terminals for a wire from end a to end b: a bus lands in line with the other end's terminal. */
function chooseEnds(view, a, b) {
    const pickFree = (e, toward) => {
        if (BUS_TYPES.has(e.type)) return null;
        if (!e.ports || !e.ports.length) return [{ ...e, port: null }];
        return e.ports
            .map((port) => ({ port, d: Math.hypot(portPoint(e.item, port).x - toward.x, portPoint(e.item, port).y - toward.y) }))
            .sort((p, q) => p.d - q.d)
            .map((p) => ({ ...e, port: p.port }));
    };
    const busEnd = (bus, toward) => ({ ...bus, port: busPortInLine(bus.item, toward) || busPort(bus.item, toward) });
    const aBus = BUS_TYPES.has(a.type), bBus = BUS_TYPES.has(b.type);
    if (aBus && bBus) return [[busEnd(a, centreOf(b.item)), busEnd(b, centreOf(a.item))]];
    const pairs = [];
    if (aBus) for (const eb of pickFree(b, centreOf(a.item))) pairs.push([busEnd(a, portPoint(b.item, eb.port || { fx: 0.5, fy: 0.5 })), eb]);
    else if (bBus) for (const ea of pickFree(a, centreOf(b.item))) pairs.push([ea, busEnd(b, portPoint(a.item, ea.port || { fx: 0.5, fy: 0.5 }))]);
    else for (const ea of pickFree(a, centreOf(b.item))) for (const eb of pickFree(b, centreOf(a.item))) pairs.push([ea, eb]);
    return pairs;
}

function connect(view, cellA, cellB) {
    if (cellA === cellB) throw new OpError('cannot connect an element to itself');
    const a = endFor(view, cellA), b = endFor(view, cellB);
    let why = null;
    for (const [ea, eb] of chooseEnds(view, a, b)) {
        const check = checkConnection(view.model, ea, eb);
        if (!check.ok) { why = why || check.reason; continue; }
        const r = connectEnds(view, ea, eb);
        if (r.ok) return r.edge;
        why = why || r.reason;
    }
    throw new OpError(why || `cannot connect ${cellA.id} to ${cellB.id}`);
}

function setParams(model, cell, params) {
    let v = cell.value;
    if (!v || typeof v !== 'object') {
        const obj = mxUtils.createXmlDocument().createElement('object');
        obj.setAttribute('label', v || '');
        v = obj;
    } else v = v.cloneNode(true);
    for (const [k, val] of Object.entries(params || {})) {
        if (!/^[A-Za-z_][\w.-]*$/.test(k)) throw new OpError(`bad parameter name ${JSON.stringify(k)}`);
        v.setAttribute(k, val == null ? '' : String(val));
    }
    model.setValue(cell, v);
}

/**
 * New elements get their result boxes restyled a moment after they are made, which lands as a
 * separate undo step: Ctrl+Z would then undo only that. Wait for it, and fold any step that touches
 * nothing but cells this edit created into the edit's own step (at = where that step sits), or,
 * after a rollback (at = null), drop it: it restyled cells that are gone.
 */
async function absorbFollowUps(model, um, step, at) {
    const mine = new Set();
    for (const ch of step.changes || []) {
        if (ch.constructor === mxChildChange && ch.child) {
            mine.add(ch.child);
            for (const d of model.getDescendants(ch.child)) mine.add(d);
        }
    }
    if (!mine.size) return;
    await new Promise((r) => setTimeout(r, 400));
    if (um.indexOfNextAdd !== um.history.length) return;      // someone undid meanwhile: leave it
    const start = at == null ? um.indexOfNextAdd : at;
    for (let i = um.history.length - 1; i >= start; i--) {
        const e = um.history[i];
        const only = (e.changes || []).length && e.changes.every((c) => mine.has(c.cell || c.child));
        if (!only) continue;
        if (at != null) step.changes.push(...e.changes);
        um.history.splice(i, 1);
        um.indexOfNextAdd--;
    }
}

function findEntry(types, type) {
    const t = String(type || '').trim().toLowerCase();
    for (const [k, e] of types) if (k.toLowerCase() === t) return e;
    for (const [k, e] of types) if ((e.title || '').toLowerCase() === t) return e;
    return null;
}

/**
 * Apply ops in order, as one undo step. Each op:
 *   { op: 'set', id, params }                         change parameters
 *   { op: 'move', id, x, y } | { op: 'move', id, dx, dy }   x, y: the new centre
 *   { op: 'connect', a, b }                           wire two elements (bus-bus makes a Line)
 *   { op: 'delete', id }                              with its wires
 *   { op: 'add', type, x?, y?, ref?, params?, connect_to? }
 * An id may name a cell, or the ref of an element added earlier in the same call.
 */
export async function editDiagram(args = {}) {
    const ui = editorUi();
    const graph = ui && ui.editor && ui.editor.graph;
    if (!graph) return { ok: false, error: 'No diagram is open in Electrisim.' };
    const ops = Array.isArray(args.ops) ? args.ops : [];
    if (!ops.length) return { ok: false, error: 'No operations given.' };
    const model = graph.getModel();
    let layer = null;
    try { layer = diagramLayer(model, args.diagram); } catch (e) { return { ok: false, error: e.message }; }
    if (typeof window.openSldView !== 'function') await import('./sldViewPane.js');
    const view = await window.openSldView();
    if (!view) return { ok: false, error: 'The new SLD view could not open.' };
    // the network is edited as Diagram 1 draws it; the named diagram is shown again afterwards
    if (view.source.sub) view.setSource(null);
    const refOf = (c, what) => {
        const r = refIn(model, layer, c);
        if (!r) throw new OpError(`${what}: ${c.id} is not shown in "${diagramName(layer)}"; show it first`);
        return r;
    };
    const refs = new Map();
    const touched = new Set();
    const created = {};
    let types = null;
    const cellFor = (id, what) => {
        const key = String(id ?? '');
        const c = refs.get(key) || model.getCell(key);
        if (!c || !model.contains(c)) throw new OpError(`${what}: no element with id or ref ${JSON.stringify(key)}`);
        if (!isElement(c)) throw new OpError(`${what}: ${key} is not an element`);
        return c;
    };
    const um = ui.editor.undoManager;
    const beforeIndex = um ? um.indexOfNextAdd : 0;
    let failed = null, done = 0;
    model.beginUpdate();
    try {
        for (const [i, op] of ops.entries()) {
            const what = `op ${i + 1} (${op && op.op})`;
            try {
                switch (op && op.op) {
                    case 'set': {
                        const c = cellFor(op.id, what);
                        if (!op.params || typeof op.params !== 'object') throw new OpError(`${what}: params must be an object`);
                        setParams(model, c, op.params);
                        touched.add(c);
                        break;
                    }
                    case 'move': {
                        const c = cellFor(op.id, what);
                        if (model.isEdge(c)) throw new OpError(`${what}: ${c.id} is a line; move its buses instead`);
                        const b = boxOf(model, c);
                        let dx = Number(op.dx), dy = Number(op.dy);
                        if (op.x != null || op.y != null) {
                            dx = op.x != null ? Number(op.x) - (b.x + b.w / 2) : 0;
                            dy = op.y != null ? Number(op.y) - (b.y + b.h / 2) : 0;
                        }
                        if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new OpError(`${what}: give x and y (the new centre) or dx and dy`);
                        dx = Math.round(dx / 10) * 10; dy = Math.round(dy / 10) * 10;
                        if (layer) {
                            // within the named diagram: its reference moves, Diagram 1 stays
                            const r = refOf(c, what), g = r.geometry.clone();
                            if (op.x != null || op.y != null) {
                                dx = op.x != null ? Math.round((Number(op.x) - (g.x + g.width / 2)) / 10) * 10 : 0;
                                dy = op.y != null ? Math.round((Number(op.y) - (g.y + g.height / 2)) / 10) * 10 : 0;
                            }
                            g.translate(dx, dy);
                            model.setGeometry(r, g);
                        } else if (dx || dy) view.moveCells([c], dx, dy);
                        touched.add(c);
                        break;
                    }
                    case 'connect': {
                        const a = cellFor(op.a, what), b = cellFor(op.b, what);
                        const edge = connect(view, a, b);
                        touched.add(a); touched.add(b);
                        if (edge && isElement(edge)) { touched.add(edge); if (op.ref) { refs.set(String(op.ref), edge); created[op.ref] = edge.id; } }
                        break;
                    }
                    case 'delete': {
                        const c = cellFor(op.id, what);
                        const cells = graph.getDeletableCells([c]);
                        if (!cells.length) throw new OpError(`${what}: ${c.id} cannot be deleted`);
                        const refs = refsTo(model, cells);
                        graph.deleteCells(cells, true);
                        if (refs.length) graph.deleteCells(refs, false);   // off every diagram too
                        touched.delete(c);
                        break;
                    }
                    case 'add': {
                        types = types || catalogTypes();
                        const entry = findEntry(types, op.type);
                        if (!entry) throw new OpError(`${what}: unknown element type ${JSON.stringify(op.type)}; read_diagram with include_types lists them`);
                        let p = null;
                        if (op.x != null && op.y != null) p = { x: Number(op.x), y: Number(op.y) };
                        const target = op.connect_to != null ? cellFor(op.connect_to, what) : null;
                        if (!p && target) {
                            const tb = boxOf(model, target);
                            p = { x: tb.x + tb.w / 2, y: tb.y + tb.h / 2 + Math.max(60, entry.h + 30) };
                        }
                        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new OpError(`${what}: give x and y, or connect_to`);
                        const cell = createElement(view, entry, p);
                        if (op.params) setParams(model, cell, op.params);
                        if (target) connect(view, cell, target);
                        if (layer) {
                            // also on the named diagram: at x/y there, or below the target as it is there
                            addToDiagram(model, layer, [cell]);
                            const r = refIn(model, layer, cell);
                            if (r) {
                                let q = op.x != null && op.y != null ? { x: Number(op.x), y: Number(op.y) } : null;
                                const tr = !q && target ? refIn(model, layer, target) : null;
                                if (tr) q = { x: tr.geometry.x + tr.geometry.width / 2, y: tr.geometry.y + tr.geometry.height / 2 + Math.max(60, entry.h + 30) };
                                if (q) { const g = r.geometry.clone(); g.x = q.x - g.width / 2; g.y = q.y - g.height / 2; model.setGeometry(r, g); }
                            }
                        }
                        touched.add(cell);
                        const key = op.ref != null ? String(op.ref) : `new${i + 1}`;
                        refs.set(key, cell);
                        created[key] = cell.id;
                        break;
                    }
                    case 'show':
                    case 'hide': {
                        if (!layer) throw new OpError(`${what}: give "diagram" (a sub-diagram name); Diagram 1 shows every element`);
                        const ids = Array.isArray(op.ids) ? op.ids : [op.id];
                        const cells = ids.map((id) => cellFor(id, what));
                        if (op.op === 'show') {
                            addToDiagram(model, layer, cells);
                            if (cells.length === 1 && op.x != null && op.y != null) {
                                const r = refIn(model, layer, cells[0]);
                                if (!r) throw new OpError(`${what}: ${cells[0].id} cannot be shown on a diagram (a wire shows when both its ends do)`);
                                const g = r.geometry.clone(); g.x = Number(op.x) - g.width / 2; g.y = Number(op.y) - g.height / 2; model.setGeometry(r, g);
                            }
                            cells.forEach((c) => touched.add(c));
                        } else {
                            const refs = cells.map((c) => refIn(model, layer, c)).filter(Boolean);
                            if (refs.length) graph.deleteCells(refs, false);
                        }
                        break;
                    }
                    case 'new_diagram': {
                        const name = String(op.name ?? '').trim();
                        if (!name) throw new OpError(`${what}: give the new diagram a name`);
                        if (name.toLowerCase() === MAIN || listDiagrams(model).some((l) => diagramName(l).trim().toLowerCase() === name.toLowerCase())) {
                            throw new OpError(`${what}: a diagram named ${JSON.stringify(name)} exists already`);
                        }
                        const ids = Array.isArray(op.ids) ? op.ids : [];
                        const l = createDiagram(model, name, ids.map((id) => cellFor(id, what)));
                        if (!l) throw new OpError(`${what}: give ids of elements to show in it`);
                        created[op.ref != null ? String(op.ref) : name] = l.id;
                        if (!layer) layer = l;   // shown at the end
                        break;
                    }
                    default:
                        throw new OpError(`${what}: unknown op; use set, move, connect, delete, add, show, hide or new_diagram`);
                }
                done++;
            } catch (e) {
                failed = e instanceof OpError ? e.message : `${what}: ${(e && e.message) || e}`;
                break;
            }
        }
    } finally {
        model.endUpdate();
    }
    if (failed) {
        // Roll back whatever the earlier operations did: they are one undo step.
        const step = um && um.indexOfNextAdd > beforeIndex ? um.history[um.indexOfNextAdd - 1] : null;
        if (step) {
            um.undo();
            um.history.splice(um.indexOfNextAdd);                // no redo of a failed edit
            await absorbFollowUps(model, um, step, null);
        }
        return { ok: false, error: `${failed}. Nothing was changed (${done} earlier operation${done === 1 ? '' : 's'} rolled back).` };
    }
    if (um && um.indexOfNextAdd > beforeIndex) await absorbFollowUps(model, um, um.history[um.indexOfNextAdd - 1], um.indexOfNextAdd);
    let live = [...touched].filter((c) => model.contains(c));
    if (layer && model.contains(layer)) {
        view.setSource(new SubDiagramSource(graph, layer));
        const shown = live.map((c) => refIn(model, layer, c)).filter(Boolean);
        if (shown.length) { graph.setSelectionCells(shown); try { view.reveal(shown[0]); } catch (e) { /* ignore */ } }
    } else if (live.length) { graph.setSelectionCells(live); try { view.reveal(live[0]); } catch (e) { /* ignore */ } }
    return {
        ok: true,
        content: {
            diagram: layer && model.contains(layer) ? diagramName(layer) : 'Diagram 1',
            applied: done,
            created,
            changed: live.map((c) => c.id),
            note: 'Applied as one step: Edit > Undo (Ctrl+Z) reverts all of it. Results on the diagram are from before the change.',
        },
    };
}
