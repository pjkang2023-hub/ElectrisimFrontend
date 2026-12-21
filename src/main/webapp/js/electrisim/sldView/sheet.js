/**
 * Print and export the new SLD view on a drawing sheet with a title block (SLD plan §7, phase 4;
 * user's choice 21 Dec 2026: "Title block & printing").
 *
 * The drawing is the view's own SVG: its wire and element layers with every tile shown, its symbol
 * definitions and its style rules, fitted into the sheet's drawing area. Sheets are ISO A4-A0 in
 * millimetres; the title block sits in the bottom-right corner. Its fields are kept on the diagram's
 * root cell (as draw.io keeps diagram data), so they are saved with the .drawio file and a change is
 * one undo step.
 */

import { CONTROLS } from './annot.js';
import { WIRE_W } from './sldView.js';
import { placeTexts } from './declutter.js';
import { MODES as TOPO_MODES, legendSvg } from './topology.js';

const CONTROL_TYPES = new Set(Object.keys(CONTROLS));

export const SHEETS = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };

/** Title block fields: key on the root cell, label, default. */
export const FIELDS = [
    ['sldTbCompany', 'Company', ''],
    ['sldTbProject', 'Project', ''],
    ['sldTbTitle', 'Drawing title', 'Single-line diagram'],
    ['sldTbNumber', 'Drawing no.', ''],
    ['sldTbRev', 'Rev', 'A'],
    ['sldTbDate', 'Date', ''],
    ['sldTbDrawn', 'Drawn', ''],
    ['sldTbChecked', 'Checked', ''],
];

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const r2 = (v) => Math.round(v * 100) / 100;
const today = () => new Date().toISOString().slice(0, 10);

/** The title block as saved on the diagram (defaults for fields never set). */
export function readTitleBlock(model) {
    const v = model.getRoot() && model.getRoot().value;
    const out = {};
    for (const [k, , d] of FIELDS) {
        const got = v && typeof v === 'object' && v.getAttribute ? v.getAttribute(k) : null;
        out[k] = got != null ? got : (k === 'sldTbDate' ? today() : d);
    }
    return out;
}

/** Save the fields on the root cell, as one undo step; nothing when unchanged. */
export function writeTitleBlock(model, tb) {
    const root = model.getRoot();
    if (!root) return false;
    const v = root.value;
    let obj;
    if (v && typeof v === 'object' && v.cloneNode) obj = v.cloneNode(true);
    else {
        obj = mxUtils.createXmlDocument().createElement('object');
        if (v != null && v !== '') obj.setAttribute('label', String(v));
    }
    let changed = false;
    for (const [k] of FIELDS) {
        const now = tb[k] == null ? '' : String(tb[k]);
        if ((obj.getAttribute(k) || '') !== now || !obj.hasAttribute(k)) { obj.setAttribute(k, now); changed = true; }
    }
    if (!changed) return false;
    model.beginUpdate();
    try { model.setValue(root, obj); } finally { model.endUpdate(); }
    return true;
}

/** The view's own style rules for its drawing (from the pane's style sheet), for a standalone SVG. */
function viewCss() {
    const css = document.getElementById('sldv-css');
    if (!css) return '';
    const out = [];
    for (const rule of css.sheet ? css.sheet.cssRules : []) {
        const t = rule.cssText;
        if (!/\.sldv-svg\s+(?!\{)/.test(t)) continue;     // descendant rules only, not the live view's own box
        if (/\.(sel-|rubber|band|port|handle|guide|hit\b)|\.lod-|\.moving|\.armed/.test(t)) continue;
        // scoped to the sheet, so the sheet's rules never reach the live view and the view's never the sheet
        out.push(t.replace(/\.sldv-svg(?=[\s,{])/g, '.sldv-sheet').replace(/cursor:[^;]+;?/g, '').replace(/vector-effect:[^;}]+;?/g, ''));
    }
    return out.join('\n') + '\n.sldv-sheet .hit{fill:none;stroke:none}';
}

/** Paper sizes of the drawing, in millimetres: what a reader needs whatever the drawing's scale. */
export const PAPER = {
    text: 2.0,        // element names (≈ 5.7 pt)
    tag: 1.6,         // result boxes (≈ 4.5 pt)
    bus: 0.6,         // busbars: the heaviest line
    line: 0.25,       // lines, connections and symbols: one weight, so a switch matches its line
};

/** The lines of a result box worth printing: the head and the key values (all of them for 'full'). */
export function resultLines(text, mode) {
    const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length || /^click simulate to generate results/i.test(lines[0])) return [];
    if (mode === 'full') return lines;
    const key = lines.slice(1).filter((l) => /^(U\[pu\]|U\[deg\]|Loading|P flow|P\[MW\]|Q\[MVar\]|I\[kA\]|ikss|Ik|Sk)/i.test(l));
    return [lines[0], ...(key.length ? key : lines.slice(1, 3))].slice(0, 4);
}

