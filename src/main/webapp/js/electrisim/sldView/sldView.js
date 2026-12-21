/**
 * The new SLD view (SLD plan §7, phase 1: side-by-side viewer).
 *
 * An SVG view of the same mxGraphModel the old canvas edits. It reads items from a diagram
 * source, listens to the model's CHANGE event, and writes back only through the model
 * (setGeometry, setStyle inside beginUpdate/endUpdate), so undo and the old canvas stay in step.
 *
 * Scale: items go into square tiles; tiles out of sight are hidden after each pan or zoom, and
 * labels / result tags are hidden when zoomed far out.
 */

import { PrimaryDiagramSource } from './diagramSource.js';
import { IEC_SYMBOLS } from '../sldStyle.js';
import { portsFor, portPoint, busPort, busPortInLine, checkConnection } from './ports.js';
import { placeTexts } from './declutter.js';
import { decorateWires } from './wireDecor.js';
import { readSymbolSet, symbolFile } from './symbolSet.js';
import { netCellOf, SubDiagramSource, elementName, storeSubRoute, shiftSubRoutes } from './subDiagrams.js';
import { computeTopology, paintTopology } from './topology.js';
import { createElement, connectEnds, runAction, pasteAt, deleteSelection } from './authoring.js';
import { routeMode, autoWiresOf, wiresForRouteCommand, routeWires, dragSegment, storeRoute } from './router.js';
import { guideSession, snapToGuides, flipSelection, alignSelection, distributeSelection } from './editTools.js';
import { CONTROLS, drawControl, drawAnnotation, editAnnotation } from './annot.js';

const PORT_R = 4;          // port dot radius, screen pixels
const PORT_SNAP = 14;      // how near (screen pixels) the pointer must come to a port

const SVG = 'http://www.w3.org/2000/svg';
const TILE = 1000;
const GRID = 10;
export const WIRE_W = 3;     // wire line weight, diagram units: the symbols' own (they draw at 2.6-3.6)
const GUIDE_PX = 6;          // screen pixels within which a drag lines up with a guide

/**
 * A hand-shaped wire whose one end moved by (dx, dy): the bend next to that end moves with it
 * across the end segment, so the wire stays square; the rest of its shape is kept.
 */
function followEnd(points, sourceEnd, dx, dy, endPt) {
    const pts = points.map((p) => new mxPoint(p.x, p.y));
    const p = pts[sourceEnd ? 0 : pts.length - 1];
    if (!endPt) return pts;
    // The end segment runs from the terminal (endPt, before the move) to p: keep it square.
    if (Math.abs(endPt.x - p.x) < 0.5) p.x += dx;        // vertical: p follows sideways
    else if (Math.abs(endPt.y - p.y) < 0.5) p.y += dy;   // horizontal: p follows up or down
    return pts;
}
const MAX_DECLUTTER = 600;  // result boxes: above this many they stay where the canvas has them

const LOD_TEXT = 0.35;    // below this zoom: no labels, no result tags
const LOD_SYMBOL = 0.12;  // below this zoom: symbols drawn as plain boxes

const BUS_TYPES = new Set(['Bus', 'DC Bus']);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const colour = (v, d) => (v && v !== 'none' && /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([^)]*\))$/i.test(v) ? v : d);
const f1 = (n) => Math.round(n * 10) / 10;

// Types the canvas styles do not map (sldStyle.js only swaps legacy stencils).
const MORE_SYMBOLS = {
    'Shunt Reactor': 'shunt', 'SSC': 'ssc', 'TCSC': 'tcsc', 'VSC': 'vsc', 'B2B VSC': 'b2b-vsc',
    'Load DC': 'load-dc', 'Source DC': 'source-dc', 'DC Line': 'dc-line', 'Line': 'line',
    'DC Breaker': 'dc-breaker-closed', 'Grounding Transformer': 'grounding-transformer',
};

function isClosed(cell) {
    const v = cell && cell.value && cell.value.getAttribute ? cell.value.getAttribute('closed') : null;
    return v == null || !/^(false|0)$/i.test(String(v));
}

// Symbol files become shared <symbol>s drawn with <use>: thousands of <image>s, each its own
// SVG document, made large grids paint in seconds.
const SYMBOL_LIB = new Map();   // href -> { id, viewBox, inner } once loaded, null while loading or failed
let symbolSeq = 0;

function loadSymbol(href) {
    if (SYMBOL_LIB.has(href)) return null;
    SYMBOL_LIB.set(href, null);
    return fetch(href).then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status)))).then((txt) => {
        const doc = new DOMParser().parseFromString(txt, 'image/svg+xml');
        const root = doc.documentElement;
        if (!root || root.nodeName !== 'svg') return;
        const vb = root.getAttribute('viewBox')
            || `0 0 ${parseFloat(root.getAttribute('width')) || 100} ${parseFloat(root.getAttribute('height')) || 100}`;
        const inner = Array.from(root.childNodes).map((n) => new XMLSerializer().serializeToString(n)).join('');
        SYMBOL_LIB.set(href, { id: `sldv-sym-${++symbolSeq}`, viewBox: vb, inner });
    }).catch(() => {});
}

function symbolHref(item) {
    if (item.type === 'Switch') return `images/electrical/sym-switch${isClosed(item.cell) ? '-closed' : ''}.svg`;
    const img = item.style.image;
    if (img && item.style.shape === 'image') return img;
    const name = IEC_SYMBOLS[item.type] || MORE_SYMBOLS[item.type];
    return name ? `images/electrical/sym-${name}.svg` : null;
}

/** The short-circuit study's fault-location marker (a red bolt), in its box (drawn 24 x 32). */
function faultMark(c) {
    const k = Math.min((c.w || 22) / 24, (c.h || 28) / 32);
    return `<g class="fault" transform="translate(${f1(c.x)} ${f1(c.y)}) scale(${Math.round(k * 1000) / 1000})">`
        + '<title>Fault location (short circuit)</title>'
        + '<path fill="#DC2626" stroke="#7F1D1D" stroke-width="1.2" stroke-linejoin="round" d="M13.2 1.2L3.4 17.4h7.1L8.2 30.8 20.8 12.6h-7.3L15.8 1.2z"/></g>';
}

export class SldView {
    /**
     * @param {HTMLElement} host   element the view fills
     * @param {object} ui          draw.io EditorUi (data windows, undo)
     * @param {object} [source]    diagram source; default diagram 1
     */
    constructor(host, ui, source) {
        this.host = host;
        this.ui = ui;
        this.graph = ui.editor.graph;
        this.model = this.graph.getModel();
        this.source = source || new PrimaryDiagramSource(this.graph);
        this.scale = 1;
        this.tx = 0;
        this.ty = 0;
        this.nodes = new Map();    // item id -> { el, tile, item }
        this.tiles = new Map();    // "i,j" -> { el, box }
        this.selected = new Set();

        this.svg = document.createElementNS(SVG, 'svg');
        this.svg.setAttribute('class', 'sldv-svg');
        this.svg.setAttribute('tabindex', '0');
        this.svg.innerHTML = '<defs><pattern id="sldv-grid" width="10" height="10" patternUnits="userSpaceOnUse">'
            + '<path d="M10 0H0V10" fill="none" stroke="#eef0f3" stroke-width="0.5"/></pattern></defs>'
            + '<g class="sldv-root"><rect class="sldv-gridbg" x="-100000" y="-100000" width="200000" height="200000" fill="url(#sldv-grid)"/>'
            + '<g class="sldv-heat"></g><g class="sldv-wires"></g><g class="sldv-flow"></g><g class="sldv-elements"></g><g class="sldv-overlay"></g><g class="sldv-checks"></g><g class="sldv-ports"></g></g>';
        host.appendChild(this.svg);
        this.portLayer = this.svg.querySelector('.sldv-ports');
        this.checkLayer = this.svg.querySelector('.sldv-checks');
        this.heatLayer = this.svg.querySelector('.sldv-heat');
        this.flowLayer = this.svg.querySelector('.sldv-flow');
        this.tip = document.createElement('div');
        this.tip.className = 'sldv-tip';
        host.appendChild(this.tip);
        this.armed = null;         // palette entry waiting for a click on the view
        this.pointer = null;       // last pointer position over the view, diagram coordinates
        this.root = this.svg.querySelector('.sldv-root');
        this.wireLayer = this.svg.querySelector('.sldv-wires');
        this.elementLayer = this.svg.querySelector('.sldv-elements');
        this.overlay = this.svg.querySelector('.sldv-overlay');

        this._onModelChange = (sender, evt) => this.modelChanged(evt);
        this._onSelection = () => this.selectionChanged();
        this.model.addListener(mxEvent.CHANGE, this._onModelChange);
        this.graph.getSelectionModel().addListener(mxEvent.CHANGE, this._onSelection);
        this.bindInput();
        this.rebuild();
        this.fit();
    }

