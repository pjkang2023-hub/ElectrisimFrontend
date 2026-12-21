/**
 * Building a network in the new SLD view (SLD plan §7, phase 2, first slice: "Build a network").
 *
 * Every edit goes through the shared mxGraphModel in one beginUpdate/endUpdate, so it is one undo
 * step and the old canvas shows it at once. New elements and lines get their parameters from the
 * old canvas's own code (electrisimConfigureNewCells, electrisimNewLineValue), so they are the same
 * elements a drop or a connection there would make.
 */

import { refsTo, clearSubRoute } from './subDiagrams.js';
import { checkConnection } from './ports.js';
import { routeEdge } from './router.js';
import { placeBay } from './bays.js';
import { styleResultsNow } from '../sldStyle.js';

const GRID = 10;
const snap = (v) => Math.round(v / GRID) * GRID;

/** Place a palette entry with its centre at p (diagram coordinates). Returns the new cell. */
export function createElement(view, entry, p) {
    if (entry.bay || entry.userBay) return placeBay(view, entry, p);
    const graph = view.graph, model = view.model;
    const w = entry.w, h = entry.h;
    const cell = new mxCell(entry.value || '', new mxGeometry(snap(p.x - w / 2), snap(p.y - h / 2), w, h), entry.style);
    cell.vertex = true;
    model.beginUpdate();
    try {
        graph.addCell(cell, entry.annot ? annotationLayer(view) : graph.getDefaultParent());
        if (typeof window.electrisimConfigureNewCells === 'function') window.electrisimConfigureNewCells(graph, [cell]);
        styleResultsNow(model, [cell]);
    } finally {
        model.endUpdate();
    }
    graph.setSelectionCell(cell);
    return cell;
}

/** Text and notes go to a layer named "Annotations" when there is one you can edit; else to the active layer. */
function annotationLayer(view) {
    const model = view.model;
    const layer = (model.getChildren(model.getRoot()) || []).find((l) => /^annotations?$/i.test(String(l.value || '').trim())
        && model.isVisible(l) && !view.isLocked(l));
    return layer || view.graph.getDefaultParent();
}

/** The wire style the old canvas uses for a new connection, with these pins. */
function wireStyle(graph, a, b) {
    let base = '';
    try { base = graph.createCurrentEdgeStyle ? graph.createCurrentEdgeStyle() : ''; } catch (e) { base = ''; }
    if (!/edgeStyle=/.test(base)) base = 'edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;html=1;';
    let style = base.replace(/;?\s*$/, ';');
    style = mxUtils.setStyle(style, 'endArrow', 'none');
    style = mxUtils.setStyle(style, 'startArrow', 'none');
    const pin = (side, port) => {
        if (!port) return;
        style = mxUtils.setStyle(style, side + 'X', port.fx);
        style = mxUtils.setStyle(style, side + 'Y', port.fy);
        style = mxUtils.setStyle(style, side + 'Dx', 0);
        style = mxUtils.setStyle(style, side + 'Dy', 0);
        style = mxUtils.setStyle(style, side + 'Perimeter', 0);
    };
    pin('exit', a.port);
    pin('entry', b.port);
    return style;
}

/**
 * Connect end a to end b ({cell, type, ports, port}), if the rules allow it.
 * @returns {{ok: boolean, reason?: string, edge?: object}}
 */
export function connectEnds(view, a, b) {
    const graph = view.graph, model = view.model;
    const check = checkConnection(model, a, b);
    if (!check.ok) return check;
    const isLine = check.kind === 'line';
    let style = wireStyle(graph, a, b) + (isLine ? 'shapeELXXX=Line' : 'shapeELXXX=NotEditableLine');
    const value = isLine && typeof window.electrisimNewLineValue === 'function' ? window.electrisimNewLineValue(a.cell, b.cell) : '';
    let edge = null;
    model.beginUpdate();
    try {
        const parent = graph.getDefaultParent();
        edge = graph.insertEdge(parent, null, value, a.cell, b.cell, style);
        // A Line between two switches gets its result box here; between buses the addEdge hook makes it.
        if (isLine && edge && typeof window.createResultPlaceholder === 'function') {
            const has = (model.getChildren(edge) || []).some((c) => /shapeELXXX=Result/.test(String(c.style || '')));
            if (!has) window.createResultPlaceholder(graph, edge, edge, { logicalShape: 'Result', width: 70, height: 80, positionX: 0.5 });
        }
        if (edge) routeEdge(view, edge, 'auto');
        if (edge) styleResultsNow(model, [edge]);
    } finally {
        model.endUpdate();
    }
    if (edge) graph.setSelectionCell(edge);
    return { ok: true, edge, kind: check.kind };
}

/** Run one of the old canvas's actions (delete, copy, paste ...) on the shared selection. */
export function runAction(view, name) {
    const act = view.ui.actions.get(name);
    if (!act || (act.isEnabled && !act.isEnabled())) return false;
    act.funct();
    return true;
}

/**
 * Delete the selection with every wire on it (one undo step). The old canvas's Delete leaves an
 * element's wires dangling (Ctrl+Delete takes them); on a single-line diagram a wire with a free end
 * means nothing, so here they go with it. A wire's result box is its child and goes too.
 */
export function deleteSelection(view) {
    const graph = view.graph;
    const cells = graph.getDeletableCells(graph.getSelectionCells().map((c) => view.topLevel(c)));
    if (!cells.length) return;
    graph.escape && graph.escape();
    // in a sub-diagram the selection is its references: deleting them only takes the elements off it,
    // and Delete on a wire there only resets its route (the network wire stays)
    if (view.source.sub) {
        const wires = cells.filter((c) => view.model.isEdge(c));
        const refCells = cells.filter((c) => view.model.getParent(c) === view.source.layer);
        view.model.beginUpdate();
        try {
            let reset = 0;
            for (const w of wires) if (clearSubRoute(view.model, view.source.layer, w)) reset++;
            if (refCells.length) graph.deleteCells(refCells, true);
            if (wires.length && !refCells.length) view.notice(reset ? 'Wire route reset to automatic in this diagram' : 'Wires are removed in Diagram 1; here Delete only resets a wire\'s route');
        } finally {
            view.model.endUpdate();
        }
        return;
    }
    const refs = refsTo(view.model, cells);
    view.model.beginUpdate();
    try {
        graph.deleteCells(cells, true);
        if (refs.length) graph.deleteCells(refs, false);   // a deleted element leaves every diagram
    } finally {
        view.model.endUpdate();
    }
}

/** Paste, then put what was pasted under the pointer (one undo step). */
export function pasteAt(view, p) {
    const graph = view.graph, model = view.model;
    model.beginUpdate();
    try {
        if (!runAction(view, 'paste')) return;
        if (!p) return;
        const cells = graph.getSelectionCells().filter((c) => model.isVertex(c) || model.isEdge(c));
        const box = graph.getBoundingBoxFromGeometry(cells, true);
        if (!box) return;
        const dx = snap(p.x - (box.x + box.width / 2)), dy = snap(p.y - (box.y + box.height / 2));
        if (dx || dy) graph.moveCells(cells, dx, dy, false);
    } finally {
        model.endUpdate();
    }
}
