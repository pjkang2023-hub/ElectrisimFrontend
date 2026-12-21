/**
 * Uniform single-line-diagram style: one symbol size class, one typeface, three text sizes, two line weights.
 *
 * Templates and imports drew symbols at whatever size they came in (a 69 x 58 grid, a 30 x 20 load, 45 x 45
 * generators) and text from 6 to 12 pt in Helvetica. Here every symbol is scaled about its centre to its
 * type's standard size (aspect kept), and every label takes the same face:
 *   bus names 12 bold · element names 11 · results 8.
 * Results that studies add later get the same face and size (watchResults).
 * Optimal Arrange runs this first; Arrange > Layout > Uniform Symbols and Fonts runs it alone.
 */
import { shapeOf, setStyleKeys, BUS_SHAPES, placeResultBoxesBeside, tidyResultBoxes } from './sldAutoLayout.js';

export const SLD_FONT = "Inter, 'Segoe UI Variable Text', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const INK = '#1a1a2e';
const SIZE = { busName: 12, name: 11, result: 8 };

// width x height of each symbol type, drawn upright. Unlisted types: the longer side becomes 40.
const SYMBOL = {
    'External Grid': [40, 43], 'Generator': [40, 43], 'Static Generator': [40, 43], 'Asymmetric Static Generator': [40, 39],
    'Wind Turbine': [40, 40], 'PVSystem': [26, 40], 'Storage': [40, 40], 'Motor': [40, 40], 'SVC': [34, 40],
    'Load': [31, 40], 'Asymmetric Load': [31, 40],
    'Shunt Reactor': [24, 48], 'Capacitor': [27, 40],
    'Transformer': [44, 66], 'Three Winding Transformer': [58, 60],
    'Impedance': [48, 18], 'Ward': [40, 21], 'Extended Ward': [40, 21],
};
// Old draw.io stencils (shape=mxgraph.electrical...) in templates and older files, swapped for the IEC symbol the
// palette uses. Each symbol's terminal sits where the stencil's did (top centre; the grid's bottom centre; a
// transformer's 0.044 / 0.956), so every wire stays on its pin. The static generator's "synchro" stencil was not
// round and stretched with its box.
const IEC = {
    'Generator': 'generator', 'Static Generator': 'static-gen', 'Asymmetric Static Generator': 'asym-static-gen',
    'Load': 'load', 'Asymmetric Load': 'asym-load', 'External Grid': 'ext-grid', 'Transformer': 'transformer-v',
    'Three Winding Transformer': '3w-transformer-v', 'Capacitor': 'capacitor', 'Motor': 'motor', 'Storage': 'storage',
    'Wind Turbine': 'wind-turbine', 'PVSystem': 'pv', 'SVC': 'svc', 'Impedance': 'impedance', 'Ward': 'ward',
    'Extended Ward': 'ext-ward',
};
/** Element type -> IEC symbol file name (images/electrical/sym-<name>.svg); shared with the new SLD view. */
export const IEC_SYMBOLS = IEC;
const IMG = 'pointerEvents=1;verticalLabelPosition=bottom;shadow=0;dashed=0;align=center;html=1;verticalAlign=top;'
    + 'aspect=fixed;imageAspect=1;fillColor=none;strokeColor=none;shape=image;image=images/electrical/';

/** The cell's style with its legacy stencil replaced by the IEC symbol; keys of its own (shapeELXXX, rotation ...) kept. */
function iecStyle(cell) {
    const t = shapeOf(cell);
    const style = String(cell.style || '');
    if (!IEC[t] || !/(?:^|;)\s*shape=mxgraph\.electrical/.test(style)) return null;
    const own = style.split(';').filter((p) => p && /^(shapeELXXX|rotation|flipH|flipV|direction|sld\w*|bess\w*)=/.test(p.trim()));
    return IMG + 'sym-' + IEC[t] + '.svg;' + own.map((p) => p.trim()).join(';');
}

const KEEP = new Set(['Bus', 'DC Bus', 'Line', 'DC Line', 'NotEditableLine', 'Result', 'Switch', 'DC Breaker']);
const STD = 40;

