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

const SVG = 'http://www.w3.org/2000/svg';
const TILE = 1000;
const GRID = 10;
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
            + '<g class="sldv-wires"></g><g class="sldv-elements"></g><g class="sldv-overlay"></g></g>';
        host.appendChild(this.svg);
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
            const href = symbolHref(item);
            body = `<rect class="hit" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}"/>`;
            const sym = href ? this.useSymbol(href) : null;
            if (sym) {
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
            if (!c.visible || !c.text) continue;
            if (c.kind === 'result') kids += this.resultTag(c);
            else kids += this.textBlock(c.text, c.x + (c.w || 0) / 2, c.y + (c.h ? c.h / 2 - 6 : -2), 'lbl');
        }
        return `<g class="sldv-item sldv-el" data-id="${esc(item.id)}" data-type="${esc(item.type)}"><g${tfa}>${body}</g>${kids}</g>`;
    }

    textBlock(text, x, y, cls) {
        const lines = text.split('\n');
        return `<text class="${cls}" x="${f1(x)}" y="${f1(y + 9)}">`
            + lines.map((l, i) => `<tspan x="${f1(x)}" dy="${i ? 10 : 0}">${esc(l)}</tspan>`).join('') + '</text>';
    }

    resultTag(c) {
        const lines = c.text.split('\n').filter((l) => l !== '');
        if (!lines.length) return '';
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

    /** Redraw everything from the source. */
    rebuild() {
        const t0 = performance.now();
        this.wireLayer.textContent = '';
        this.elementLayer.textContent = '';
        this.nodes.clear();
        this.tiles.clear();
        for (const item of this.source.items()) this.place(item);
        this.lastBuildMs = performance.now() - t0;
        this.applyTransform();
        this.selectionChanged();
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
        this.cull();
        this.selectionChanged();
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
            if (ch instanceof mxRootChange || ch instanceof mxChildChange || changes.length > 300) {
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
            const n = this.nodes.get(id);
            if (!n) continue;
            if (n.item.kind === 'wire') {
                const d = 'M' + n.item.points.map((p) => f1(p.x) + ' ' + f1(p.y)).join('L');
                html += `<path class="sel-wire" d="${d}"/>`;
            } else {
                const it = n.item;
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
        return this.model.getCell(g.getAttribute('data-id'));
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

        svg.addEventListener('pointerdown', (ev) => {
            if (ev.button !== 0 && ev.button !== 1) return;
            svg.focus({ preventScroll: true });
            const handle = ev.target.closest && ev.target.closest('.handle');
            const cell = handle ? null : this.cellOf(ev.target);
            this._down = { cell, t: performance.now() };   // dblclick lands on the svg (pointer capture)
            const start = { x: ev.clientX, y: ev.clientY, m: this.toModel(ev), tx: this.tx, ty: this.ty };
            let mode;
            if (handle) {
                mode = { kind: 'resize', side: handle.getAttribute('data-handle'), cell: this.model.getCell([...this.selected][0]) };
            } else if (cell && ev.button === 0) {
                if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
                    if (this.graph.isCellSelected(cell)) this.graph.removeSelectionCell(cell);
                    else this.graph.addSelectionCell(cell);
                } else if (!this.graph.isCellSelected(cell)) {
                    this.graph.setSelectionCell(cell);
                }
                mode = { kind: 'move', cells: this.graph.getSelectionCells().map((c) => this.topLevel(c)) };
            } else {
                mode = { kind: 'pan' };
            }
            let moved = false;
            svg.setPointerCapture(ev.pointerId);
            const onMove = (e) => {
                const dx = e.clientX - start.x, dy = e.clientY - start.y;
                if (!moved && Math.hypot(dx, dy) < 3) return;
                moved = true;
                if (mode.kind === 'pan') {
                    this.tx = start.tx + dx; this.ty = start.ty + dy; this.applyTransform();
                } else {
                    const ddx = dx / this.scale, ddy = dy / this.scale;
                    this.root.querySelectorAll('.drag-ghost').forEach((n) => n.remove());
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
                this.overlay.removeAttribute('transform');
                if (!moved) {
                    if (mode.kind === 'pan' && e.button === 0) this.graph.clearSelection();
                    return;
                }
                const ddx = Math.round((e.clientX - start.x) / this.scale / GRID) * GRID;
                const ddy = Math.round((e.clientY - start.y) / this.scale / GRID) * GRID;
                if (mode.kind === 'move') {
                    for (const c of mode.cells) { const n = this.nodes.get(c.id); if (n) n.el.removeAttribute('transform'); }
                    if (ddx || ddy) this.moveCells(mode.cells, ddx, ddy);
                } else if (mode.kind === 'resize') {
                    this.resizeBus(mode.cell, mode.side, ddx);
                }
            };
            svg.addEventListener('pointermove', onMove);
            svg.addEventListener('pointerup', onUp);
            svg.addEventListener('pointercancel', onUp);
        });

        svg.addEventListener('dblclick', (ev) => {
            const recent = this._down && performance.now() - this._down.t < 800 ? this._down.cell : null;
            const cell = this.cellOf(ev.target) || recent;
            if (!cell) { this.fit(); return; }
            this.graph.setSelectionCell(cell);
            this.ui.showDataDialog(cell);
        });

        svg.addEventListener('keydown', (ev) => {
            const mod = ev.ctrlKey || ev.metaKey;
            if (mod && ev.key.toLowerCase() === 'z') { ev.preventDefault(); this.ui.actions.get(ev.shiftKey ? 'redo' : 'undo').funct(); }
            else if (mod && ev.key.toLowerCase() === 'y') { ev.preventDefault(); this.ui.actions.get('redo').funct(); }
            else if (!mod && (ev.key === 'r' || ev.key === 'R')) { ev.preventDefault(); this.rotateSelection(ev.shiftKey ? -90 : 90); }
            else if (ev.key === 'f' || ev.key === 'F') { ev.preventDefault(); this.fit(); }
            else if (ev.key === '+' || ev.key === '=') { ev.preventDefault(); this.zoom(1.25); }
            else if (ev.key === '-') { ev.preventDefault(); this.zoom(0.8); }
            else if (ev.key === 'Escape') { this.graph.clearSelection(); }
            else if (ev.key.startsWith('Arrow') && this.selected.size) {
                ev.preventDefault();
                const step = ev.shiftKey ? GRID * 5 : GRID;
                const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
                this.moveCells(this.graph.getSelectionCells().map((c) => this.topLevel(c)), d[0], d[1]);
            }
        });

        this._ro = new ResizeObserver(() => this.cull());
        this._ro.observe(this.host);
    }

    // ---------- edits, all through the model ----------

    moveCells(cells, dx, dy) {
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
            for (const e of edges) {
                const s = this.model.getTerminal(e, true), t = this.model.getTerminal(e, false);
                const both = cells.includes(e) || ((!s || moving.has(this.topLevel(s))) && (!t || moving.has(this.topLevel(t))));
                const g = this.model.getGeometry(e);
                if (!both || !g || !g.points || !g.points.length) continue;
                const ng = g.clone();
                ng.points = g.points.map((p) => new mxPoint(p.x + dx, p.y + dy));
                this.model.setGeometry(e, ng);
            }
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
        try { this.model.setGeometry(cell, ng); } finally { this.model.endUpdate(); }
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