    /** Id of the <symbol> for this file in this view's defs, or null while it loads (then redrawn). */
    useSymbol(href) {
        const lib = SYMBOL_LIB.get(href);
        if (lib) {
            if (!this._defsHave) this._defsHave = new Set();
            if (!this._defsHave.has(lib.id)) {
                const el = document.createElementNS(SVG, 'symbol');
                el.setAttribute('id', lib.id);
                el.setAttribute('viewBox', lib.viewBox);
                el.setAttribute('preserveAspectRatio', 'xMidYMid meet');
                el.setAttribute('overflow', 'visible');
                el.innerHTML = lib.inner;
                this.svg.querySelector('defs').appendChild(el);
                this._defsHave.add(lib.id);
            }
            return lib.id;
        }
        const p = loadSymbol(href);
        if (p) p.then(() => {
            clearTimeout(this._symTimer);
            this._symTimer = setTimeout(() => { if (this.svg.isConnected) this.rebuild(); }, 30);
        });
        return null;
    }

    destroy() {
        this.model.removeListener(this._onModelChange);
        this.graph.getSelectionModel().removeListener(this._onSelection);
        if (this._ro) this._ro.disconnect();
        this.svg.remove();
        this.tip.remove();
    }

    // ---------- drawing ----------

    tileKey(box) {
        const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
        return Math.floor(cx / TILE) + ',' + Math.floor(cy / TILE);
    }

    tileGroup(key, layer) {
        const k = layer === this.wireLayer ? 'w' + key : 'e' + key;
        let t = this.tiles.get(k);
        if (!t) {
            const el = document.createElementNS(SVG, 'g');
            el.setAttribute('data-tile', k);
            layer.appendChild(el);
            t = { el, box: null };
            this.tiles.set(k, t);
        }
        return t;
    }

    itemBox(item) {
        if (item.kind === 'wire' && item.type === 'Result') {
            return { x: item.labelAt.x - 60, y: item.labelAt.y - 40, w: 120, h: 80 };
        }
        if (item.kind === 'wire') {
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (const p of item.points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
            for (const c of item.children || []) {
                x0 = Math.min(x0, c.x - 60); y0 = Math.min(y0, c.y - 40); x1 = Math.max(x1, c.x + 60); y1 = Math.max(y1, c.y + 40);
            }
            if (item.offpage) { const o = item.offpage; x0 = Math.min(x0, o.x - 70); y0 = Math.min(y0, o.y - 40); x1 = Math.max(x1, o.x + 70); y1 = Math.max(y1, o.y + 40); }
            return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        }
        let x0 = item.x, y0 = item.y, x1 = item.x + item.w, y1 = item.y + item.h;
        for (const c of item.children) {
            const w = c.kind === 'result' ? 90 : 60, h = 12 * Math.max(1, c.text.split('\n').length);
            x0 = Math.min(x0, c.x - w / 2); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x + w); y1 = Math.max(y1, c.y + h);
        }
        return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }

    markup(item) {
        if (item.kind === 'wire' && item.type === 'Result') {
            return `<g class="sldv-item sldv-el sldv-result" data-id="${esc(item.id)}" data-type="Result">`
                + this.resultTag({ id: item.id, x: item.labelAt.x, y: item.labelAt.y, text: item.resultText || '', style: item.style, centred: true })
                + '</g>';
        }
        if (item.kind === 'wire') {
            const st = item.style;
            const isLine = item.type === 'Line' || item.type === 'DC Line';
            const stroke = colour(st.strokeColor, '#1f2328');
            const w = isLine ? 2 : 1.6;
            const d = 'M' + item.points.map((p) => f1(p.x) + ' ' + f1(p.y)).join('L');
            const dash = st.dashed === '1' ? ' stroke-dasharray="6 4"' : '';
            let kids = '';
            for (const c of item.children || []) {
                if (!c.visible || !c.text) continue;
                kids += c.kind === 'result' ? this.resultTag(c) : this.textBlock(c.text, c.x, c.y - 6, 'lbl');
            }
            if (item.offpage) kids += this.offPageMark(item.offpage, stroke);
            return `<g class="sldv-item sldv-wire" data-id="${esc(item.id)}"><path class="hit" d="${d}"/>`
                + `<path class="ink" d="${d}" stroke="${esc(stroke)}" stroke-width="${w}"${dash}/>${kids}</g>`;
        }
        if (item.type === 'Result') {
            // A result box of its own (lines): drawn as a tag where the canvas has it.
            return `<g class="sldv-item sldv-el sldv-result" data-id="${esc(item.id)}" data-type="Result">`
                + this.resultTag({ id: item.id, x: item.x, y: item.y, text: item.resultText || '', style: item.style }) + '</g>';
        }
        const { x, y, w, h } = item;
        const cx = x + w / 2, cy = y + h / 2;
        const tf = [];
        if (item.rot) tf.push(`rotate(${item.rot} ${f1(cx)} ${f1(cy)})`);
        if (item.flipH || item.flipV) {
            tf.push(`translate(${f1(cx)} ${f1(cy)}) scale(${item.flipH ? -1 : 1} ${item.flipV ? -1 : 1}) translate(${f1(-cx)} ${f1(-cy)})`);
        }
        const tfa = tf.length ? ` transform="${tf.join(' ')}"` : '';
        let body;
        if (BUS_TYPES.has(item.type) || item.style.shape === 'line') {
            const stroke = colour(item.style.strokeColor, '#1f2328');
            body = `<rect class="hit" x="${f1(x)}" y="${f1(cy - 5)}" width="${f1(w)}" height="10"/>`
                + `<line class="bus" x1="${f1(x)}" y1="${f1(cy)}" x2="${f1(x + w)}" y2="${f1(cy)}" stroke="${esc(stroke)}"/>`;
        } else {
            const href = symbolFile(symbolHref(item), this.symbolSet, item);   // ports go by the IEC file (same frame)
            body = `<rect class="hit" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}"/>`;
            const sym = href ? this.useSymbol(href) : null;
            if (!href && CONTROLS[item.type]) {
                let label = '';
                try { label = this.graph.convertValueToString(item.cell); } catch (e) { label = ''; }
                // some controllers keep their name in a child label cell: show it in the box instead
                if (!label) label = (item.children.find((c) => c.kind === 'label' && c.visible && c.text) || {}).text || '';
                body += drawControl(item, label);
            } else if (!href && !item.type) {
                body += drawAnnotation(item);
            } else if (sym) {
                body += `<use class="sym" href="#${sym}" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}"/>`
                    + `<rect class="box" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}"/>`;
            } else if (href) {
                body += `<image class="sym" href="${esc(href)}" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" preserveAspectRatio="xMidYMid meet"/>`
                    + `<rect class="box" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}"/>`;
            } else if (item.type) {
                body += `<rect class="placeholder" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}"/>`
                    + `<text class="ph-text" x="${f1(cx)}" y="${f1(cy + 3)}">${esc(item.type.slice(0, 10))}</text>`;
            } else if (item.text) {
                body += this.textBlock(item.text, cx, y + 2, 'lbl free');
            }
        }
        let kids = '';
        for (const c of item.children) {
            if (c.kind === 'fault') { if (c.visible) kids += faultMark(c); continue; }
            if (!c.visible || !c.text) continue;
            if (c.kind === 'label' && CONTROLS[item.type]) continue;   // drawn in the controller's box
            if (c.kind === 'result') kids += this.resultTag(c);
            else if (c.anchor) {
                const n = c.text.split('\n').length;
                kids += this.textBlock(c.text, c.x + (c.anchor === 'end' ? -2 : 2), c.y - n * 5 - 1, 'lbl', c.anchor);
            } else kids += this.textBlock(c.text, c.x + (c.w || 0) / 2, c.y + (c.h ? c.h / 2 - 6 : -2), 'lbl');
        }
        return `<g class="sldv-item sldv-el" data-id="${esc(item.id)}" data-type="${esc(item.type)}"><g${tfa}>${body}</g>${kids}</g>`;
    }