const isResult = (c) => shapeOf(c) === 'Result';
const isText = (c) => !shapeOf(c) && c.vertex && c.parent && !!shapeOf(c.parent);

/** The style an existing cell gets: only the keys that differ are written. */
function restyle(model, cell, keys) {
    const now = String(cell.style || '');
    const next = setStyleKeys(now, keys);
    if (next !== now) model.setStyle(cell, next);
}

function textKeys(cell) {
    if (isResult(cell)) return { fontFamily: SLD_FONT, fontSize: SIZE.result, fontColor: INK };
    if (isText(cell)) {
        const bus = BUS_SHAPES.has(shapeOf(cell.parent));
        return { fontFamily: SLD_FONT, fontSize: bus ? SIZE.busName : SIZE.name, fontStyle: bus ? 1 : null, fontColor: INK };
    }
    return { fontFamily: SLD_FONT, fontSize: SIZE.name, fontColor: INK };
}

/** Scale a symbol about its centre to its type's standard size. */
function resize(model, cell) {
    const t = shapeOf(cell);
    if (!t || KEEP.has(t) || !cell.vertex || !cell.geometry || cell.geometry.relative) return;
    const g = cell.geometry;
    let [w, h] = SYMBOL[t] || (() => { const k = STD / Math.max(g.width, g.height || 1); return [g.width * k, g.height * k]; })();
    w = Math.round(w); h = Math.round(h);
    if (Math.abs(g.width - w) < 0.5 && Math.abs(g.height - h) < 0.5) return;
    const n = g.clone();
    n.x = g.x + (g.width - w) / 2;
    n.y = g.y + (g.height - h) / 2;
    n.width = w; n.height = h;
    model.setGeometry(cell, n);
}

/** A two-winding transformer drawn with the horizontal symbol: the upright symbol instead, at the angle that
 * looks the same, its wires' pins moved with it so every terminal stays where it was. Arrange stands
 * transformers upright, and a horizontal symbol turned upright is squeezed into the box (smaller than the
 * others) with its HV/LV labels reading sideways. */
function uprightTrafo(model, cell) {
    if (shapeOf(cell) !== 'Transformer' || !cell.vertex) return;
    const style = String(cell.style || '');
    if (!/image=images\/electrical\/sym-transformer\.svg/.test(style)) return;
    const m = /(?:^|;)rotation=([-0-9.]+)/.exec(style);
    const r = ((Math.round(m ? parseFloat(m[1]) : 0) % 360) + 360) % 360;
    if (r % 90) return;
    // the upright symbol is the horizontal one a quarter turn on: the same drawing at r - 90, each wire's pin moved
    // into the upright symbol's frame (Arrange then turns it upright, its pins following)
    const turn = (fx, fy) => [1 - fy, fx];
    (model.getEdges(cell) || []).forEach((e) => {
        const es = String(e.style || '');
        const side = e.source === cell ? 'exit' : e.target === cell ? 'entry' : null;
        if (!side) return;
        const fx = (new RegExp(`(?:^|;)${side}X=([-0-9.]+)`).exec(es) || [])[1];
        const fy = (new RegExp(`(?:^|;)${side}Y=([-0-9.]+)`).exec(es) || [])[1];
        if (fx === undefined || fy === undefined) return;
        const [nx, ny] = turn(parseFloat(fx), parseFloat(fy));
        restyle(model, e, { [side + 'X']: +nx.toFixed(4), [side + 'Y']: +ny.toFixed(4) });
    });
    const g = cell.geometry;
    if (g && !g.relative && Math.abs(g.width - g.height) > 0.5) {     // the box turns with the drawing
        const n = g.clone(); n.width = g.height; n.height = g.width;
        n.x = g.x + (g.width - g.height) / 2; n.y = g.y + (g.height - g.width) / 2;
        model.setGeometry(cell, n);
    }
    restyle(model, cell, { image: 'images/electrical/sym-transformer-v.svg', rotation: (r + 270) % 360 || null });
}