/**
 * The diagram as SVG markup in diagram units, with its bounds, and the texts taken out of it to be set at
 * paper size: { body, defs, box, texts: [{ kind: 'label'|'tag', lines, ax, ay, w?, h?, centred, top }] }.
 * ax, ay: where the text sat in the view (its centre for tags, its top-centre for labels), diagram units.
 */
export function drawingMarkup(view, { results = 'key', flow = true } = {}) {
    const keep = [view.heatLayer, view.wireLayer, view.flowLayer, view.elementLayer];
    const parts = [];
    for (const layer of keep) {
        if (!layer) continue;
        if ((layer === view.heatLayer || layer === view.flowLayer) && !flow) continue;
        const c = layer.cloneNode(true);
        c.querySelectorAll('[style]').forEach((el) => { el.style.display = ''; if (!el.getAttribute('style')) el.removeAttribute('style'); });
        c.querySelectorAll('animateMotion,animate,animateTransform,mpath').forEach((el) => el.remove());
        // names and result boxes are set again at paper size, clear of each other
        c.querySelectorAll('.tag, .tag-leader, text.lbl:not(.free)').forEach((el) => el.remove());
        c.querySelectorAll('.sel,.selected').forEach((el) => el.classList.remove('sel', 'selected'));
        parts.push(c.outerHTML);
    }
    const defs = [...view.svg.querySelectorAll('defs > symbol, defs > marker, defs > linearGradient, defs > radialGradient')]
        .map((el) => el.outerHTML).join('');

    const texts = [], shapes = [], wires = [];
    const tagAt = (c, centred, owner, poly) => {
        const lines = resultLines(c.text, results);
        if (!lines.length) return;
        // the centre of the box as the view draws it
        const fs = Math.max(5, parseFloat((c.style || {}).fontSize) || 7);
        const all = String(c.text).split('\n').filter((l) => l !== '');
        const w = Math.max(...all.map((l) => l.length)) * fs * 0.58 + 6, h = all.length * fs * 1.3 + 4;
        texts.push({ kind: 'tag', lines, ax: centred ? c.x : c.x + w / 2, ay: centred ? c.y : c.y + h / 2, owner, poly });
    };
    for (const n of view.nodes.values()) {
        const it = n.item;
        if (it.type === 'Result') {
            if (results !== 'off') tagAt(it.kind === 'wire' ? { text: it.resultText, x: it.labelAt.x, y: it.labelAt.y, style: it.style }
                : { text: it.resultText, x: it.x, y: it.y, style: it.style }, it.kind === 'wire', null,
                it.kind === 'wire' && it.points && it.points.length > 1 ? it.points : null);
            continue;
        }
        if (it.kind === 'wire') {
            if (it.points && it.points.length > 1) wires.push(it.points);
        } else if (n.box) {
            shapes.push(n.box);
        }
        for (const c of it.children || []) {
            if (!c.visible || !c.text || c.kind === 'fault') continue;
            if (c.kind === 'result') { if (results !== 'off') tagAt(c, false, n.box); continue; }
            if (c.kind !== 'label' || CONTROL_TYPES.has(it.type)) continue;
            if (c.anchor && it.kind !== 'wire') {   // beside its element (bus names): reads away from the point, centred on it
                texts.push({ kind: 'label', lines: c.text.split('\n'), ax: c.x + (c.anchor === 'end' ? -2 : 2), ay: c.y, anchor: c.anchor, owner: n.box });
                continue;
            }
            const top = it.kind === 'wire' ? c.y - 6 : c.y + (c.h ? c.h / 2 - 6 : -2);
            texts.push({ kind: 'label', lines: c.text.split('\n'), ax: it.kind === 'wire' ? c.x : c.x + (c.w || 0) / 2, ay: top, owner: it.kind === 'wire' ? null : n.box });
        }
    }
    return { body: parts.join(''), defs, box: view.contentBox(), texts, shapes, wires };
}