    /** Off-page connector: a flag at the stub's end pointing away, with the far element and its diagram. */
    offPageMark(o, stroke) {
        const ang = Math.atan2(o.dy, o.dx) * 180 / Math.PI - 90;   // the flag is drawn pointing down (+y)
        const flag = `<polygon class="opc-flag" points="-7,0 7,0 7,10 0,17 -7,10" stroke="${esc(stroke)}" transform="translate(${f1(o.x)} ${f1(o.y)}) rotate(${f1(ang)})"/>`;
        const gap = 22, n = o.label.split('\n').length;
        const tx = o.x + o.dx * gap, ty = o.y + o.dy * gap;
        let text;
        if (o.dx > 0) text = this.textBlock(o.label, tx, ty - n * 5, 'lbl opc-lbl', 'start');
        else if (o.dx < 0) text = this.textBlock(o.label, tx, ty - n * 5, 'lbl opc-lbl', 'end');
        else text = this.textBlock(o.label, tx, o.dy > 0 ? ty - 6 : ty - n * 10 - 2, 'lbl opc-lbl');
        return `<g class="opc" data-off="1">${flag}${text}<title>Off-page connector. Double-click to open ${esc(o.label.split('\n')[1].slice(2))} at ${esc(o.label.split('\n')[0])}</title></g>`;
    }

    /** Open the diagram an off-page connector points to, on the far element. */
    followOffPage(o) {
        const layer = o.layer ? this.model.getCell(o.layer) : null;
        const target = layer ? this.model.getCell(o.ref) : this.model.getCell(o.far);
        if (!target) return;
        this.setSource(layer ? new SubDiagramSource(this.graph, layer) : null);
        this.graph.setSelectionCell(target);
        this.reveal(target);
        const msg = `Opened ${layer ? '"' + this.source.name + '"' : 'Diagram 1'} at ${elementName(this.graph, this.model.getCell(o.far))}`;
        setTimeout(() => this.notice(msg), 0);   // after the selection status
    }

    textBlock(text, x, y, cls, anchor) {
        const lines = text.split('\n');
        const a = anchor && anchor !== 'middle' ? ` style="text-anchor:${anchor}"` : '';
        return `<text class="${cls}" x="${f1(x)}" y="${f1(y + 9)}"${a}>`
            + lines.map((l, i) => `<tspan x="${f1(x)}" dy="${i ? 10 : 0}">${esc(l)}</tspan>`).join('') + '</text>';
    }

    resultTag(c) {
        const lines = c.text.split('\n').filter((l) => l !== '');
        // An empty result box (no study run yet) shows nothing here, not its prompt.
        if (!lines.length || /^click simulate to generate results/i.test(lines[0].trim())) return '';
        const fs = Math.max(5, parseFloat(c.style.fontSize) || 7);
        const lh = fs * 1.3;
        const width = Math.max(...lines.map((l) => l.length)) * fs * 0.58 + 6;
        const height = lines.length * lh + 4;
        const x = c.centred ? c.x - width / 2 : c.x, y = c.centred ? c.y - height / 2 : c.y;
        const colourKey = colour(c.style.fontColor, null);
        return `<g class="tag" data-id="${esc(c.id)}"><rect x="${f1(x)}" y="${f1(y)}" width="${f1(width)}" height="${f1(height)}" rx="2"/>`
            + `<text x="${f1(x + 3)}" y="${f1(y + 2 + fs)}" style="font-size:${fs}px"${colourKey ? ` fill="${esc(colourKey)}"` : ''}>`
            + lines.map((l, i) => `<tspan x="${f1(x + 3)}" dy="${i ? f1(lh) : 0}"${i ? '' : ' class="head"'}>${esc(l)}</tspan>`).join('')
            + '</text></g>';
    }

    place(item) {
        const box = this.itemBox(item);
        const layer = item.kind === 'wire' ? this.wireLayer : this.elementLayer;
        const tile = this.tileGroup(this.tileKey(box), layer);
        const tpl = document.createElementNS(SVG, 'g');
        tpl.innerHTML = this.markup(item);
        const el = tpl.firstChild;
        tile.el.appendChild(el);
        const b = tile.box;
        tile.box = b ? {
            x: Math.min(b.x, box.x), y: Math.min(b.y, box.y),
            w: Math.max(b.x + b.w, box.x + box.w) - Math.min(b.x, box.x),
            h: Math.max(b.y + b.h, box.y + box.h) - Math.min(b.y, box.y),
        } : box;
        this.nodes.set(item.id, { el, tile, item, box });
    }

    /** Show another diagram (null: diagram 1). */
    setSource(src) {
        this.source = src || new PrimaryDiagramSource(this.graph);
        this.graph.clearSelection();
        this.rebuild();
        this.fit();
        if (this.onSourceChange) this.onSourceChange(this.source);
    }

    /** The drawn node of a network cell (element or wire), in whichever diagram is shown. */
    nodeOf(id) {
        return this.nodes.get(id) || (this._netIdx ? this._netIdx.get(id) : undefined);
    }

    /** A message for the status line (set by the pane). */
    notice(msg) { if (this.onNotice) this.onNotice(msg); }

    /** In a sub-diagram the network is built in diagram 1; returns true (after saying so) when that applies. */
    subOnly(what) {
        if (!this.source.sub) return false;
        this.notice(`${what} in Diagram 1; then add it here with Diagrams › Show the selection in "${this.source.name}"`);
        return true;
    }

    /** Redraw everything from the source. */
    rebuild() {
        if (this.source.sub && !this.model.contains(this.source.layer)) { this.setSource(null); return; }
        const t0 = performance.now();
        const set = readSymbolSet(this.model);
        const setChanged = this.symbolSet !== undefined && set !== this.symbolSet;
        this.symbolSet = set;
        if (setChanged && this.onSymbolSet) this.onSymbolSet(set);
        this.wireLayer.textContent = '';
        this.elementLayer.textContent = '';
        this.nodes.clear();
        this.tiles.clear();
        for (const item of this.source.items()) this.place(item);
        // a sub-diagram's items carry their reference's id: index them by the network cell they draw too
        this._netIdx = null;
        if (this.source.sub) {
            this._netIdx = new Map();
            for (const n of this.nodes.values()) if (n.item.cell) this._netIdx.set(n.item.cell.id, n);
        }
        this.decorate();
        this.lastBuildMs = performance.now() - t0;
        this.applyTransform();
        this.declutter();
        this.paintTopo();
        this.selectionChanged();
    }

    /**
     * Topology colouring (topology.js): this.topoMode is 'off', 'voltage', 'island' or 'energised'. Worked out
     * again after every redraw, as a switch or a new wire changes it; onTopo(topo | null) shows the legend.
     */
    paintTopo() {
        const mode = this.topoMode || 'off';
        if (mode === 'off') {
            if (this.topo) paintTopology(this, { colour: new Map() });
            this.topo = null;
        } else {
            try { this.topo = { mode, ...computeTopology(this, mode) }; } catch (e) { console.error('SLD view: topology failed', e); this.topo = null; }
            if (this.topo) paintTopology(this, this.topo);
        }
        if (this.onTopo) this.onTopo(this.topo);
    }

    /** Lanes for wires sharing a run, and arcs where wires cross (wireDecor.js); drawing only. */
    decorate() {
        try { decorateWires(this); } catch (e) { console.error('SLD view: wire drawing failed', e); }
    }