const BAR_H = 10;
/** A bus as a horizontal bar BAR_H tall, the way the layouts read it: a bar drawn upright
 * (direction=north/south) is laid flat, a bar in a tall box is trimmed to its line. Centre and length kept. */
function flattenBus(model, cell) {
    const t = shapeOf(cell);
    if ((t !== 'Bus' && t !== 'DC Bus') || !cell.vertex || !cell.geometry || cell.geometry.relative) return;
    const g = cell.geometry;
    const upright = /(?:^|;)direction=(north|south)/.test(String(cell.style || ''));
    const len = upright ? g.height : g.width;
    if (!upright && Math.abs(g.height - BAR_H) < 0.5) return;
    const cx = g.x + g.width / 2, cy = g.y + g.height / 2;
    const n = g.clone();
    n.width = len; n.height = BAR_H;
    n.x = cx - len / 2; n.y = cy - BAR_H / 2;
    model.setGeometry(cell, n);
    if (upright) restyle(model, cell, { direction: null });
}

/** Apply the uniform style to a page. Call inside a model update. Returns how many cells changed. */
export function uniformSld(graph, parent) {
    const model = graph.getModel();
    applySheet(graph);
    let n = 0;
    const visit = (cell) => {
        const before = cell.style + '|' + (cell.geometry && [cell.geometry.width, cell.geometry.height]);
        const t = shapeOf(cell);
        if (cell.vertex || cell.edge) {
            const iec = cell.vertex && iecStyle(cell);
            if (iec) model.setStyle(cell, iec);
            restyle(model, cell, textKeys(cell));
            if (BUS_SHAPES.has(t)) restyle(model, cell, { strokeWidth: 4 });
            // wires the weight of a symbol's own stroke (2 px, non-scaling in the sym-*.svg); a device's wire in the symbols' ink
            // wires hop over the wires they cross: crossing is not connecting
            else if (cell.edge && t === 'NotEditableLine') restyle(model, cell, { strokeWidth: 2, strokeColor: INK, jumpStyle: 'arc', jumpSize: 10 });
            else if (cell.edge && (t === 'Line' || t === 'DC Line')) restyle(model, cell, { strokeWidth: 2, jumpStyle: 'arc', jumpSize: 10 });
            else if (cell.vertex && t && !isResult(cell) && !KEEP.has(t)) restyle(model, cell, { strokeWidth: null });
            uprightTrafo(model, cell);
            resize(model, cell);
            flattenBus(model, cell);
        }
        if (before !== cell.style + '|' + (cell.geometry && [cell.geometry.width, cell.geometry.height])) n++;
        for (let i = 0; i < model.getChildCount(cell); i++) visit(model.getChildAt(cell, i));
    };
    for (let i = 0; i < model.getChildCount(parent); i++) visit(model.getChildAt(parent, i));
    return n;
}

/** New cells (a new symbol from the palette, a study's result boxes) take the face too. */
function applySheet(graph) {
    const sheet = graph.getStylesheet();
    [sheet.getDefaultVertexStyle(), sheet.getDefaultEdgeStyle()].forEach((s) => { s.fontFamily = SLD_FONT; s.fontColor = INK; });
}

/** Every label is drawn in the diagram face, whatever face its file was saved with: an older diagram or a
 * template looks like the rest of the app as soon as it opens. Device wires saved at 1 px draw at 2 px. Only the drawing changes, not the file, so
 * opening does not mark it modified; exports draw the same way. */
function faceOnDraw(graph) {
    if (graph._sldFaceOnDraw) return;
    graph._sldFaceOnDraw = true;
    const getCellStyle = graph.getCellStyle;
    graph.getCellStyle = function () {
        const style = getCellStyle.apply(this, arguments);
        if (style && style.fontFamily !== SLD_FONT) style.fontFamily = SLD_FONT;
        // device wires saved at 1 px (imported networks) draw like every other wire: 2 px ink
        if (style && style.shapeELXXX === 'NotEditableLine' && !(parseFloat(style.strokeWidth) > 1)) {
            style.strokeWidth = 2;
            style.strokeColor = INK;
        }
        // every wire and line: 2 px, and an arc where it crosses another wire (not connected), as Arrange draws
        // them; a file only opened, never arranged, draws the same without being changed
        const t = style && style.shapeELXXX;
        if (t === 'NotEditableLine' || t === 'Line' || t === 'DC Line') {
            if (!(parseFloat(style.strokeWidth) > 1)) style.strokeWidth = 2;
            if (!style.jumpStyle || style.jumpStyle === 'none') { style.jumpStyle = 'arc'; style.jumpSize = 10; }
        }
        return style;
    };
}