/** Symbol definitions with every stroke width multiplied by f (to print at the wires' weight). */
function scaleStrokes(defs, f) {
    return defs.replace(/stroke-width="([\d.]+)"/g, (m, v) => `stroke-width="${r2(parseFloat(v) * f)}"`)
        .replace(/stroke-width:\s*([\d.]+)/g, (m, v) => `stroke-width:${r2(parseFloat(v) * f)}`);
}

/**
 * The whole sheet as a standalone SVG string (millimetre units).
 * opts: { size: 'A3', orient: 'landscape'|'portrait', tb, results: 'key'|'full'|'off', flow }
 */
export function sheetSvg(view, opts) {
    const [a, b] = SHEETS[opts.size] || SHEETS.A3;
    const W = opts.orient === 'portrait' ? b : a, H = opts.orient === 'portrait' ? a : b;
    const m = W >= 594 ? 15 : 10;                    // frame margin
    const fx = m + (W >= 420 ? 10 : 5), fy = m, fw = W - fx - m, fh = H - 2 * m;   // a wider binding edge on the left
    const tbW = Math.min(180, fw * 0.6), rowH = 7, tbH = rowH * 5;
    const tbx = fx + fw - tbW, tby = fy + fh - tbH;
    const tb = opts.tb || {};
    const results = opts.results === true ? 'key' : opts.results === false ? 'off' : (opts.results || 'key');
    const d = drawingMarkup(view, { ...opts, results });
    // drawing area: inside the frame, above the title block band
    const ax = fx + 5, ay = fy + 5, aw = fw - 10, ah = fh - tbH - 10;
    const k = Math.min(aw / Math.max(d.box.w, 1), ah / Math.max(d.box.h, 1));
    const ox = ax + (aw - d.box.w * k) / 2 - d.box.x * k, oy = ay + (ah - d.box.h * k) / 2 - d.box.y * k;
    const P = (x, y) => ({ x: ox + x * k, y: oy + y * k });
    const R = (bx) => ({ x: ox + bx.x * k, y: oy + bx.y * k, w: bx.w * k, h: bx.h * k });

    // texts at paper size, kept clear of symbols, wires and each other
    const obstacles = d.shapes.map(R);
    obstacles.push({ x: tbx, y: tby, w: tbW, h: tbH });   // the title block
    // the topology legend, top left of the drawing area, when the view is coloured
    let legendMark = '';
    if (view.topo && view.topo.legend && view.topo.legend.length) {
        const title = (TOPO_MODES.find((x) => x[0] === view.topo.mode) || [])[1] || '';
        legendMark = legendSvg(title, view.topo.legend, ax, ay);
        obstacles.push({ x: ax, y: ay, w: 38, h: 5 + view.topo.legend.length * 3.6 });
    }
    const segments = [];
    for (const pts of d.wires) for (let i = 1; i < pts.length; i++) segments.push([P(pts[i - 1].x, pts[i - 1].y), P(pts[i].x, pts[i].y)]);
    const items = d.texts.map((t) => {
        const fs = t.kind === 'tag' ? PAPER.tag : PAPER.text;
        const lh = fs * 1.25;
        const w = Math.max(...t.lines.map((l) => l.length)) * fs * 0.56 + (t.kind === 'tag' ? 1.6 : 0.4);
        const h = t.lines.length * lh + (t.kind === 'tag' ? 1 : 0.2);
        const p = P(t.ax, t.ay);
        const owner = t.owner ? obstacles[d.shapes.indexOf(t.owner)] : null;
        const poly = t.poly ? t.poly.map((q) => P(q.x, q.y)) : null;
        const x0 = t.anchor === 'end' ? p.x - w : t.anchor === 'start' ? p.x : p.x - w / 2;
        const y0 = t.kind === 'tag' || t.anchor ? p.y - h / 2 : p.y;
        return { ...t, fs, lh, w, h, px: p.x, py: p.y, x0, y0, ownerBox: owner, polyP: poly };
    });
    placeTexts(items, obstacles, segments, { x: ax - 3, y: ay - 3, w: aw + 6, h: ah + tbH + 6 });
    let textSvg = '';
    for (const it of items) {
        const cx = it.x + it.w / 2;
                if (it.kind === 'tag') {
            textSvg += `<g class="ptag"><rect x="${r2(it.x)}" y="${r2(it.y)}" width="${r2(it.w)}" height="${r2(it.h)}" rx="0.4"/>`
                + `<text x="${r2(it.x + 0.8)}" y="${r2(it.y + 0.5 + it.fs)}" font-size="${it.fs}">`
                + it.lines.map((l, i) => `<tspan x="${r2(it.x + 0.8)}" dy="${i ? r2(it.lh) : 0}"${i ? '' : ' class="head"'}>${esc(l)}</tspan>`).join('')
                + '</text></g>';
        } else {
            textSvg += `<text class="plbl" x="${r2(cx)}" y="${r2(it.y + it.fs * 0.85)}" font-size="${it.fs}">`
                + it.lines.map((l, i) => `<tspan x="${r2(cx)}" dy="${i ? r2(it.lh) : 0}">${esc(l)}</tspan>`).join('') + '</text>';
        }
    }

    const t = (x, y, s, text, extra = '') => `<text x="${r2(x)}" y="${r2(y)}" font-size="${s}"${extra}>${esc(text)}</text>`;
    const cell = (x, y, w, label, value, big) => `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${rowH}"/>`
        + t(x + 1.2, y + 2.4, 1.8, label, ' class="tb-l"') + t(x + 1.2, y + rowH - 1.3, big ? 3.6 : 3, value, ` class="tb-v"${big ? ' font-weight="700"' : ''}`);
    const c3 = tbW / 3, c4 = tbW / 4;
    const block = `<g class="tb" fill="none" stroke="#1f2328" stroke-width="0.35">`
        + cell(tbx, tby, tbW, 'Company', tb.sldTbCompany, true)
        + cell(tbx, tby + rowH, tbW, 'Project', tb.sldTbProject)
        + cell(tbx, tby + 2 * rowH, tbW, 'Title', tb.sldTbTitle, true)
        + cell(tbx, tby + 3 * rowH, c3, 'Drawing no.', tb.sldTbNumber) + cell(tbx + c3, tby + 3 * rowH, c3, 'Rev', tb.sldTbRev)
        + cell(tbx + 2 * c3, tby + 3 * rowH, c3, 'Sheet', `${opts.size} · scale NTS`)
        + cell(tbx, tby + 4 * rowH, c4, 'Date', tb.sldTbDate) + cell(tbx + c4, tby + 4 * rowH, c4, 'Drawn', tb.sldTbDrawn)
        + cell(tbx + 2 * c4, tby + 4 * rowH, c4, 'Checked', tb.sldTbChecked) + cell(tbx + 3 * c4, tby + 4 * rowH, c4, 'Made with', 'Electrisim')
        + '</g>';
    // Line weights in millimetres on paper (the view's are screen pixels, whatever the zoom).
    // Wires and symbols share one weight (as in the view), thickened together when it would print too thin.
    const f = Math.max(1, PAPER.line / (WIRE_W * k));
    const style = `<style>${viewCss()}
.sldv-sheet .sldv-wire .ink{stroke-width:${r2(WIRE_W * f)}px}
.sldv-sheet line.bus{stroke-width:${r2(Math.max(4 * f, PAPER.bus / k))}px}
.sldv-sheet .ptag rect{fill:#fff;stroke:#8c959f;stroke-width:0.1}
.sldv-sheet .ptag text,.sldv-sheet .plbl{fill:#1f2328;font-family:Arial,Helvetica,sans-serif}
.sldv-sheet .ptag .head{font-weight:700}
.sldv-sheet .plbl{text-anchor:middle}
.tb text{stroke:none;fill:#1f2328;font-family:Arial,Helvetica,sans-serif}
.tb .tb-l{fill:#57606a}</style>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" class="sldv-sheet"`
        + ` width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">${style}<defs>${f > 1 ? scaleStrokes(d.defs, f) : d.defs}</defs>`
        + `<rect width="${W}" height="${H}" fill="#fff"/>`
        + `<rect x="${m}" y="${m}" width="${W - 2 * m}" height="${H - 2 * m}" fill="none" stroke="#1f2328" stroke-width="0.25"/>`
        + `<rect x="${r2(fx)}" y="${r2(fy)}" width="${r2(fw)}" height="${r2(fh)}" fill="none" stroke="#1f2328" stroke-width="0.6"/>`
        + `<g class="sldv-root" transform="translate(${r2(ox)} ${r2(oy)}) scale(${Math.round(k * 100000) / 100000})">${d.body}</g>`
        + `<g class="ptexts">${textSvg}</g>`
        + legendMark
        + block + '</svg>';
}