    /** Redraw the items standing for these top-level cells, in place. */
    redraw(cells) {
        this.source.invalidate();
        for (const cell of cells) {
            const old = this.nodes.get(cell.id);
            if (old) { old.el.remove(); this.nodes.delete(cell.id); }
            const item = this.source.item(cell);
            if (item) this.place(item);
        }
        this.decorate();
        this.cull();
        this.declutter();
        this.paintTopo();
        this.selectionChanged();
    }

    /**
     * Keep result boxes clear of symbols, names, wires and each other (SLD plan phase 4): each box is shown
     * moved as little as it can be (no leader lines: user, 21 Dec 2026); the model keeps the boxes where
     * they are. Skipped on diagrams with very many boxes (it would slow every edit).
     */
    declutter() {
        this.tagShift = new Map();
        const tags = this.root.querySelectorAll('.sldv-wires .tag, .sldv-elements .tag');
        if (!tags.length || tags.length > MAX_DECLUTTER) return;
        const obstacles = [], segments = [], items = [];
        for (const n of this.nodes.values()) {
            const it = n.item;
            if (it.type === 'Result') continue;
            if (it.kind === 'wire') {
                const P = it.points || [];
                for (let i = 1; i < P.length; i++) segments.push([P[i - 1], P[i]]);
            } else if (!BUS_TYPES.has(it.type)) obstacles.push(n.box);
            else obstacles.push({ x: it.x, y: it.y + it.h / 2 - 3, w: it.w, h: 6 });   // the bar itself
        }
        // names, from their attributes (a culled tile has no layout to measure)
        for (const t of this.root.querySelectorAll('text.lbl')) {
            const spans = t.querySelectorAll('tspan');
            const len = Math.max(0, ...[...spans].map((sp) => sp.textContent.length));
            if (!len) continue;
            const x = parseFloat(t.getAttribute('x')), y = parseFloat(t.getAttribute('y'));
            const w = len * 9 * 0.56;
            const anchor = t.style.textAnchor;   // names are centred, unless set beside their element
            const left = anchor === 'end' ? x - w : anchor === 'start' ? x : x - w / 2;
            obstacles.push({ x: left, y: y - 9, w, h: spans.length * 10 + 2 });
        }
        for (const g of tags) {
            g.removeAttribute('transform');
            const r = g.querySelector('rect');
            if (!r) continue;
            const x = parseFloat(r.getAttribute('x')), y = parseFloat(r.getAttribute('y'));
            const w = parseFloat(r.getAttribute('width')), h = parseFloat(r.getAttribute('height'));
            const host = g.closest('.sldv-item');
            const n = host && this.nodes.get(host.getAttribute('data-id'));
            let ownerBox = null, poly = null;
            if (n && n.item.type === 'Result') poly = n.item.kind === 'wire' && n.item.points && n.item.points.length > 1 ? n.item.points : null;
            else if (n && n.item.kind === 'wire') poly = n.item.points;
            else if (n) ownerBox = n.box;
            items.push({ kind: 'tag', g, id: n && n.item.id, result: !!(n && n.item.type === 'Result'), x0: x, y0: y, w, h, ownerBox, poly });
        }
        const b = this.contentBox();
        placeTexts(items, obstacles, segments, { x: b.x - 400, y: b.y - 400, w: b.w + 800, h: b.h + 800 }, 4);
        for (const it of items) {
            const dx = it.x - it.x0, dy = it.y - it.y0;
            if (Math.abs(dx) + Math.abs(dy) < 0.5) continue;
            it.g.setAttribute('transform', `translate(${f1(dx)} ${f1(dy)})`);
            if (it.result && it.id) this.tagShift.set(it.id, { dx, dy });
        }
    }

    topLevel(cell) {
        let c = cell;
        while (c) {
            const p = this.model.getParent(c);
            if (!p || this.model.getParent(p) === this.model.getRoot() || !this.model.getParent(p)) return c;
            c = p;
        }
        return cell;
    }

    modelChanged(evt) {
        const edit = evt.getProperty('edit');
        const changes = (edit && edit.changes) || [];
        if (!this._pending) this._pending = { full: false, cells: new Set() };
        for (const ch of changes) {
            if (this.source.sub) { this._pending.full = true; break; }   // sub-diagrams are small: redraw them whole
            // a layer shown, hidden, locked or renamed: everything on it changes
            if (ch instanceof mxRootChange || ch instanceof mxChildChange || changes.length > 300
                || ch.cell === this.model.getRoot()   // diagram settings kept on the root (symbol set)
                || (ch.cell && this.model.getParent(ch.cell) === this.model.getRoot())) {
                this._pending.full = true;
                break;
            }
            if (ch.cell) this._pending.cells.add(ch.cell);
        }
        if (this._raf) return;
        this._raf = requestAnimationFrame(() => {
            this._raf = null;
            const p = this._pending;
            this._pending = null;
            if (!p) return;
            if (p.full) { this.rebuild(); return; }
            const todo = new Set();
            for (const c of p.cells) {
                const top = this.topLevel(c);
                if (!top || top === this.model.getRoot()) continue;
                todo.add(top);
                if (this.model.isVertex(top)) {
                    for (const e of this.model.getEdges(top) || []) todo.add(e);
                    for (const ch of this.model.getChildren(top) || []) for (const e of this.model.getEdges(ch) || []) todo.add(e);
                }
            }
            this.redraw(todo);
        });
    }

    // ---------- view transform, culling, level of detail ----------

    applyTransform() {
        this.root.setAttribute('transform', `translate(${f1(this.tx)} ${f1(this.ty)}) scale(${this.scale})`);
        // wires keep the symbols' line weight (WIRE_W units) but stay visible when zoomed far out
        this.svg.style.setProperty('--wire', f1(Math.max(WIRE_W, 1.2 / this.scale)) + 'px');
        this.svg.classList.toggle('lod-text', this.scale < LOD_TEXT);
        this.svg.classList.toggle('lod-symbol', this.scale < LOD_SYMBOL);
        clearTimeout(this._cullTimer);
        this._cullTimer = setTimeout(() => this.cull(), 60);
        // While the view moves on a big drawing, text and result tags wait (they are most of the paint).
        if (this.nodes.size > 1500) {
            this.svg.classList.add('moving');
            clearTimeout(this._movingTimer);
            this._movingTimer = setTimeout(() => this.svg.classList.remove('moving'), 180);
        }
        if (this.onViewChange) this.onViewChange(this);
    }

    viewBox() {
        const r = this.svg.getBoundingClientRect();
        return { x: -this.tx / this.scale, y: -this.ty / this.scale, w: r.width / this.scale, h: r.height / this.scale };
    }

    cull() {
        const v = this.viewBox();
        const m = 200 / this.scale;
        let shown = 0;
        for (const t of this.tiles.values()) {
            const b = t.box;
            const vis = !b || !(b.x > v.x + v.w + m || b.x + b.w < v.x - m || b.y > v.y + v.h + m || b.y + b.h < v.y - m);
            t.el.style.display = vis ? '' : 'none';
            if (vis) shown++;
        }
        this.visibleTiles = shown;
    }