/** Give these cells' result boxes their face now, inside the caller's edit (one undo step, nothing left for the watcher). */
export function styleResultsNow(model, cells) {
    const walk = (c) => {
        for (const ch of (c && c.children) || []) {
            if (isResult(ch)) restyle(model, ch, textKeys(ch));
            walk(ch);
        }
    };
    (cells || []).forEach(walk);
}

/** Result boxes a study adds after the arrange: same face and size as the rest. */
function watchResults(graph) {
    if (graph._sldStyleWatch || typeof mxEvent === 'undefined') return;
    graph._sldStyleWatch = true;
    const model = graph.getModel();
    let busy = false, pending = null;
    model.addListener(mxEvent.CHANGE, (sender, evt) => {
        if (busy) return;
        // Undo and redo are left alone: restyling what an undo just put back made a new edit each time,
        // so Ctrl+Z could never get past it.
        const edit = evt && evt.getProperty('edit');
        if (edit && (edit.undone || edit.redone)) return;
        const changes = (edit && edit.changes) || [];
        // a study adds or fills boxes; a box only moved (the tidy, or the user) is left where it is
        const filled = changes.filter((c) => c && !(typeof mxGeometryChange !== 'undefined' && c instanceof mxGeometryChange));
        const cells = filled.map((c) => c && (c.child || c.cell)).filter((c) => c && isResult(c));
        if (!cells.length) return;
        clearTimeout(pending);
        pending = setTimeout(() => {
            const todo = [...new Set(cells)].filter((c) => model.contains(c)
                && setStyleKeys(c.style, textKeys(c)) !== String(c.style || ''));
            // on an arranged page, a study's boxes on wires go beside them, not on them
            const parent = graph.getDefaultParent();
            const arranged = /(?:^|;)sldAutoLayout=1/.test(String(model.getStyle(parent) || ''))
                && cells.some((c) => c.parent && c.parent.edge);
            if (!todo.length && !arranged) return;
            busy = true;
            model.beginUpdate();
            try {
                todo.forEach((c) => restyle(model, c, textKeys(c)));
                if (arranged) placeResultBoxesBeside(graph, parent);
            } finally { model.endUpdate(); busy = false; }
            // then off the wires, symbols, names and each other
            if (arranged) { try { tidyResultBoxes(graph, parent); } catch (e) { console.warn('Result box tidy failed', e); } }
        }, 150);
    });
}

/** The whole interface (menus, toolbars, palette, panels, dialogs, Electrisim's own windows) in the diagram's
 * face, so the app reads as one piece. The drawing keeps the face its cells carry; code stays monospace. */
function applyUiFont() {
    if (typeof document === 'undefined' || document.getElementById('electrisim-ui-font')) return;
    const css = document.createElement('style');
    css.id = 'electrisim-ui-font';
    css.textContent = `
        body, body *:not(.geDiagramContainer *):not(code):not(code *):not(pre):not(pre *):not(kbd):not(samp) {
            font-family: ${SLD_FONT} !important;
        }
        body { -webkit-font-smoothing: antialiased; }`;
    document.head.appendChild(css);
}
applyUiFont();

(function init() {
    const ui = window.App && window.App._editorUi;
    const graph = ui && ui.editor && ui.editor.graph;
    if (!graph) { setTimeout(init, 800); return; }
    applySheet(graph);
    faceOnDraw(graph);
    watchResults(graph);
    graph.refresh();
}());

window.uniformSld = uniformSld;