/** Print the sheet through a hidden frame (the browser's dialog also offers Save as PDF). */
export function printSheet(svg, size, orient) {
    const [a, b] = SHEETS[size] || SHEETS.A3;
    const W = orient === 'portrait' ? b : a, H = orient === 'portrait' ? a : b;
    const f = document.createElement('iframe');
    Object.assign(f.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
    document.body.appendChild(f);
    const doc = f.contentDocument;
    doc.open();
    doc.write(`<!doctype html><html><head><title>Single-line diagram</title><style>@page{size:${W}mm ${H}mm;margin:0}`
        + `html,body{margin:0;padding:0}svg{display:block;width:${W}mm;height:${H}mm}</style></head><body>${svg}</body></html>`);
    doc.close();
    setTimeout(() => {
        f.contentWindow.focus();
        f.contentWindow.print();
        setTimeout(() => f.remove(), 1000);
    }, 300);
}

/** Download the sheet as an .svg file. */
export function downloadSheet(svg, name) {
    const blob = new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n', svg], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (name || 'single-line-diagram').replace(/[\\/:*?"<>|]+/g, '_') + '.svg';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** The Print / Export dialog: sheet, orientation, what to include, the title block, a live preview. */
export function openSheetDialog(view, ui) {
    if (document.querySelector('.sldv-sheet-dlg')) return;
    const model = view.model;
    const tb = readTitleBlock(model);
    const box = view.contentBox();
    let size = localStorage.getItem('electrisim.sldView.sheet') || 'A3';
    let orient = box.w >= box.h ? 'landscape' : 'portrait';
    const wrap = document.createElement('div');
    wrap.className = 'sldv-sheet-dlg';
    wrap.innerHTML = `<div class="dlg" role="dialog" aria-label="Print or export">
<div class="hd">Print / export drawing<button class="x" title="Close">✕</button></div>
<div class="bd"><div class="form">
 <label>Sheet <select data-k="size">${Object.keys(SHEETS).map((s) => `<option${s === size ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
 <label>Orientation <select data-k="orient"><option value="landscape"${orient === 'landscape' ? ' selected' : ''}>Landscape</option><option value="portrait"${orient === 'portrait' ? ' selected' : ''}>Portrait</option></select></label>
 <label>Result boxes <select data-k="results"><option value="key" selected>Key values</option><option value="full">All values</option><option value="off">None</option></select></label>
 <label class="ck"><input type="checkbox" data-k="flow" checked> Flow arrows and colours</label>
 <div class="tbh">Title block <small>saved with the diagram</small></div>
 ${FIELDS.map(([k, l]) => `<label>${esc(l)} <input data-f="${k}" value="${esc(tb[k])}"></label>`).join('')}
</div><div class="pv" title="Preview"></div></div>
<div class="ft"><span class="hint">PDF: choose "Save as PDF" in the print dialog.</span>
 <button data-a="svg">Download SVG</button><button data-a="print" class="pri">Print / PDF…</button></div></div>`;
    document.body.appendChild(wrap);
    const pv = wrap.querySelector('.pv');
    const opts = () => ({
        size, orient,
        results: wrap.querySelector('[data-k="results"]').value,
        flow: wrap.querySelector('[data-k="flow"]').checked,
        tb: Object.fromEntries(FIELDS.map(([k]) => [k, wrap.querySelector(`[data-f="${k}"]`).value])),
    });
    const preview = () => {
        pv.innerHTML = sheetSvg(view, opts());
        const s = pv.querySelector('svg');
        s.removeAttribute('width'); s.removeAttribute('height');      // fit the preview box, keeping the sheet's shape
    };
    let timer = null;
    wrap.addEventListener('input', (ev) => {
        const k = ev.target.dataset.k;
        if (k === 'size') { size = ev.target.value; localStorage.setItem('electrisim.sldView.sheet', size); }
        if (k === 'orient') orient = ev.target.value;
        clearTimeout(timer);
        timer = setTimeout(preview, 120);
    });
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey, true); view.svg.focus({ preventScroll: true }); };
    const save = () => writeTitleBlock(model, opts().tb);
    const onKey = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey, true);
    wrap.querySelector('.x').onclick = () => { save(); close(); };
    wrap.addEventListener('pointerdown', (ev) => { if (ev.target === wrap) { save(); close(); } });
    wrap.querySelector('[data-a="svg"]').onclick = () => {
        save();
        const o = opts();
        downloadSheet(sheetSvg(view, o), [o.tb.sldTbNumber, o.tb.sldTbTitle].filter(Boolean).join(' ') || ui.getCurrentFile?.()?.getTitle?.()?.replace(/\.drawio$/, ''));
    };
    wrap.querySelector('[data-a="print"]').onclick = () => {
        save();
        const o = opts();
        printSheet(sheetSvg(view, o), o.size, o.orient);
    };
    preview();
    wrap.querySelector('[data-f="sldTbProject"]').focus();
}

export const SHEET_CSS = `
.sldv-sheet-dlg{position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:10004;display:flex;align-items:center;justify-content:center;
  font:12px Inter,'Segoe UI',Roboto,Arial,sans-serif;color:#1f2328}
.sldv-sheet-dlg .dlg{background:#fff;border-radius:8px;box-shadow:0 8px 30px rgba(0,0,0,.25);width:min(1100px,94vw);max-height:92vh;display:flex;flex-direction:column}
.sldv-sheet-dlg .hd{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;font-weight:600;font-size:14px;border-bottom:1px solid #d0d7de}
.sldv-sheet-dlg .x{border:0;background:none;font-size:14px;cursor:pointer;color:#57606a}
.sldv-sheet-dlg .bd{display:flex;gap:14px;padding:12px 14px;min-height:0;overflow:auto;align-items:flex-start}
.sldv-sheet-dlg .form{width:250px;flex:none;display:flex;flex-direction:column;gap:6px}
.sldv-sheet-dlg label{display:flex;justify-content:space-between;align-items:center;gap:8px}
.sldv-sheet-dlg label input:not([type]),.sldv-sheet-dlg select{width:140px;height:24px;border:1px solid #d0d7de;border-radius:4px;padding:0 6px;font:inherit}
.sldv-sheet-dlg label.ck{justify-content:flex-start}
.sldv-sheet-dlg .tbh{margin-top:6px;font-weight:600;border-top:1px solid #eaeef2;padding-top:8px}
.sldv-sheet-dlg .tbh small{font-weight:400;color:#57606a}
.sldv-sheet-dlg .pv{flex:1;min-width:0;height:min(62vh,560px);background:#eaeef2;border-radius:6px;padding:10px;box-sizing:border-box}
.sldv-sheet-dlg .pv svg{width:100%;height:100%;filter:drop-shadow(0 1px 3px rgba(0,0,0,.3))}
.sldv-sheet-dlg .ft{display:flex;align-items:center;gap:8px;padding:10px 14px;border-top:1px solid #d0d7de}
.sldv-sheet-dlg .ft .hint{flex:1;color:#57606a}
.sldv-sheet-dlg .ft button{height:28px;padding:0 12px;border:1px solid #d0d7de;border-radius:5px;background:#f6f8fa;cursor:pointer;font:inherit}
.sldv-sheet-dlg .ft button.pri{background:#1f883d;border-color:#1a7f37;color:#fff;font-weight:600}
`;