    contentBox() {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const n of this.nodes.values()) {
            const b = n.box;
            x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
        }
        return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 800, h: 600 };
    }

    fit() {
        const r = this.svg.getBoundingClientRect();
        const b = this.contentBox();
        if (!r.width || !r.height) return;
        const pad = 24;
        this.scale = Math.min(2, Math.max(0.02, Math.min((r.width - 2 * pad) / Math.max(b.w, 1), (r.height - 2 * pad) / Math.max(b.h, 1))));
        this.tx = (r.width - b.w * this.scale) / 2 - b.x * this.scale;
        this.ty = (r.height - b.h * this.scale) / 2 - b.y * this.scale;
        this.applyTransform();
    }

    zoomAt(factor, px, py) {
        const s = Math.min(8, Math.max(0.02, this.scale * factor));
        const k = s / this.scale;
        this.tx = px - (px - this.tx) * k;
        this.ty = py - (py - this.ty) * k;
        this.scale = s;
        this.applyTransform();
    }

    zoom(factor) {
        const r = this.svg.getBoundingClientRect();
        this.zoomAt(factor, r.width / 2, r.height / 2);
    }

    /** Centre the view on a network cell (used by "find"). */
    reveal(cell) {
        const n = this.nodes.get(this.topLevel(cell).id);
        if (!n) return false;
        const r = this.svg.getBoundingClientRect();
        const b = n.box;
        this.tx = r.width / 2 - (b.x + b.w / 2) * this.scale;
        this.ty = r.height / 2 - (b.y + b.h / 2) * this.scale;
        this.applyTransform();
        return true;
    }

    // ---------- selection ----------

    selectionChanged() {
        this.selected = new Set(this.graph.getSelectionCells().map((c) => this.topLevel(c).id));
        let html = '';
        for (const id of this.selected) {
            const n = this.nodes.get(id) || (this.source.sub ? this.nodes.get('sub:' + id) : null);
            if (!n) continue;
            if (n.item.kind === 'wire') {
                const d = 'M' + n.item.points.map((p) => f1(p.x) + ' ' + f1(p.y)).join('L');
                html += `<path class="sel-wire" d="${d}"/>`;
            } else {
                const sh = (this.tagShift && this.tagShift.get(id)) || { dx: 0, dy: 0 };
                const it = sh.dx || sh.dy ? { ...n.item, x: n.item.x + sh.dx, y: n.item.y + sh.dy } : n.item;
                html += `<rect class="sel-box" x="${f1(it.x - 4)}" y="${f1(it.y - 4)}" width="${f1(it.w + 8)}" height="${f1(it.h + 8)}"`
                    + (it.rot ? ` transform="rotate(${it.rot} ${f1(it.x + it.w / 2)} ${f1(it.y + it.h / 2)})"` : '') + '/>';
                if (this.selected.size === 1 && BUS_TYPES.has(it.type) && !it.rot) {
                    const cy = it.y + it.h / 2;
                    html += `<rect class="handle" data-handle="w" x="${f1(it.x - 4)}" y="${f1(cy - 4)}" width="8" height="8"/>`
                        + `<rect class="handle" data-handle="e" x="${f1(it.x + it.w - 4)}" y="${f1(cy - 4)}" width="8" height="8"/>`;
                }
            }
        }
        this.overlay.innerHTML = html;
    }

    cellOf(target) {
        const g = target && target.closest && target.closest('.sldv-item');
        if (!g) return null;
        const id = g.getAttribute('data-id');
        // a sub-diagram's wire stands for its network wire (its route is the diagram's own)
        const cell = this.model.getCell(this.source.sub && id.startsWith('sub:') ? id.slice(4) : id);
        return cell && !this.isLocked(cell) ? cell : null;
    }

    /** On a locked layer (or locked itself): drawn, but not selected or moved here (draw.io's locked=1 style). */
    isLocked(cell) {
        for (let c = cell; c && c !== this.model.getRoot(); c = this.model.getParent(c)) {
            if (/(?:^|;)\s*locked=1(?:;|$)/.test(String(c.style || ''))) return true;
        }
        return false;
    }

    // ---------- input ----------

    toModel(ev) {
        const r = this.svg.getBoundingClientRect();
        return { x: (ev.clientX - r.left - this.tx) / this.scale, y: (ev.clientY - r.top - this.ty) / this.scale };
    }

    bindInput() {
        const svg = this.svg;
        svg.addEventListener('wheel', (ev) => {
            ev.preventDefault();
            const r = svg.getBoundingClientRect();
            if (ev.ctrlKey || Math.abs(ev.deltaY) >= Math.abs(ev.deltaX)) {
                this.zoomAt(Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0015)), ev.clientX - r.left, ev.clientY - r.top);
            } else {
                this.tx -= ev.deltaX; this.applyTransform();
            }
        }, { passive: false });

        // Hover: show the terminals of the element (or the point on the bus) under the pointer.
        svg.addEventListener('pointermove', (ev) => {
            this.pointer = this.toModel(ev);
            if (ev.buttons || this._mode) return;
            if (ev.target.closest && ev.target.closest('.port')) return;   // on a terminal dot: keep the dots
            this.showPorts(this.cellOf(ev.target), ev);
        });
        svg.addEventListener('pointerleave', () => { if (!this._mode) this.showPorts(null); });

        svg.addEventListener('pointerdown', (ev) => {
            if (ev.button !== 0 && ev.button !== 1) return;
            svg.focus({ preventScroll: true });
            this.hideTip();
            const portEl = ev.button === 0 && ev.target.closest && ev.target.closest('.port');
            if (portEl && this._hoverEnd) { this.startWire(ev, this._hoverEnd); return; }
            const handle = ev.target.closest && ev.target.closest('.handle');
            const cell = handle ? null : this.cellOf(ev.target);
            this._down = { cell, t: performance.now(), opc: ev.target && ev.target.closest ? ev.target.closest('.opc') : null };   // dblclick lands on the svg (pointer capture)
            if (this.armed && ev.button === 0 && !cell) {
                const entry = this.armed;
                createElement(this, entry, this.toModel(ev));
                if (!ev.shiftKey) this.disarm();
                return;
            }
            const start = { x: ev.clientX, y: ev.clientY, m: this.toModel(ev), tx: this.tx, ty: this.ty };
            let mode;
            if (handle) {
                mode = { kind: 'resize', side: handle.getAttribute('data-handle'), cell: this.model.getCell([...this.selected][0]) };
            } else if (cell && ev.button === 0 && !(ev.shiftKey || ev.ctrlKey || ev.metaKey) && this.segmentAt(cell, start.m)) {
                // A wire: drag the segment under the pointer sideways (it becomes hand-shaped).
                this.graph.setSelectionCell(cell);
                mode = { kind: 'segment', cell, ...this.segmentAt(cell, start.m) };
            } else if (cell && ev.button === 0) {
                if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
                    if (this.graph.isCellSelected(cell)) this.graph.removeSelectionCell(cell);
                    else this.graph.addSelectionCell(cell);
                } else if (!this.graph.isCellSelected(cell)) {
                    this.graph.setSelectionCell(cell);
                }
                mode = { kind: 'move', cells: this.graph.getSelectionCells().map((c) => this.topLevel(c)) };
            } else if (ev.button === 1 || this._space) {
                mode = { kind: 'pan' };
            } else {
                mode = { kind: 'band', add: ev.shiftKey || ev.ctrlKey || ev.metaKey };
            }
            this.showPorts(null);
            let moved = false;
            svg.setPointerCapture(ev.pointerId);
            this._mode = mode;
            const onMove = (e) => {
                const dx = e.clientX - start.x, dy = e.clientY - start.y;
                if (!moved && Math.hypot(dx, dy) < 3) return;
                moved = true;
                if (mode.kind === 'pan') {
                    this.tx = start.tx + dx; this.ty = start.ty + dy; this.applyTransform();
                } else if (mode.kind === 'band') {
                    const m = this.toModel(e);
                    const x = Math.min(m.x, start.m.x), y = Math.min(m.y, start.m.y);
                    const w = Math.abs(m.x - start.m.x), h = Math.abs(m.y - start.m.y);
                    mode.box = { x, y, w, h };
                    this.portLayer.innerHTML = `<rect class="band" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}"/>`;
                } else if (mode.kind === 'segment') {
                    const d = Math.round((mode.horiz ? dy : dx) / this.scale / GRID) * GRID;
                    mode.d = d;
                    const pts = d ? dragSegment(mode.points, mode.index, d) : mode.points;
                    const n = this.nodes.get(mode.cell.id) || (this.source.sub ? this.nodes.get('sub:' + mode.cell.id) : null);
                    const path = 'M' + pts.map((p) => f1(p.x) + ' ' + f1(p.y)).join('L');
                    if (n) for (const pe of n.el.querySelectorAll('path')) pe.setAttribute('d', path);
                } else {
                    let ddx = dx / this.scale, ddy = dy / this.scale;
                    if (mode.kind === 'move') {
                        // Grid snap, then guides: a centre or terminal lining up with another element's wins.
                        // Hold Alt to move freely on the grid.
                        const gx = Math.round(ddx / GRID) * GRID, gy = Math.round(ddy / GRID) * GRID;
                        let lines = [];
                        ddx = gx; ddy = gy;
                        if (!e.altKey) {
                            if (!mode.guides) mode.guides = guideSession(this, mode.cells);
                            const g = snapToGuides(mode.guides, dx / this.scale, dy / this.scale, GUIDE_PX / this.scale);
                            if (g.snappedX) ddx = g.dx;
                            if (g.snappedY) ddy = g.dy;
                            lines = g.lines;
                        }
                        mode.off = { dx: ddx, dy: ddy };
                        this.portLayer.innerHTML = lines.map((l) => `<line class="guide" x1="${f1(l.x1)}" y1="${f1(l.y1)}" x2="${f1(l.x2)}" y2="${f1(l.y2)}"/>`).join('');
                    }
                    this.overlay.setAttribute('transform', mode.kind === 'move' ? `translate(${f1(ddx)} ${f1(ddy)})` : '');
                    if (mode.kind === 'move') {
                        for (const c of mode.cells) {
                            const n = this.nodes.get(c.id);
                            if (n) n.el.setAttribute('transform', `translate(${f1(ddx)} ${f1(ddy)})`);
                        }
                    } else if (mode.kind === 'resize') {
                        mode.dx = ddx;
                        const n = this.nodes.get(mode.cell.id);
                        if (n) {
                            const it = n.item;
                            const nx = mode.side === 'w' ? it.x + ddx : it.x;
                            const nw = mode.side === 'w' ? it.w - ddx : it.w + ddx;
                            const line = n.el.querySelector('line.bus');
                            if (line && nw > 10) { line.setAttribute('x1', f1(nx)); line.setAttribute('x2', f1(nx + nw)); }
                        }
                    }
                }
            };
            const onUp = (e) => {
                svg.removeEventListener('pointermove', onMove);
                svg.removeEventListener('pointerup', onUp);
                svg.removeEventListener('pointercancel', onUp);
                this._mode = null;
                this.overlay.removeAttribute('transform');
                this.portLayer.textContent = '';
                if (!moved) {
                    if ((mode.kind === 'band' || mode.kind === 'pan') && e.button === 0 && !mode.add) this.graph.clearSelection();
                    return;
                }
                const ddx = Math.round((e.clientX - start.x) / this.scale / GRID) * GRID;
                const ddy = Math.round((e.clientY - start.y) / this.scale / GRID) * GRID;
                if (mode.kind === 'segment') {
                    if (mode.d) {
                        this.model.beginUpdate();
                        try {
                            const pts = dragSegment(mode.points, mode.index, mode.d);
                            if (this.source.sub) storeSubRoute(this.model, this.source.layer, mode.cell, pts);
                            else storeRoute(this, mode.cell, pts, 'manual');
                        }
                        finally { this.model.endUpdate(); }
                    }
                    this.redraw([mode.cell]);
                } else if (mode.kind === 'move') {
                    for (const c of mode.cells) { const n = this.nodes.get(c.id); if (n) n.el.removeAttribute('transform'); }
                    const off = mode.off || { dx: ddx, dy: ddy };
                    const mx = Math.round(off.dx * 100) / 100, my = Math.round(off.dy * 100) / 100;
                    if (mx || my) this.moveCells(mode.cells, mx, my);
                } else if (mode.kind === 'resize') {
                    this.resizeBus(mode.cell, mode.side, ddx);
                } else if (mode.kind === 'band' && mode.box) {
                    this.selectInBox(mode.box, mode.add);
                }
            };
            svg.addEventListener('pointermove', onMove);
            svg.addEventListener('pointerup', onUp);
            svg.addEventListener('pointercancel', onUp);
        });

        svg.addEventListener('dblclick', (ev) => {
            const opc = (ev.target && ev.target.closest && ev.target.closest('.opc'))
                || (this._down && performance.now() - this._down.t < 800 ? this._down.opc : null);
            const offNode = opc && this.nodes.get(opc.closest('.sldv-item').getAttribute('data-id'));
            if (offNode && offNode.item.offpage) { this.followOffPage(offNode.item.offpage); return; }
            const recent = this._down && performance.now() - this._down.t < 800 ? this._down.cell : null;
            const cell = this.cellOf(ev.target) || recent;
            if (!cell) { this.fit(); return; }
            this.graph.setSelectionCell(cell);
            const net = netCellOf(this.model, cell);
            if (!net) return;
            if (!/(?:^|;)\s*shapeELXXX=/.test(String(net.style || '')) && this.model.isVertex(net)) editAnnotation(this, net);
            else this.ui.showDataDialog(net);
        });

        svg.addEventListener('keyup', (ev) => { if (ev.key === ' ') { this._space = false; svg.style.cursor = ''; } });
        svg.addEventListener('blur', () => { this._space = false; svg.style.cursor = ''; });
        svg.addEventListener('keydown', (ev) => {
            const mod = ev.ctrlKey || ev.metaKey;
            const k = ev.key.toLowerCase();
            const act = (name) => { ev.preventDefault(); runAction(this, name); };
            if (ev.key === ' ') { ev.preventDefault(); this._space = true; svg.style.cursor = 'grab'; }
            else if (mod && k === 'z') { ev.preventDefault(); this.ui.actions.get(ev.shiftKey ? 'redo' : 'undo').funct(); }
            else if (mod && k === 'y') { ev.preventDefault(); this.ui.actions.get('redo').funct(); }
            else if (mod && k === 'c') act('copy');
            else if (mod && k === 'x') act('cut');
            else if (mod && (k === 'v' || k === 'd' || k === 'x') && this.subOnly('Copy and paste elements')) ev.preventDefault();
            else if (mod && k === 'v') { ev.preventDefault(); pasteAt(this, this.pointer); }
            else if (mod && k === 'd') act('duplicate');
            else if (mod && k === 'a' && this.source.sub) { ev.preventDefault(); this.graph.setSelectionCells((this.model.getChildren(this.source.layer) || []).filter((c) => this.model.isVertex(c))); }
            else if (mod && k === 'a') act('selectAll');
            else if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); deleteSelection(this); }
            else if (!mod && k === 'r') { ev.preventDefault(); this.rotateSelection(ev.shiftKey ? -90 : 90); }
            else if (!mod && k === 'h') { ev.preventDefault(); this.flipSelection('h'); }
            else if (!mod && k === 'v') { ev.preventDefault(); this.flipSelection('v'); }
            else if (!mod && k === 'f') { ev.preventDefault(); this.fit(); }
            else if (ev.key === '+' || ev.key === '=') { ev.preventDefault(); this.zoom(1.25); }
            else if (ev.key === '-') { ev.preventDefault(); this.zoom(0.8); }
            else if (ev.key === 'Escape') { this.disarm(); this.hideTip(); this.graph.clearSelection(); }
            else if (ev.key === 'Enter' && this.selected.size === 1) {
                ev.preventDefault();
                const net = netCellOf(this.model, this.model.getCell([...this.selected][0]));
                if (net) this.ui.showDataDialog(net);
            } else if (ev.key.startsWith('Arrow') && this.selected.size) {
                ev.preventDefault();
                const step = ev.shiftKey ? GRID * 5 : GRID;
                const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
                this.moveCells(this.graph.getSelectionCells().map((c) => this.topLevel(c)), d[0], d[1]);
            }
        });

        this._ro = new ResizeObserver(() => this.cull());
        this._ro.observe(this.host);
    }

    // ---------- building: palette, terminals, wires ----------

    deleteSelection() { deleteSelection(this); }
    /** Align ('left'|'center'|'right'|'top'|'middle'|'bottom'); -1 when fewer than two are selected. */
    alignSelection(how) { return alignSelection(this, how); }
    /** Equal gaps along 'h' or 'v'; -1 when fewer than three are selected. */
    distributeSelection(axis) { return distributeSelection(this, axis); }
    /** Mirror the selected symbols ('h' or 'v'); their wires re-route. */
    flipSelection(axis) { return flipSelection(this, axis); }

    /** Select the elements and wires wholly inside a box (diagram coordinates). */
    selectInBox(b, add) {
        const cells = [];
        for (const n of this.nodes.values()) {
            const it = n.item;
            if (it.type === 'Result') continue;
            const x0 = it.kind === 'wire' ? n.box.x : it.x, y0 = it.kind === 'wire' ? n.box.y : it.y;
            const x1 = it.kind === 'wire' ? n.box.x + n.box.w : it.x + it.w, y1 = it.kind === 'wire' ? n.box.y + n.box.h : it.y + it.h;
            if (it.kind === 'wire') {
                const ps = it.points;
                if (!ps.every((p) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h)) continue;
            } else if (!(x0 >= b.x && y0 >= b.y && x1 <= b.x + b.w && y1 <= b.y + b.h)) continue;
            const c = this.model.getCell(it.id);
            if (c && !this.isLocked(c)) cells.push(c);
        }
        if (add) this.graph.addSelectionCells(cells);
        else this.graph.setSelectionCells(cells);
    }

    /** The connectable end for an element item: its type, its ports (null for a bus) and the symbol. */
    endOf(item) {
        const cell = this.model.getCell(item.id);
        if (!cell || item.kind !== 'element' || item.type === 'Result') return null;
        const href = BUS_TYPES.has(item.type) ? null : symbolHref(item);
        return { cell, item, type: item.type, ports: BUS_TYPES.has(item.type) ? null : portsFor(item.type, href) };
    }

    /** The port of end e nearest the pointer (diagram coordinates), or a point on the bus. */
    nearestPort(e, p) {
        if (BUS_TYPES.has(e.type)) {
            const port = busPort(e.item, p);
            return { port, point: portPoint(e.item, port) };
        }
        if (!e.ports) return { port: null, point: { x: e.item.x + e.item.w / 2, y: e.item.y + e.item.h / 2 } };
        let best = null;
        for (const port of e.ports) {
            const q = portPoint(e.item, port);
            const d = Math.hypot(q.x - p.x, q.y - p.y);
            if (!best || d < best.d) best = { port, point: q, d };
        }
        return best;
    }

    /** Draw the terminals of the element under the pointer; remember the one to start a wire from. */
    showPorts(cell, ev) {
        this._hoverEnd = null;
        if (!cell || this.scale < LOD_TEXT) { this.portLayer.textContent = ''; return; }
        const n = this.nodes.get(this.topLevel(cell).id);
        const e = n && n.item.kind === 'element' ? this.endOf(n.item) : null;
        if (!e || /Control/.test(e.type)) { this.portLayer.textContent = ''; return; }
        const r = PORT_R / this.scale;
        const p = ev ? this.toModel(ev) : null;
        let html = '';
        if (BUS_TYPES.has(e.type)) {
            if (!p) { this.portLayer.textContent = ''; return; }
            const q = this.nearestPort(e, p);
            this._hoverEnd = { ...e, port: q.port, point: q.point };
            html = `<circle class="port" cx="${f1(q.point.x)}" cy="${f1(q.point.y)}" r="${f1(r)}"><title>Drag to connect to this bus</title></circle>`;
        } else if (e.ports) {
            const near = p ? this.nearestPort(e, p) : null;
            for (const port of e.ports) {
                const q = portPoint(e.item, port);
                const hot = near && near.port === port;
                if (hot) this._hoverEnd = { ...e, port, point: q };
                html += `<circle class="port${hot ? ' hot' : ''}" cx="${f1(q.x)}" cy="${f1(q.y)}" r="${f1(r)}">`
                    + `<title>${esc(port.label ? port.label + ' terminal' : 'Terminal')}: drag to connect</title></circle>`;
            }
        } else {
            return;
        }
        this.portLayer.innerHTML = html;
    }

    /** What the pointer is over while a wire is drawn: an end with its nearest port, or null. */
    endAtPointer(ev, from) {
        const p = this.toModel(ev);
        const hits = document.elementsFromPoint(ev.clientX, ev.clientY);
        let best = null;
        const consider = (item) => {
            const e = this.endOf(item);
            if (!e || e.cell === from.cell) return;
            const q = this.nearestPort(e, p);
            const d = Math.hypot(q.point.x - p.x, q.point.y - p.y) * this.scale;
            if (!best || d < best.d) best = { ...e, port: q.port, point: q.point, d };
        };
        for (const h of hits) {
            const g = h.closest && h.closest('.sldv-el');
            if (!g) continue;
            const n = this.nodes.get(g.getAttribute('data-id'));
            if (n) consider(n.item);
        }
        if (!best) {
            // A terminal just outside an element's box: look at elements whose box is near.
            const m = PORT_SNAP / this.scale;
            for (const n of this.nodes.values()) {
                const it = n.item;
                if (it.kind !== 'element' || it.type === 'Result') continue;
                if (p.x < it.x - m || p.x > it.x + it.w + m || p.y < it.y - m || p.y > it.y + it.h + m) continue;
                consider(it);
            }
            if (best && best.d > PORT_SNAP && !BUS_TYPES.has(best.type)) best = null;
        }
        return best;
    }

    startWire(ev, from) {
        if (this.subOnly('Connect elements')) return;
        const svg = this.svg;
        svg.setPointerCapture(ev.pointerId);
        this._mode = { kind: 'wire' };
        const r = PORT_R / this.scale;
        let target = null, check = null;
        const origin = { port: from.port, point: from.point };
        const draw = (e) => {
            const p = this.toModel(e);
            target = this.endAtPointer(e, from);
            // Terminal to bus: the bus end goes straight in line with the terminal (no jog).
            from.port = origin.port; from.point = origin.point;
            if (target && BUS_TYPES.has(target.type) !== BUS_TYPES.has(from.type)) {
                const bus = BUS_TYPES.has(target.type) ? target : from, term = bus === target ? from : target;
                const port = busPortInLine(bus.item, term.point);
                if (port) { bus.port = port; bus.point = portPoint(bus.item, port); }
            } else if (target && BUS_TYPES.has(target.type) && BUS_TYPES.has(from.type)) {
                // Bus to bus: the far end in line with where the wire left the first bus.
                const port = busPortInLine(target.item, from.point);
                if (port) { target.port = port; target.point = portPoint(target.item, port); }
            }
            check = target ? checkConnection(this.model, from, target) : null;
            const end = target ? target.point : p;
            const a = from.point;
            // An orthogonal preview: down/up first from a terminal, along first from a bus.
            const mid = BUS_TYPES.has(from.type) ? `L${f1(end.x)} ${f1(a.y)}` : `L${f1(a.x)} ${f1(end.y)}`;
            let html = `<path class="rubber${check && !check.ok ? ' bad' : ''}" d="M${f1(a.x)} ${f1(a.y)}${mid}L${f1(end.x)} ${f1(end.y)}"/>`
                + `<circle class="port hot" cx="${f1(a.x)}" cy="${f1(a.y)}" r="${f1(r)}"/>`;
            if (target) {
                html += check.ok
                    ? `<circle class="port ok" cx="${f1(end.x)}" cy="${f1(end.y)}" r="${f1(r * 1.6)}"/>`
                    : `<g class="nope"><circle cx="${f1(end.x)}" cy="${f1(end.y)}" r="${f1(r * 1.8)}"/>`
                        + `<path d="M${f1(end.x - r)} ${f1(end.y - r)}L${f1(end.x + r)} ${f1(end.y + r)}M${f1(end.x + r)} ${f1(end.y - r)}L${f1(end.x - r)} ${f1(end.y + r)}"/></g>`;
            }
            this.portLayer.innerHTML = html;
            if (check && !check.ok) this.showTip(check.reason, e);
            else if (check && check.ok) this.showTip(check.kind === 'line' ? 'Release to add a line' : 'Release to connect', e, true);
            else this.hideTip();
        };
        const onMove = (e) => draw(e);
        const onUp = (e) => {
            svg.removeEventListener('pointermove', onMove);
            svg.removeEventListener('pointerup', onUp);
            svg.removeEventListener('pointercancel', onUp);
            this._mode = null;
            this.portLayer.textContent = '';
            if (e.type === 'pointercancel' || !target) { this.hideTip(); return; }
            const res = connectEnds(this, from, target);
            if (res.ok) this.hideTip();
            else this.showTip(res.reason, e, false, 2500);
        };
        svg.addEventListener('pointermove', onMove);
        svg.addEventListener('pointerup', onUp);
        svg.addEventListener('pointercancel', onUp);
        draw(ev);
    }

    showTip(text, ev, ok, hideAfter) {
        const r = this.host.getBoundingClientRect();
        this.tip.textContent = text;
        this.tip.className = 'sldv-tip show' + (ok ? ' ok' : '');
        this.tip.style.left = Math.min(r.width - 20, ev.clientX - r.left + 14) + 'px';
        this.tip.style.top = (ev.clientY - r.top + 16) + 'px';
        clearTimeout(this._tipTimer);
        if (hideAfter) this._tipTimer = setTimeout(() => this.hideTip(), hideAfter);
    }

    hideTip() {
        clearTimeout(this._tipTimer);
        this.tip.className = 'sldv-tip';
    }

    /** Click-to-place: the next click on empty space puts this palette entry there. */
    arm(entry) {
        if (entry && this.source.sub) { if (this.onArmChange) this.onArmChange(null); this.subOnly('Add new elements'); return; }
        this.armed = entry;
        this.svg.classList.toggle('armed', !!entry);
        if (entry) this.svg.focus({ preventScroll: true });
        if (this.onArmChange) this.onArmChange(entry);
    }

    disarm() {
        if (!this.armed) return;
        this.armed = null;
        this.svg.classList.remove('armed');
        if (this.onArmChange) this.onArmChange(null);
    }

    /** A drag from the palette: a ghost follows the pointer; released over the view, the element is placed. */
    startPaletteDrag(entry, ev, href) {
        if (this.subOnly('Add new elements')) return;
        const ghost = document.createElement('div');
        ghost.className = 'sldv-ghost';
        ghost.innerHTML = href ? `<img src="${esc(href)}" alt="">` : `<span>${esc(entry.title)}</span>`;
        document.body.appendChild(ghost);
        const at = (e) => { ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px'; };
        at(ev);
        let moved = false;
        const x0 = ev.clientX, y0 = ev.clientY;
        const move = (e) => { if (Math.hypot(e.clientX - x0, e.clientY - y0) > 4) moved = true; at(e); };
        const up = (e) => {
            window.removeEventListener('pointermove', move, true);
            window.removeEventListener('pointerup', up, true);
            ghost.remove();
            if (!moved) return;     // a click: the tile's click handler arms it instead
            const r = this.svg.getBoundingClientRect();
            if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
            createElement(this, entry, this.toModel(e));
            this.svg.focus({ preventScroll: true });
        };
        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', up, true);
    }

    // ---------- edits, all through the model ----------

    moveCells(cells, dx, dy) {
        if (this.source.sub) {
            // a sub-diagram moves its references only; kept routes between two moving ones move with them
            const refs = cells.filter((c) => this.model.isVertex(c) && this.model.getParent(c) === this.source.layer);
            if (!refs.length) return;
            this.model.beginUpdate();
            try {
                for (const c of refs) { const ng = c.geometry.clone(); ng.translate(dx, dy); this.model.setGeometry(c, ng); }
                shiftSubRoutes(this.model, this.source.layer, new Set(refs.map((c) => netCellOf(this.model, c).id)), dx, dy);
            } finally { this.model.endUpdate(); }
            return;
        }
        const vertices = cells.filter((c) => this.model.isVertex(c));
        const moving = new Set(vertices);
        this.model.beginUpdate();
        try {
            for (const c of vertices) {
                const g = this.model.getGeometry(c);
                if (!g) continue;
                const ng = g.clone();
                ng.translate(dx, dy);
                this.model.setGeometry(c, ng);
            }
            // Waypoints move with a wire whose both ends move (as on the old canvas).
            const edges = new Set();
            for (const c of vertices) for (const e of this.model.getEdges(c) || []) edges.add(e);
            for (const c of cells) if (this.model.isEdge(c)) edges.add(c);
            const reroute = [];
            for (const e of edges) {
                const s = this.model.getTerminal(e, true), t = this.model.getTerminal(e, false);
                const sMoves = !s || moving.has(this.topLevel(s)), tMoves = !t || moving.has(this.topLevel(t));
                const both = cells.includes(e) || (sMoves && tMoves);
                const g = this.model.getGeometry(e);
                if (!both && routeMode(e) === 'auto') { reroute.push(e); continue; }
                if (!g || !g.points || !g.points.length) continue;
                const ng = g.clone();
                if (both) ng.points = g.points.map((p) => new mxPoint(p.x + dx, p.y + dy));
                else if (routeMode(e) === 'manual') {
                    const drawn = this.nodes.get(e.id)?.item?.points;
                    ng.points = followEnd(g.points, sMoves, dx, dy, drawn && drawn[sMoves ? 0 : drawn.length - 1]);
                }
                else continue;
                this.model.setGeometry(e, ng);
            }
            this.source.invalidate();
            if (reroute.length) routeWires(this, reroute);
        } finally {
            this.model.endUpdate();
        }
    }

    resizeBus(cell, side, dx) {
        const g = this.model.getGeometry(cell);
        if (!g || !dx) return;
        const ng = g.clone();
        if (side === 'w') { ng.x += dx; ng.width -= dx; } else { ng.width += dx; }
        if (ng.width < GRID * 2) return;
        this.model.beginUpdate();
        try {
            this.model.setGeometry(cell, ng);
            this.source.invalidate();
            const mine = autoWiresOf(this, [cell]);
            if (mine.length) routeWires(this, mine);
        } finally { this.model.endUpdate(); }
    }

    /** Route command: the selected wires (or the wires of selected elements), else every wire. */
    routeSelection() {
        const edges = wiresForRouteCommand(this);
        const n = edges.length ? routeWires(this, edges) : 0;
        return n;
    }

    /** The segment of a wire's drawn route nearest p, if p is within reach: {index, horiz, points}. */
    segmentAt(cell, p) {
        if (!this.model.isEdge(cell) || /shapeELXXX=Result/.test(String(cell.style || ''))) return null;
        if (!this.model.getTerminal(cell, true) || !this.model.getTerminal(cell, false)) return null;
        const n = this.nodes.get(cell.id) || (this.source.sub ? this.nodes.get('sub:' + cell.id) : null);
        const pts = n && n.item && n.item.points;
        if (!pts || pts.length < 2) return null;
        let best = null;
        for (let i = 0; i + 1 < pts.length; i++) {
            const a = pts[i], b = pts[i + 1];
            const horiz = Math.abs(a.y - b.y) < 0.5, vert = Math.abs(a.x - b.x) < 0.5;
            if (!horiz && !vert) return null;          // a slanted wire: no segment drag
            if (horiz && vert) continue;
            const d = horiz
                ? (p.x < Math.min(a.x, b.x) ? Math.min(a.x, b.x) - p.x : p.x > Math.max(a.x, b.x) ? p.x - Math.max(a.x, b.x) : 0) + Math.abs(p.y - a.y)
                : (p.y < Math.min(a.y, b.y) ? Math.min(a.y, b.y) - p.y : p.y > Math.max(a.y, b.y) ? p.y - Math.max(a.y, b.y) : 0) + Math.abs(p.x - a.x);
            if (!best || d < best.dist) best = { index: i, horiz, dist: d };
        }
        if (!best || best.dist > 8 / this.scale + 2) return null;
        return { index: best.index, horiz: best.horiz, points: pts.map((q) => ({ x: q.x, y: q.y })) };
    }

    rotateSelection(deg) {
        const cells = this.graph.getSelectionCells().map((c) => this.topLevel(c)).filter((c) => this.model.isVertex(c));
        if (!cells.length) return;
        this.model.beginUpdate();
        try {
            for (const c of cells) {
                const st = String(c.style || '');
                const m = /(?:^|;)\s*rotation=([-\d.]+)/.exec(st);
                const r = ((((m ? parseFloat(m[1]) : 0) + deg) % 360) + 360) % 360;
                this.model.setStyle(c, mxUtils.setStyle(st, 'rotation', r || null));
            }
        } finally {
            this.model.endUpdate();
        }
    }
}
