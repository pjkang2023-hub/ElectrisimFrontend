/**
 * Side-by-side pane for the new SLD view (SLD plan §7, phase 1).
 *
 * View > New SLD View (or ?sld=new in the address) opens the new view to the right of the old
 * canvas, on the same model: edit in either and the other follows. The view module loads only
 * when the pane first opens.
 *
 * Full-window mode (SLD plan phase 5; the default start since slice 4): View > New SLD Editor
 * (full window), or the pane's expand button, lays the pane over the whole drawing area - the old
 * canvas, its sidebar and format panel are covered, the menu bar, toolbar and page tabs stay. The
 * old canvas stays loaded underneath, so every dialog and study works as before. The choice is
 * remembered in this browser; the pane's close button goes back to the old canvas. The app starts
 * in full-window mode unless this browser chose the old canvas (closed the editor or unticked the
 * menu item). ?sld=old opens the old canvas and ?sld=new side by side, without changing the choice.
 * In full-window mode the old toolbar row is hidden too (the pane's bar has zoom, undo, delete,
 * Simulate and Site) and the pane moves up into its space; its Copilot button moves to the pane.
 */

const PANE_MIN = 260;
const STORE_W = 'electrisim.sldView.width';
const STORE_FULL = 'electrisim.sldView.full';
/** Full window unless this browser chose the old canvas ('0'): the default start. */
const fullSaved = () => { try { return localStorage.getItem(STORE_FULL) !== '0'; } catch (e) { return true; } };
const saveFull = (on) => { try { localStorage.setItem(STORE_FULL, on ? '1' : '0'); } catch (e) { /* storage blocked */ } };
import { writeSymbolSet } from './symbolSet.js';
import * as subs from './subDiagrams.js';
import * as macros from './macros.js';
import { installEditorMenus } from './editorMenus.js';
import { pauseCanvas, resumeCanvas } from './canvasPause.js';
import { setupLayers, LAYERS_CSS } from './layers.js';
import { attachFlowResults } from './flowResults.js';   // also keeps the last load flow result from startup

let pane = null;

const CSS = `
.sldv-pane{position:absolute;z-index:2;background:#fff;border-left:1px solid #d0d7de;display:flex;flex-direction:column;
  font:12px Inter,'Segoe UI',Roboto,Arial,sans-serif;color:#1f2328;min-width:${PANE_MIN}px}
.sldv-split{position:absolute;left:-4px;top:0;bottom:0;width:8px;cursor:col-resize;z-index:3}
.sldv-split:hover,.sldv-split.drag{background:rgba(9,105,218,.25)}
.sldv-pane.full{z-index:5;border-left:0;border-top:1px solid #d0d7de}
.sldv-pane.full .sldv-split{display:none}
.sldv-pane .sldv-full-only{display:none}
.sldv-pane.full .sldv-full-only{display:inline-flex}
.sldv-pane.full .sldv-side-only{display:none}
.sldv-bar{display:flex;flex-wrap:wrap;align-items:center;gap:2px;padding:4px 6px;border-bottom:1px solid #d0d7de;background:#f6f8fa;flex:none}
.sldv-title{font-weight:600;margin-right:auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sldv-title small{font-weight:400;color:#57606a;margin-left:6px}
.sldv-bar button.diag{width:auto;max-width:170px;padding:0 6px;font:600 11px/1 system-ui,sans-serif;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sldv-bar button.diag::after{content:' ▾';font-weight:400;color:#57606a}
.sldv-bar button.rec{color:#cf222e;background:#ffebe9;border-color:#ff818266}
.sldv-bar button.rec svg circle{fill:#cf222e}
.sldv-bar button.sym-set{width:auto;min-width:34px;padding:0 4px;font:600 10.5px/1 system-ui,sans-serif;letter-spacing:.02em}
.sldv-bar button{border:1px solid transparent;background:none;border-radius:4px;width:26px;height:24px;padding:0;cursor:pointer;color:#1f2328;
  display:inline-flex;align-items:center;justify-content:center}
.sldv-bar button:hover{background:#eaeef2;border-color:#d0d7de}
.sldv-bar svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.sldv-find{width:110px;height:22px;border:1px solid #d0d7de;border-radius:4px;padding:0 6px;font:inherit;margin:0 4px}
.sldv-host{position:relative;flex:1;min-height:0;overflow:hidden;background:#fff}
.sldv-status{flex:none;padding:3px 8px;border-top:1px solid #d0d7de;background:#f6f8fa;color:#57606a;font-size:11px;white-space:nowrap;overflow:hidden}
.sldv-svg{position:absolute;inset:0;width:100%;height:100%;outline:none;touch-action:none;user-select:none;cursor:default}
.sldv-svg .hit{fill:transparent;stroke:transparent;stroke-width:8;pointer-events:all}
.sldv-svg .sldv-wire .hit{fill:none;stroke-width:9;pointer-events:stroke}
/* wires drawn at the symbols' own line weight (3 units), never under 1.2 screen pixels (--wire, set on zoom) */
.sldv-svg .sldv-wire .ink{fill:none;stroke-linejoin:round;stroke-linecap:round;pointer-events:none;stroke-width:var(--wire,3px)}
.sldv-svg line.bus{stroke-width:4;stroke-linecap:butt;pointer-events:none}
.sldv-svg .sym{pointer-events:none}
.sldv-svg .box{display:none;fill:#fff;stroke:#57606a;stroke-width:1}
.sldv-svg .placeholder{fill:#fff;stroke:#8c959f;stroke-dasharray:3 2}
.sldv-svg .ph-text{font-size:8px;text-anchor:middle;fill:#57606a;pointer-events:none}
.sldv-svg text.lbl{font-size:9px;text-anchor:middle;fill:#1f2328;pointer-events:none}
.sldv-svg text.lbl.free{text-anchor:middle}
.sldv-svg .ctl{stroke-width:1.2}
.sldv-svg .ctl-text{font-size:10px;font-weight:600;pointer-events:none}
.sldv-svg text.annot{pointer-events:none;font-family:Inter,'Segoe UI',Roboto,Arial,sans-serif}
.sldv-svg .annot-box{stroke-width:1}
.sldv-svg .tag rect{fill:rgba(255,255,255,.92);stroke:#d0d7de;stroke-width:.6}
.sldv-svg .opc-flag{fill:#fff;stroke-width:1.4;cursor:pointer;pointer-events:all}
.sldv-svg .opc-flag:hover{fill:#ddf4ff}
.sldv-svg .opc-lbl{fill:#0969da;font-style:italic}
.sldv-svg .tag text{fill:#24292f;pointer-events:none;font-variant-numeric:tabular-nums}
.sldv-svg .tag tspan.head{font-weight:600}
.sldv-svg .sel-box{fill:none;stroke:#0969da;stroke-width:1.5;stroke-dasharray:4 3;vector-effect:non-scaling-stroke;pointer-events:none}
.sldv-svg .sel-wire{fill:none;stroke:#0969da;stroke-opacity:.45;stroke-width:6;vector-effect:non-scaling-stroke;pointer-events:none}
.sldv-svg .handle{fill:#fff;stroke:#0969da;stroke-width:1.5;cursor:ew-resize;vector-effect:non-scaling-stroke}
.sldv-svg.lod-text text,.sldv-svg.lod-text .tag,.sldv-svg.moving text,.sldv-svg.moving .tag{display:none}
.sldv-svg.lod-symbol .sym{display:none}
.sldv-svg.lod-symbol .box{display:inline}
.sldv-body{flex:1;min-height:0;display:flex}
.sldv-svg.armed{cursor:copy}
.sldv-svg .port{fill:#fff;stroke:#0969da;stroke-width:1.5;vector-effect:non-scaling-stroke;cursor:crosshair}
.sldv-svg .port.hot{fill:#0969da}
.sldv-svg .port.ok{fill:rgba(26,127,55,.25);stroke:#1a7f37;stroke-width:2}
.sldv-svg .nope circle{fill:rgba(207,34,46,.15);stroke:#cf222e;stroke-width:2;vector-effect:non-scaling-stroke}
.sldv-svg .nope path{stroke:#cf222e;stroke-width:2;vector-effect:non-scaling-stroke}
.sldv-svg .rubber{fill:none;stroke:#0969da;stroke-width:1.5;stroke-dasharray:5 3;vector-effect:non-scaling-stroke;pointer-events:none}
.sldv-svg .rubber.bad{stroke:#cf222e}
.sldv-svg .band{fill:rgba(9,105,218,.08);stroke:#0969da;stroke-width:1;vector-effect:non-scaling-stroke;pointer-events:none}
.sldv-svg .sldv-heat,.sldv-svg .sldv-flow{pointer-events:none}
.sldv-tip{position:absolute;display:none;max-width:260px;padding:4px 8px;border-radius:4px;background:#cf222e;color:#fff;
  font-size:11px;line-height:1.35;pointer-events:none;z-index:5;box-shadow:0 2px 6px rgba(0,0,0,.2)}
.sldv-tip.show{display:block}
.sldv-tip.ok{background:#1a7f37}
.sldv-bar button.app{width:auto;height:24px;padding:0 9px 0 7px;color:#fff;font:600 12px system-ui,sans-serif;white-space:nowrap}
.sldv-bar button.app img{width:15px!important;height:15px!important}
.sldv-bar button.app.sim{background:#82b120}
.sldv-bar button.app.site{background:#4a5568}
.sldv-bar button.app.copilot{background:#5b4bb7;padding:0 9px}
.sldv-bar button.app.copilot::after{display:none}
.sldv-bar button.app:hover{filter:brightness(1.08);border-color:transparent}
.sldv-bar button.app::after{content:'';display:inline-block;margin-left:5px;border:4px solid transparent;border-top-color:#fff;vertical-align:-2px}
.sldv-bar .sep{width:1px;height:18px;background:#d0d7de;margin:0 3px}
.sldv-bar button.on{background:#ddf4ff;border-color:#54aeff}
.sldv-check circle{stroke:#fff}
.sldv-check.warn circle{fill:#bf8700}
.sldv-check.error circle{fill:#cf222e}
.sldv-check text{fill:#fff;font-weight:700;text-anchor:middle;font-family:system-ui,sans-serif;pointer-events:none}
.sldv-check{cursor:pointer}
.sldv-bar button[data-cmd="checks"]{position:relative}
.sldv-badge{position:absolute;top:-3px;right:-4px;min-width:14px;height:14px;padding:0 3px;border-radius:7px;background:#bf8700;color:#fff;font-size:9px;line-height:14px;font-weight:700;box-sizing:border-box;pointer-events:none}
.sldv-badge.error{background:#cf222e}
.sldv-badge.ok{background:#1a7f37}
.sldv-checklist{position:absolute;top:6px;right:6px;width:min(340px,calc(100% - 12px));max-height:55%;overflow:auto;z-index:15;background:#fff;border:1px solid #d0d7de;border-radius:6px;box-shadow:0 6px 18px rgba(31,35,40,.15);font-size:12px;display:none}
.sldv-checklist.show{display:block}
.sldv-checklist header{position:sticky;top:0;background:#f6f8fa;border-bottom:1px solid #d0d7de;padding:5px 8px;font-weight:600;display:flex;align-items:center;gap:6px}
.sldv-checklist header span{font-weight:400;color:#57606a;margin-right:auto}
.sldv-checklist header button{border:0;background:none;cursor:pointer;font-size:14px;color:#57606a;padding:0 2px}
.sldv-checklist .row{display:flex;gap:7px;align-items:flex-start;padding:5px 8px;border-bottom:1px solid #eaeef2;cursor:pointer}
.sldv-checklist .row:hover,.sldv-checklist .row.on{background:#ddf4ff}
.sldv-checklist .dot{flex:none;width:8px;height:8px;border-radius:4px;margin-top:4px;background:#bf8700}
.sldv-checklist .dot.error{background:#cf222e}
.sldv-checklist .empty{padding:10px 8px;color:#1a7f37}
.sldv-checklist header .fix-all{margin-left:auto;margin-right:6px;height:20px;padding:0 8px;border:1px solid #1a7f37;border-radius:4px;background:#1f883d;color:#fff;font:inherit;font-size:11px;font-weight:600;cursor:pointer}
.sldv-checklist .row .fix{margin-left:auto;flex:none;height:20px;padding:0 8px;border:1px solid #d0d7de;border-radius:4px;background:#f6f8fa;font:inherit;font-size:11px;cursor:pointer}
.sldv-checklist .row .fix:hover{background:#eaeef2}
.sldv-svg .guide{stroke:#e5534b;stroke-width:1;stroke-dasharray:4 3;vector-effect:non-scaling-stroke;pointer-events:none}
.sldv-menu{position:absolute;z-index:20;background:#fff;border:1px solid #d0d7de;border-radius:6px;box-shadow:0 6px 18px rgba(31,35,40,.15);padding:4px;display:none;font-size:12px}
.sldv-menu.show{display:block}
.sldv-menu .hd{padding:3px 8px 4px;color:#57606a;font-size:11px;font-weight:600}
.sldv-menu .tick{display:inline-block;width:12px;color:#0969da}
.sldv-legend{position:absolute;left:10px;bottom:10px;z-index:4;background:rgba(255,255,255,.95);border:1px solid #d0d7de;border-radius:6px;padding:6px 9px;font-size:11px;color:#1f2328;box-shadow:0 1px 4px rgba(31,35,40,.12);pointer-events:none}
.sldv-legend .ttl{font-weight:600;margin-bottom:3px}
.sldv-legend .row{display:flex;align-items:center;gap:6px;line-height:16px}
.sldv-menu button{display:flex;align-items:center;gap:8px;width:100%;border:0;background:none;padding:4px 10px 4px 6px;border-radius:4px;cursor:pointer;color:#1f2328;text-align:left;white-space:nowrap}
.sldv-menu button:hover{background:#eaeef2}
.sldv-menu svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round}
.sldv-menu hr{border:0;border-top:1px solid #d0d7de;margin:4px 0}
`;

const ICON = {
    fault: '<svg viewBox="0 0 16 16"><path d="M9 1.5L3.5 9h3.5L5.5 14.5 12.5 6.5H9L10.5 1.5z"/></svg>',
    full: '<svg viewBox="0 0 16 16"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4M2 2l4.5 4.5M14 2L9.5 6.5M14 14L9.5 9.5M2 14l4.5-4.5"/></svg>',
    side: '<svg viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1"/><path d="M8 3v10"/></svg>',
    boxes: '<svg viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="9" rx="1"/><path d="M4.5 6h7M4.5 8.5h5"/></svg>',
    fit: '<svg viewBox="0 0 16 16"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>',
    print: '<svg viewBox="0 0 16 16"><path d="M4 6V2h8v4M4 12H2.5V6h11v6H12"/><rect x="4" y="9.5" width="8" height="4.5"/></svg>',
    zin: '<svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14M5 7h4M7 5v4"/></svg>',
    zout: '<svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14M5 7h4"/></svg>',
    route: '<svg viewBox="0 0 16 16"><path d="M2 3h5v10h7"/><circle cx="2" cy="3" r="1.2"/><circle cx="14" cy="13" r="1.2"/></svg>',
    rot: '<svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5"/></svg>',
    close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    pal: '<svg viewBox="0 0 16 16"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>',
    del: '<svg viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5"/></svg>',
    undo: '<svg viewBox="0 0 16 16"><path d="M5 3L2 6l3 3M2 6h7.5a4 4 0 0 1 0 8H7"/></svg>',
    flipH: '<svg viewBox="0 0 16 16"><path d="M8 1.5v13M6 4L2 12h4zM10 4l4 8h-4z"/></svg>',
    flipV: '<svg viewBox="0 0 16 16"><path d="M1.5 8h13M4 6l8-4v4zM4 10l8 4v-4z"/></svg>',
    align: '<svg viewBox="0 0 16 16"><path d="M2 2v12M4 4.5h8M4 11.5h5"/><rect x="4" y="3" width="8" height="3"/><rect x="4" y="10" width="5" height="3"/></svg>',
    aLeft: '<svg viewBox="0 0 16 16"><path d="M2 2v12"/><rect x="4" y="3" width="9" height="3"/><rect x="4" y="10" width="5" height="3"/></svg>',
    aCenter: '<svg viewBox="0 0 16 16"><path d="M8 1v14"/><rect x="3" y="3" width="10" height="3"/><rect x="5" y="10" width="6" height="3"/></svg>',
    aRight: '<svg viewBox="0 0 16 16"><path d="M14 2v12"/><rect x="3" y="3" width="9" height="3"/><rect x="7" y="10" width="5" height="3"/></svg>',
    aTop: '<svg viewBox="0 0 16 16"><path d="M2 2h12"/><rect x="3" y="4" width="3" height="9"/><rect x="10" y="4" width="3" height="5"/></svg>',
    aMiddle: '<svg viewBox="0 0 16 16"><path d="M1 8h14"/><rect x="3" y="3" width="3" height="10"/><rect x="10" y="5" width="3" height="6"/></svg>',
    aBottom: '<svg viewBox="0 0 16 16"><path d="M2 14h12"/><rect x="3" y="3" width="3" height="9"/><rect x="10" y="7" width="3" height="5"/></svg>',
    dH: '<svg viewBox="0 0 16 16"><path d="M1.5 2v12M14.5 2v12"/><rect x="6" y="4" width="4" height="8"/></svg>',
    dV: '<svg viewBox="0 0 16 16"><path d="M2 1.5h12M2 14.5h12"/><rect x="4" y="6" width="8" height="4"/></svg>',
    checks: '<svg viewBox="0 0 16 16"><path d="M8 1.5l6.5 12h-13z"/><path d="M8 6v3.5M8 11.5v.5"/></svg>',
    macro: '<svg viewBox="0 0 16 16"><circle cx="4" cy="8" r="2.2"/><path d="M8.5 4.5l5 3.5-5 3.5z"/></svg>',
    layers: '<svg viewBox="0 0 16 16"><path d="M8 2l6 3-6 3-6-3z"/><path d="M2 8l6 3 6-3"/><path d="M2 11l6 3 6-3"/></svg>',
    topo: '<svg viewBox="0 0 16 16"><path d="M2 4h12M2 8h5M9 8h5M2 12h12"/><path d="M7 8h2" stroke-dasharray="1 1"/></svg>',
    redo: '<svg viewBox="0 0 16 16"><path d="M11 3l3 3-3 3M14 6H6.5a4 4 0 0 0 0 8H9"/></svg>',
};

const ALIGN_ITEMS = [
    ['left', 'aLeft', 'Align left'], ['center', 'aCenter', 'Align centres', 'Line up on the first element selected'], ['right', 'aRight', 'Align right'], null,
    ['top', 'aTop', 'Align top'], ['middle', 'aMiddle', 'Align middles', 'Line up on the first element selected'], ['bottom', 'aBottom', 'Align bottom'], null,
    ['h', 'dH', 'Distribute across'], ['v', 'dV', 'Distribute down'],
];

/** The Align menu under its toolbar button; each item is one undo step. */
function toggleAlignMenu(pane, view, btn) {
    let m = pane.el.querySelector('.sldv-menu');
    if (!m) {
        m = document.createElement('div');
        m.className = 'sldv-menu';
        m.innerHTML = ALIGN_ITEMS.map((it) => (it ? `<button data-how="${it[0]}"${it[3] ? ` title="${it[3]}"` : ''}>${ICON[it[1]]}${it[2]}</button>` : '<hr>')).join('');
        pane.el.appendChild(m);
        m.addEventListener('click', (ev) => {
            const b = ev.target.closest('button');
            if (!b) return;
            m.classList.remove('show');
            const how = b.getAttribute('data-how');
            const dist = how === 'h' || how === 'v';
            const n = dist ? view.distributeSelection(how) : view.alignSelection(how);
            pane.status.textContent = n < 0 ? (dist ? 'Select three or more elements to distribute' : 'Select two or more elements to align')
                : n ? `${dist ? 'Distributed' : 'Aligned'} ${n} element${n === 1 ? '' : 's'} (Ctrl+Z undoes it)` : 'Already in line';
            setTimeout(() => view.svg && view.svg.focus({ preventScroll: true }), 0);
        });
        document.addEventListener('pointerdown', (ev) => { if (!m.contains(ev.target) && !ev.target.closest('[data-cmd="align"]')) m.classList.remove('show'); }, true);
    }
    const show = !m.classList.contains('show');
    if (show) {
        const r = btn.getBoundingClientRect(), pr = pane.el.getBoundingClientRect();
        m.style.top = (r.bottom - pr.top + 2) + 'px';
        m.classList.add('show');
        // under the button, kept inside the pane
        m.style.left = Math.max(4, Math.min(r.left - pr.left, pr.width - m.offsetWidth - 4)) + 'px';
        return;
    }
    m.classList.remove('show');
}

/** Save the selection as one of your bays: asks for its name, then adds it to the palette. */
function saveBay(ui, view, pane) {
    const n = view.graph.getSelectionCount();
    if (!n) { pane.status.textContent = 'Select the elements and wires of a bay first, then click Save selection as a bay'; return; }
    const done = (name) => {
        name = String(name || '').trim();
        if (!name) return;
        import('./bays.js').then((m) => {
            const r = m.saveSelectionAsBay(view, name);
            if (!r.ok) { pane.status.textContent = r.reason; return; }
            pane.palette.refreshBays();
            pane.status.textContent = `Saved the bay "${name}": ${r.n} element${r.n === 1 ? '' : 's'}, ${r.wires} wire${r.wires === 1 ? '' : 's'} (kept in this browser)`;
        });
    };
    if (typeof window.FilenameDialog === 'function') {
        const dlg = new window.FilenameDialog(ui, 'My bay', 'Save', done, 'Bay name');
        ui.showDialog(dlg.container, 320, 90, true, true);
        dlg.init();
    } else {
        done(window.prompt('Bay name', 'My bay'));
    }
}

/** Ask for a name (the app's own small dialog when there is one). */
function askName(ui, title, start, verb, done) {
    const ok = (name) => { name = String(name || '').trim(); if (name) done(name); };
    if (typeof window.FilenameDialog === 'function') {
        const dlg = new window.FilenameDialog(ui, start, verb, ok, title);
        ui.showDialog(dlg.container, 320, 90, true, true);
        dlg.init();
    } else ok(window.prompt(title, start));
}

/** The network cells behind the selection (references stand for their network cells). */
function selectedNet(view) {
    const out = [];
    for (const c of view.graph.getSelectionCells()) {
        const n = subs.netCellOf(view.model, view.topLevel(c));
        if (n && !out.includes(n)) out.push(n);
    }
    return out;
}

/** Macros menu: record around the selected element, stop and save, run a saved macro on the selection, remove one. */
function toggleMacroMenu(ui, pane, view, btn) {
    let m = pane.el.querySelector('.sldv-menu.macros');
    const say = (t) => { setTimeout(() => { pane.status.textContent = t; }, 0); };   // after the selection's own status update
    const setRec = (rec) => { pane.recording = rec; btn.classList.toggle('rec', !!rec); };
    if (!m) {
        m = document.createElement('div');
        m.className = 'sldv-menu macros';
        pane.el.appendChild(m);
        m.addEventListener('click', (ev) => {
            const b = ev.target.closest('button');
            if (!b) return;
            m.classList.remove('show');
            const act = b.getAttribute('data-act'), name = b.getAttribute('data-name');
            if (act === 'record') {
                if (view.subOnly('Record macros')) return;
                const sel = view.graph.getSelectionCells().map((c) => view.topLevel(c)).filter((c) => c && view.model.isVertex(c) && /shapeELXXX=/.test(String(c.style || '')));
                if (sel.length !== 1) { say('Select one element to record around (a bus, a transformer ...), then Record'); return; }
                setRec(macros.startRecording(view, sel[0]));
                say(`Recording around ${sel[0].value && sel[0].value.getAttribute ? (sel[0].value.getAttribute('name') || pane.recording.type) : pane.recording.type}: add elements, wire them, change data; then Macros › Stop and save`);
            } else if (act === 'stop' && pane.recording) {
                const rec = pane.recording;
                askName(ui, 'Macro name', 'My macro', 'Save', (nm) => {
                    const r = macros.stopRecording(view, rec, nm);
                    setRec(null);
                    if (!r.ok) { say(r.reason); return; }
                    const mm = r.macro;
                    say(`Saved the macro "${nm}" for ${mm.type}: ${mm.n} element${mm.n === 1 ? '' : 's'} and ${mm.wires} wire${mm.wires === 1 ? '' : 's'} added, ${mm.sets.length} data change${mm.sets.length === 1 ? '' : 's'}`
                        + (r.outside ? ` (${r.outside} change${r.outside === 1 ? '' : 's'} outside the anchor's bay left out)` : '') + ' (kept in this browser)');
                });
            } else if (act === 'cancel') {
                setRec(null);
                say('Recording cancelled; your edits stay as they are (Ctrl+Z undoes them)');
            } else if (act === 'run') {
                if (view.subOnly('Run macros')) return;
                const mac = macros.listMacros().find((x) => x.name === name);
                if (!mac) return;
                const r = macros.runMacro(view, mac);
                say(r.ok ? `Ran "${name}" on ${r.targets} ${mac.type}${r.targets === 1 ? '' : 's'}: ${r.placed} element${r.placed === 1 ? '' : 's'} added, ${r.changed} value${r.changed === 1 ? '' : 's'} set (one undo step)` : r.reason);
            } else if (act === 'remove') {
                macros.removeMacro(name);
                say(`Removed the macro "${name}"`);
            }
            setTimeout(() => view.svg && view.svg.focus({ preventScroll: true }), 0);
        });
        document.addEventListener('pointerdown', (ev) => { if (!m.contains(ev.target) && !ev.target.closest('[data-cmd="macros"]')) m.classList.remove('show'); }, true);
    }
    if (m.classList.contains('show')) { m.classList.remove('show'); return; }
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const list = macros.listMacros();
    let h = '<div class="hd">Macros</div>';
    h += pane.recording
        ? '<button data-act="stop"><span class="tick">■</span>Stop and save…</button><button data-act="cancel"><span class="tick"></span>Cancel recording</button>'
        : '<button data-act="record"><span class="tick" style="color:#cf222e">●</span>Record around the selected element</button>';
    if (list.length) {
        h += '<hr><div class="hd">Run on the selection</div>' + list.map((x) => `<div style="display:flex"><button data-act="run" data-name="${esc(x.name)}" title="${esc(`For ${x.type}: adds ${x.n} element(s), ${x.wires} wire(s); ${x.sets.length} data change(s)`)}"><span class="tick"></span>${esc(x.name)} <span style="color:#57606a">(${esc(x.type)})</span></button>`
            + `<button data-act="remove" data-name="${esc(x.name)}" title="Remove this macro" style="width:auto;color:#57606a">✕</button></div>`).join('');
    }
    m.innerHTML = h;
    const r = btn.getBoundingClientRect(), pr = pane.el.getBoundingClientRect();
    m.style.top = (r.bottom - pr.top + 2) + 'px';
    m.classList.add('show');
    m.style.left = Math.max(4, Math.min(r.left - pr.left, pr.width - m.offsetWidth - 4)) + 'px';
}

/** Diagrams menu: switch diagram, make one from the selection, show the selection in one, rename, delete. */
function toggleDiagramMenu(ui, pane, view, btn) {
    let m = pane.el.querySelector('.sldv-menu.diags');
    if (!m) {
        m = document.createElement('div');
        m.className = 'sldv-menu diags';
        pane.el.appendChild(m);
        m.addEventListener('click', (ev) => {
            const b = ev.target.closest('button');
            if (!b) return;
            m.classList.remove('show');
            const model = view.model, act = b.getAttribute('data-act'), i = +b.getAttribute('data-i');
            const layer = subs.listDiagrams(model)[i];
            const say = (t) => { pane.status.textContent = t; };
            if (act === 'open') view.setSource(layer ? new subs.SubDiagramSource(view.graph, layer) : null);
            else if (act === 'new') {
                const net = selectedNet(view);
                if (!net.length) { say('Select the elements to show in the new diagram first (wires between them come along)'); return; }
                askName(ui, 'Diagram name', 'Diagram ' + (subs.listDiagrams(model).length + 2), 'Create', (name) => {
                    const l = subs.createDiagram(model, name, net);
                    if (!l) { say('Nothing to show: select elements, not only wires or result boxes'); return; }
                    view.setSource(new subs.SubDiagramSource(view.graph, l));
                    say(`New diagram "${name}" with ${(model.getChildren(l) || []).length} elements: arrange it freely, the network is the same (Ctrl+Z removes it)`);
                });
            } else if (act === 'add') {
                const n = subs.addToDiagram(model, layer, selectedNet(view));
                say(n ? `Added ${n} element${n === 1 ? '' : 's'} to "${subs.diagramName(layer)}"` : `Already all in "${subs.diagramName(layer)}" (or nothing placeable selected)`);
            } else if (act === 'rename' && view.source.sub) {
                askName(ui, 'Diagram name', view.source.name, 'Rename', (name) => {
                    subs.renameDiagram(model, view.source.layer, name);
                    view.setSource(new subs.SubDiagramSource(view.graph, view.source.layer));
                });
            } else if (act === 'delete' && view.source.sub) {
                const name = view.source.name;
                subs.deleteDiagram(model, view.source.layer);
                say(`Deleted the diagram "${name}"; the network is unchanged (Ctrl+Z brings it back)`);
            }
            setTimeout(() => view.svg && view.svg.focus({ preventScroll: true }), 0);
        });
        document.addEventListener('pointerdown', (ev) => { if (!m.contains(ev.target) && !ev.target.closest('[data-cmd="diagrams"]')) m.classList.remove('show'); }, true);
    }
    if (m.classList.contains('show')) { m.classList.remove('show'); return; }
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const list = subs.listDiagrams(view.model);
    const cur = view.source.sub ? view.source.layer : null;
    const tick = (on) => `<span class="tick">${on ? '✓' : ''}</span>`;
    let h = '<div class="hd">Diagrams</div>'
        + `<button data-act="open" data-i="-1">${tick(!cur)}Diagram 1 <span style="color:#57606a">(the network)</span></button>`
        + list.map((l, i) => `<button data-act="open" data-i="${i}">${tick(l === cur)}${esc(subs.diagramName(l))} <span style="color:#57606a">(${(view.model.getChildren(l) || []).filter((c) => subs.refId(c)).length})</span></button>`).join('')
        + '<hr><button data-act="new"><span class="tick"></span>New diagram from the selection…</button>';
    const others = list.filter((l) => l !== cur);
    if (others.length) h += others.map((l) => `<button data-act="add" data-i="${list.indexOf(l)}"><span class="tick"></span>Show the selection in "${esc(subs.diagramName(l))}"</button>`).join('');
    if (cur) h += '<hr><button data-act="rename"><span class="tick"></span>Rename this diagram…</button>'
        + '<button data-act="delete"><span class="tick"></span>Delete this diagram (not the network)</button>';
    m.innerHTML = h;
    const r = btn.getBoundingClientRect(), pr = pane.el.getBoundingClientRect();
    m.style.top = (r.bottom - pr.top + 2) + 'px';
    m.classList.add('show');
    m.style.left = Math.max(4, Math.min(r.left - pr.left, pr.width - m.offsetWidth - 4)) + 'px';
}

const STORE_TOPO = 'electrisim.sldView.topo';

/** Topology colouring: the mode is remembered in this browser; a legend sits in the view's corner. */
function setupTopo(pane, view) {
    const legend = document.createElement('div');
    legend.className = 'sldv-legend';
    legend.hidden = true;
    pane.host.appendChild(legend);
    import('./topology.js').then((m) => {
        pane.topoModes = m.MODES;
        view.onTopo = (t) => {
            const btn = pane.el.querySelector('[data-cmd="topo"]');
            if (btn) btn.classList.toggle('on', !!t);
            if (!t || !t.legend.length) { legend.hidden = true; return; }
            legend.hidden = false;
            legend.innerHTML = m.legendHtml((m.MODES.find((x) => x[0] === t.mode) || [])[1] || '', t.legend);
        };
        let mode = 'off';
        try { mode = localStorage.getItem(STORE_TOPO) || 'off'; } catch (e) { /* private mode */ }
        view.topoMode = mode;
        view.paintTopo();
    });
}

function toggleTopoMenu(pane, view, btn) {
    let m = pane.el.querySelector('.sldv-menu.topo');
    if (!m) {
        m = document.createElement('div');
        m.className = 'sldv-menu topo';
        pane.el.appendChild(m);
        m.addEventListener('click', (ev) => {
            const b = ev.target.closest('button');
            if (!b) return;
            m.classList.remove('show');
            view.topoMode = b.getAttribute('data-mode');
            try { localStorage.setItem(STORE_TOPO, view.topoMode); } catch (e) { /* private mode */ }
            view.paintTopo();
            setTimeout(() => view.svg && view.svg.focus({ preventScroll: true }), 0);
        });
        document.addEventListener('pointerdown', (ev) => { if (!m.contains(ev.target) && !ev.target.closest('[data-cmd="topo"]')) m.classList.remove('show'); }, true);
    }
    const show = !m.classList.contains('show');
    if (!show) { m.classList.remove('show'); return; }
    const cur = view.topoMode || 'off';
    m.innerHTML = '<div class="hd">Colour by</div>' + (pane.topoModes || []).map(([k, label]) =>
        `<button data-mode="${k}"><span class="tick">${k === cur ? '✓' : ''}</span>${label}</button>`).join('');
    const r = btn.getBoundingClientRect(), pr = pane.el.getBoundingClientRect();
    m.style.top = (r.bottom - pr.top + 2) + 'px';
    m.classList.add('show');
    m.style.left = Math.max(4, Math.min(r.left - pr.left, pr.width - m.offsetWidth - 4)) + 'px';
}

/**
 * Connectivity checks, run again a moment after each change to the model: a marker on each element
 * concerned, a count on the toolbar button and a list that finds each one.
 */
function setupChecks(pane, view, ui) {
    let issues = [];
    let mod = null;
    let timer = 0;
    let listOn = false;
    let current = -1;
    const badge = pane.el.querySelector('[data-cmd="checks"] .sldv-badge');
    const list = document.createElement('div');
    list.className = 'sldv-checklist';
    pane.host.appendChild(list);
    import('./checks.js').then((m) => { mod = m; run(); }).catch((e) => console.error('SLD view: checks not available', e));

    function run() {
        timer = 0;
        if (!mod || !pane || pane.view !== view) return;
        try { issues = mod.runChecks(view); } catch (e) { console.error('SLD view: checks failed', e); issues = []; }
        current = -1;
        redrawMarkers();
        const err = issues.filter((i) => i.level === 'error').length;
        badge.hidden = false;
        badge.className = 'sldv-badge' + (err ? ' error' : issues.length ? '' : ' ok');
        badge.textContent = issues.length ? String(issues.length > 99 ? '99+' : issues.length) : '✓';
        if (listOn) renderList();
    }
    function redrawMarkers() { if (mod) mod.drawCheckMarkers(view, issues, view.checkLayer); }
    function renderList() {
        const err = issues.filter((i) => i.level === 'error').length;
        const fixable = issues.filter((i) => i.fix).length;
        const head = `<header>Checks<span>${issues.length ? `${err} error${err === 1 ? '' : 's'}, ${issues.length - err} warning${issues.length - err === 1 ? '' : 's'}` : 'none'}</span>`
            + (fixable > 1 ? `<button class="fix-all" title="Fix all ${fixable} (one undo step)">Spread all</button>` : '')
            + `<button class="close" title="Close">✕</button></header>`;
        list.innerHTML = head + (issues.length
            ? issues.map((it, i) => `<div class="row${i === current ? ' on' : ''}" data-i="${i}"><span class="dot ${it.level}"></span><span>${escHtml(it.text)}</span>`
                + (it.fix ? `<button class="fix" data-fix="${i}" title="Fix it (one undo step)">${escHtml(it.fix.label)}</button>` : '') + '</div>').join('')
            : '<div class="empty">No connectivity problems found.</div>');
    }
    function show(i) {
        const it = issues[i];
        if (!it) return;
        current = i;
        const graph = ui.editor.graph;
        const cells = it.cells.filter((c) => graph.getModel().contains(c));
        if (cells.length) { graph.setSelectionCells(cells); view.reveal(cells[0]); }
        if (listOn) renderList();
    }
    function toggleList(force) {
        listOn = force === undefined ? !listOn : force;
        list.classList.toggle('show', listOn);
        pane.el.querySelector('[data-cmd="checks"]').classList.toggle('on', listOn);
        if (listOn) renderList();
    }
    list.addEventListener('click', (ev) => {
        if (ev.target.closest('header button.fix-all')) {
            // every fix in one undo step; each looks at the diagram again before it moves anything
            const model = ui.editor.graph.getModel();
            let failed = 0;
            model.beginUpdate();
            try { for (const it of issues) if (it.fix && it.fix.run(view) === false) failed++; } finally { model.endUpdate(); }
            list.querySelectorAll('button.fix, button.fix-all').forEach((b) => { b.disabled = true; });
            if (!timer) timer = setTimeout(run, 300);
            if (failed) setTimeout(() => { pane.status.textContent = `${failed} could not move: no free spot on the bus (make it longer, then try again)`; }, 400);
            return;
        }
        if (ev.target.closest('header button.close')) { toggleList(false); return; }
        const fb = ev.target.closest('button.fix');
        if (fb) {
            const it = issues[+fb.getAttribute('data-fix')];
            if (it && it.fix) {
                const ok = it.fix.run(view) !== false;
                list.querySelectorAll('button.fix').forEach((b) => { b.disabled = true; });   // until the list is checked again
                if (!timer) timer = setTimeout(run, 300);
                if (!ok) setTimeout(() => { pane.status.textContent = 'No free spot on the bus for it: make the bus longer, then try again'; }, 400);
            }
            return;
        }
        const row = ev.target.closest('.row');
        if (row) show(+row.getAttribute('data-i'));
    });
    // A marker opens the list at its problem.
    view.svg.addEventListener('pointerdown', (ev) => {
        const mk = ev.target.closest && ev.target.closest('.sldv-check');
        if (!mk) return;
        ev.stopPropagation();
        ev.preventDefault();
        const id = mk.getAttribute('data-id');
        const i = issues.findIndex((it) => it.cells.some((c) => c.id === id));
        toggleList(true);
        show(i);
    }, true);
    const onChange = () => { if (!timer) timer = setTimeout(run, 300); };
    const model = ui.editor.graph.getModel();
    model.addListener(mxEvent.CHANGE, onChange);
    pane.unhookChecks = () => { model.removeListener(onChange); if (timer) clearTimeout(timer); };
    return { redrawMarkers, toggleList, run: () => run() };
}

function escHtml(s) {
    return String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}

/** A toolbar button face: the main toolbar's icon and label (electrisim/studyMenu.js), else the label. */
function appFace(glyph, family, label) {
    return typeof window.electrisimToolbarFace === 'function' ? window.electrisimToolbarFace(glyph, family, label) : label;
}

/**
 * Pop up one of the app's own menus (Simulate is 'insert', Site is 'electrisimSite') under a button:
 * the same entries, windows and study code as the main toolbar, the way Toolbar.addMenuHandler shows them.
 */
/** Short circuit at the buses selected in the view (or the buses of the selected items). */
async function faultOnSelection(ui, pane) {
    const { getSelectedDiagramBusbars } = await import('../utils/scFaultBuses.js');
    const buses = getSelectedDiagramBusbars(ui.editor.graph);
    if (!buses.length) {
        pane.status.textContent = 'Select one or more buses for the fault, then press the fault button';
        return;
    }
    const a = ui.actions.get('shortCircuitCalculation');
    if (!a) return;
    window.__electrisimScFaultOnSelection = true;
    pane.status.textContent = `Short circuit at ${buses.length === 1 ? buses[0].label : buses.length + ' buses'}`;
    try { await a.funct(); } finally { setTimeout(() => { window.__electrisimScFaultOnSelection = false; }, 2000); }
}

function showAppMenu(ui, name, btn, ev) {
    const m = ui.menus && ui.menus.get(name);
    if (!m) return;
    ui.editor.graph.popupMenuHandler.hideMenu();
    if (ui.currentMenu) ui.hideCurrentMenu();
    const menu = new mxPopupMenu((menuObj, parent) => m.funct(menuObj, parent));
    menu.div.className += ' geToolbarMenu';
    menu.showDisabled = true;
    menu.labels = true;
    menu.autoExpand = true;
    const off = mxUtils.getOffset(btn);
    menu.popup(off.x, off.y + btn.offsetHeight, null, ev);
    ui.setCurrentMenu(menu, btn);
    menu.hideMenu = function () {
        mxPopupMenu.prototype.hideMenu.apply(menu, arguments);
        ui.resetCurrentMenu();
        menu.destroy();
    };
    // keep the menu on screen when the button is near the right edge
    const r = menu.div.getBoundingClientRect();
    if (r.right > window.innerWidth - 4) menu.div.style.left = Math.max(4, window.innerWidth - r.width - 4) + 'px';
}

function editorUi() {
    return window.App && window.App._editorUi;
}

function px(v) {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
}

/** Lay the pane out beside the diagram area (called after every draw.io layout pass). */
function layout(ui) {
    if (!pane) return;
    const dc = ui.diagramContainer;
    const baseRight = px(dc.style.right) - (pane.appliedWidth || 0);
    if (pane.full) {
        // Over the whole drawing area: the old canvas keeps its own size underneath.
        dc.style.right = baseRight + 'px';
        if (ui.tabContainer) ui.tabContainer.style.right = dc.style.right;
        pane.appliedWidth = 0;
        const tb = ui.toolbarContainer;
        let top = dc.style.top || dc.offsetTop + 'px';
        if (tb && tb.style.top) { top = tb.style.top; tb.style.display = 'none'; }   // the pane's bar replaces the old row
        Object.assign(pane.el.style, {
            top,
            bottom: dc.style.bottom || '0px',         // the page tabs stay in view below
            left: '0px', right: '0px', width: 'auto', height: '',
        });
        ui.editor.graph.sizeDidChange();
        if (window.electrisimCopilotPlace) window.electrisimCopilotPlace();   // Copilot sits below the bar
        return;
    }
    pane.el.style.left = '';
    if (showOldToolbar(ui) && window.electrisimCopilotPlace) window.electrisimCopilotPlace();
    const total = (dc.parentNode || document.body).clientWidth;
    const maxW = Math.max(PANE_MIN, total - baseRight - px(dc.style.left) - 200);
    pane.width = Math.min(Math.max(pane.width, PANE_MIN), maxW);
    dc.style.right = (baseRight + pane.width) + 'px';
    if (ui.tabContainer) ui.tabContainer.style.right = dc.style.right;
    pane.appliedWidth = pane.width;
    Object.assign(pane.el.style, {
        top: dc.style.top || dc.offsetTop + 'px',
        bottom: ui.tabContainer && ui.tabContainer.style.bottom ? (px(ui.tabContainer.style.bottom)) + 'px' : (dc.style.bottom || '0px'),
        right: baseRight + 'px',
        width: pane.width + 'px',
    });
    if (dc.style.height && !dc.style.bottom) pane.el.style.height = dc.style.height;
    ui.editor.graph.sizeDidChange();
}

/** Bring back the old toolbar row hidden by full-window mode. */
function showOldToolbar(ui) {
    if (ui.toolbarContainer && ui.toolbarContainer.style.display === 'none') { ui.toolbarContainer.style.display = ''; return true; }
    return false;
}

function hookRefresh(ui) {
    if (ui._sldvRefreshHooked) return;
    ui._sldvRefreshHooked = true;
    const base = ui.refresh;
    ui.refresh = function () {
        if (pane) pane.appliedWidth = 0;   // draw.io recomputes the right edge from scratch
        const r = base.apply(this, arguments);
        layout(ui);
        return r;
    };
}

function status(view) {
    if (!pane || !view) return;
    const els = [...view.nodes.values()].filter((n) => n.item.kind === 'element').length;
    const wires = view.nodes.size - els;
    pane.status.textContent = `${pane.sourceName} · ${els} elements, ${wires} wires · zoom ${Math.round(view.scale * 100)}%`
        + ` · drawn in ${Math.round(view.lastBuildMs || 0)} ms`
        + (view.selected.size ? ` · ${view.selected.size} selected` : '')
        + (view.armed ? ` · click to place ${view.armed.title} (Esc cancels, Shift keeps it)` : ' · drag a terminal to connect; drag empty space to select, Space+drag to pan');
}

export async function openSldView() {
    const ui = editorUi();
    if (!ui) return null;
    if (pane) return pane.view;
    if (!document.getElementById('sldv-css')) {
        const s = document.createElement('style');
        s.id = 'sldv-css';
        s.textContent = CSS + LAYERS_CSS;
        document.head.appendChild(s);
    }
    const el = document.createElement('div');
    el.className = 'sldv-pane';
    el.innerHTML = '<div class="sldv-split" title="Drag to resize"></div>'
        + '<div class="sldv-bar">'
        + `<button data-cmd="pal" class="on" title="Show or hide the palette: drag an element onto the view, or click it and then click where it goes">${ICON.pal}</button>`
        + '<span class="sldv-title">New SLD view<small>same model</small></span>'
        + `<button data-cmd="simulate" class="app sim" title="Simulate: run a study (load flow, short circuit, dynamics, ...). Results show in both views.">${appFace('steady', 'steady', 'Simulate')}</button>`
        + `<button data-cmd="site" class="app site" title="Site: operating state, design check and protection settings from an mgtwin Site">${appFace('site', 'site', 'Site')}</button>`
        + (window.electrisimCopilotToggle ? `<button data-cmd="copilot" class="app copilot sldv-full-only" title="Copilot: ask about Electrisim and your diagram (F1)">Copilot</button>` : '')
        + '<span class="sep"></span>'
        + '<input class="sldv-find" type="search" placeholder="Find element" title="Find an element by name and centre it">'
        + `<button data-cmd="fit" title="Fit to window (F, or double-click the background)">${ICON.fit}</button>`
        + `<button data-cmd="print" title="Print / export: the drawing on an A4-A0 sheet with a title block, to print, PDF or SVG (Ctrl+P)">${ICON.print}</button>`
        + `<button data-cmd="zin" title="Zoom in (+)">${ICON.zin}</button>`
        + `<button data-cmd="zout" title="Zoom out (-)">${ICON.zout}</button>`
        + `<button data-cmd="rot" title="Rotate selection 90° (R; Shift+R the other way)">${ICON.rot}</button>`
        + `<button data-cmd="flipH" title="Flip the selected symbols left to right (H)">${ICON.flipH}</button>`
        + `<button data-cmd="flipV" title="Flip the selected symbols top to bottom (V)">${ICON.flipV}</button>`
        + `<button data-cmd="align" title="Align or distribute the selected elements">${ICON.align}</button>`
        + `<button data-cmd="route" title="Route wires square around symbols: the selected wires, or the wires of the selected elements, or all wires when nothing is selected (one undo step)">${ICON.route}</button>`
        + `<button data-cmd="fault" title="Short circuit at the selected buses: opens Short Circuit on User Selection with them ticked">${ICON.fault}</button>`
        + `<button data-cmd="boxes" title="Show or hide the result boxes (the same as View › Result Boxes; saved with the page)">${ICON.boxes}</button>`
        + `<button data-cmd="layers" title="Layers: show, hide or lock them, choose where new elements go, move the selection (saved with the drawing)">${ICON.layers}</button>`
        + `<button data-cmd="macros" title="Macros: record edits around a selected element (elements you add, data you change on it and its bay), then run them on other elements of that type">${ICON.macro}</button>`
        + `<button data-cmd="diagrams" class="diag" title="Diagrams: Diagram 1 is the network as drawn; further diagrams show parts of the same network (a substation, a feeder) with their own layout. Edits to data show in every diagram.">Diagram 1</button>`
        + `<button data-cmd="symset" class="sym-set" title="Symbols: IEC 60617 or ANSI / IEEE 315 (drawing only; saved with the drawing, one undo step)">IEC</button>`
        + `<button data-cmd="topo" title="Colour by: voltage level, island, or energised / de-energised, worked out from the connections">${ICON.topo}</button>`
        + `<button data-cmd="checks" title="Connectivity checks: unconnected elements, islands with no source, lines between buses of different voltage">${ICON.checks}<span class="sldv-badge" hidden></span></button>`
        + `<button data-cmd="del" title="Delete the selection with its wires (Delete)">${ICON.del}</button>`
        + `<button data-cmd="undo" title="Undo (Ctrl+Z)">${ICON.undo}</button>`
        + `<button data-cmd="redo" title="Redo (Ctrl+Y)">${ICON.redo}</button>`
        + `<button data-cmd="full" class="sldv-side-only" title="Full window: the new editor over the whole drawing area (the old canvas stays loaded underneath)">${ICON.full}</button>`
        + `<button data-cmd="side" class="sldv-full-only" title="Side by side: show the old canvas again, with this view beside it">${ICON.side}</button>`
        + `<button data-cmd="close" title="Close the new view and go back to the old canvas">${ICON.close}</button></div>`
        + '<div class="sldv-body"><div class="sldv-host"></div></div><div class="sldv-status">Loading...</div>';
    ui.diagramContainer.parentNode.appendChild(el);
    pane = {
        el,
        host: el.querySelector('.sldv-host'),
        status: el.querySelector('.sldv-status'),
        width: parseInt(localStorage.getItem(STORE_W), 10) || Math.max(PANE_MIN, Math.round(ui.diagramContainer.clientWidth * 0.45)),
        appliedWidth: 0,
        full: false,
        view: null,
        sourceName: 'Diagram 1',
    };
    hookRefresh(ui);
    layout(ui);

    const { SldView } = await import('./sldView.js');
    const view = new SldView(pane.host, ui);
    pane.view = view;
    view.onArmChangeStatus = () => status(view);
    try {
        const { buildPalette } = await import('./palette.js');
        pane.palette = buildPalette(el.querySelector('.sldv-body'), {
            onDragStart: (entry, ev, href) => view.startPaletteDrag(entry, ev, href),
            onArm: (entry) => view.arm(entry),
            onSaveBay: () => saveBay(ui, view, pane),
            onRemoveBay: (name) => import('./bays.js').then((m) => { m.removeUserBay(name); pane.palette.refreshBays(); pane.status.textContent = `Removed the bay "${name}"`; }),
        });
        el.querySelector('.sldv-body').insertBefore(pane.palette.el, pane.host);
        view.onArmChange = (entry) => { if (!entry) pane.palette.disarm(); status(view); };
        pane.palette.setSymbolSet(view.symbolSet);
        setTimeout(() => view.cull(), 0);
    } catch (e) {
        console.error('SLD view: palette not available', e);
    }
    pane.sourceName = view.source.name;
    const showSet = (set) => {
        const sb = el.querySelector('[data-cmd="symset"]');
        if (sb) { sb.textContent = set === 'ansi' ? 'ANSI' : 'IEC'; sb.classList.toggle('on', set === 'ansi'); }
        if (pane.palette) pane.palette.setSymbolSet(set);
    };
    view.onSymbolSet = showSet;
    view.onNotice = (msg) => { pane.status.textContent = msg; };
    view.onSourceChange = (src) => {
        pane.sourceName = src.name;
        const db = el.querySelector('[data-cmd="diagrams"]');
        if (db) { db.textContent = src.name; db.classList.toggle('on', !!src.sub); }
        if (pane.checksApi) pane.checksApi.run();   // the drawing checks belong to the diagram shown
        status(view);
    };
    showSet(view.symbolSet);
    const checks = setupChecks(pane, view, ui);
    pane.checksApi = checks;
    setupTopo(pane, view);
    const layersPanel = setupLayers(pane, view, ui);
    const flow = attachFlowResults(view);
    pane.flow = flow;
    // the Result boxes button follows View › Result Boxes, whichever side changes it
    const syncBoxes = () => {
        const a = ui.actions.get('resultBoxes');
        const btn = pane.el.querySelector('[data-cmd="boxes"]');
        if (btn) { btn.hidden = !a; if (a) btn.classList.toggle('on', !!a.isSelected()); }
    };
    syncBoxes();
    const onBoxModel = () => setTimeout(syncBoxes, 0);       // undo, redo, the View menu
    ui.editor.graph.getModel().addListener(mxEvent.CHANGE, onBoxModel);
    pane.unhookBoxes = () => ui.editor.graph.getModel().removeListener(onBoxModel);
    view.onViewChange = () => { status(view); checks.redrawMarkers(); flow.redraw(); syncBoxes(); };
    const sel = () => setTimeout(() => status(view), 0);
    ui.editor.graph.getSelectionModel().addListener(mxEvent.CHANGE, sel);
    pane.unhookSel = () => ui.editor.graph.getSelectionModel().removeListener(sel);
    status(view);

    el.querySelector('.sldv-bar').addEventListener('click', (ev) => {
        const b = ev.target.closest('button');
        if (!b) return;
        const cmd = b.getAttribute('data-cmd');
        // Keys (Ctrl+Z, Delete, R ...) go to the view, not to the button just clicked.
        if (cmd !== 'close' && cmd !== 'simulate' && cmd !== 'site' && cmd !== 'print') setTimeout(() => view.svg && view.svg.focus({ preventScroll: true }), 0);
        if (cmd === 'fit') view.fit();
        else if (cmd === 'print') openSheet(ui, view);
        else if (cmd === 'zin') view.zoom(1.25);
        else if (cmd === 'zout') view.zoom(0.8);
        else if (cmd === 'rot') view.rotateSelection(90);
        else if (cmd === 'del') view.deleteSelection();
        else if (cmd === 'flipH' || cmd === 'flipV') {
            const n = view.flipSelection(cmd === 'flipH' ? 'h' : 'v');
            pane.status.textContent = n ? `Flipped ${n} symbol${n === 1 ? '' : 's'}` : 'Select symbols to flip (bus bars do not flip)';
        }
        else if (cmd === 'align') toggleAlignMenu(pane, view, b);
        else if (cmd === 'checks') { layersPanel.toggle(false); checks.toggleList(); }
        else if (cmd === 'layers') { checks.toggleList(false); layersPanel.toggle(); }
        else if (cmd === 'topo') toggleTopoMenu(pane, view, b);
        else if (cmd === 'diagrams') toggleDiagramMenu(ui, pane, view, b);
        else if (cmd === 'macros') toggleMacroMenu(ui, pane, view, b);
        else if (cmd === 'symset') {
            const next = view.symbolSet === 'ansi' ? 'iec' : 'ansi';
            const model = ui.editor.graph.getModel();
            model.beginUpdate();
            try { writeSymbolSet(model, next); } finally { model.endUpdate(); }
            pane.status.textContent = `Symbols: ${next === 'ansi' ? 'ANSI / IEEE 315' : 'IEC 60617'} (Ctrl+Z goes back)`;
        }
        else if (cmd === 'fault') faultOnSelection(ui, pane);
        else if (cmd === 'full' || cmd === 'side') setFull(cmd === 'full');
        else if (cmd === 'copilot' && window.electrisimCopilotToggle) window.electrisimCopilotToggle();
        else if (cmd === 'boxes') {
            const a = ui.actions.get('resultBoxes');
            if (a) { a.funct(); syncBoxes(); pane.status.textContent = a.isSelected() ? 'Result boxes shown' : 'Result boxes hidden'; }
        }
        else if (cmd === 'simulate') showAppMenu(ui, 'insert', b, ev);
        else if (cmd === 'site') showAppMenu(ui, 'electrisimSite', b, ev);
        else if (cmd === 'route') { const n = view.routeSelection(); pane.status.textContent = n ? `Routed ${n} wire${n === 1 ? '' : 's'} (Ctrl+Z undoes it)` : 'No wires to route'; }
        else if (cmd === 'undo') ui.actions.get('undo').funct();
        else if (cmd === 'redo') ui.actions.get('redo').funct();
        else if (cmd === 'pal' && pane.palette) { pane.palette.toggle(); b.classList.toggle('on'); }
        else if (cmd === 'close') closeSldView();
    });
    view.svg.addEventListener('keydown', (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
            ev.preventDefault();
            ev.stopPropagation();
            const f = el.querySelector('.sldv-find');
            f.focus();
            f.select();
        }
    });
    el.querySelector('.sldv-find').addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter') return;
        const q = ev.target.value.trim().toLowerCase();
        if (!q) return;
        const graph = ui.editor.graph;
        const model = graph.getModel();
        let hit = null;
        for (const c of Object.values(model.cells)) {
            if (!c || !model.isVertex(c) || !/shapeELXXX=/.test(String(c.style || ''))) continue;
            const name = c.value && c.value.getAttribute ? (c.value.getAttribute('name') || c.value.getAttribute('label') || '') : String(c.value || '');
            let label = '';
            for (const ch of model.getChildren(c) || []) if (!/shapeELXXX=/.test(String(ch.style || ''))) label += ' ' + graph.convertValueToString(ch);
            if ((name + ' ' + label).toLowerCase().includes(q)) { hit = c; break; }
        }
        if (hit) { graph.setSelectionCell(hit); view.reveal(hit); ev.target.style.borderColor = ''; }
        else ev.target.style.borderColor = '#cf222e';
    });

    const split = el.querySelector('.sldv-split');
    split.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        split.setPointerCapture(ev.pointerId);
        split.classList.add('drag');
        const x0 = ev.clientX, w0 = pane.width;
        const move = (e) => { pane.width = w0 + (x0 - e.clientX); layout(ui); };
        const up = () => {
            split.classList.remove('drag');
            split.removeEventListener('pointermove', move);
            split.removeEventListener('pointerup', up);
            localStorage.setItem(STORE_W, String(Math.round(pane.width)));
            view.cull();
        };
        split.addEventListener('pointermove', move);
        split.addEventListener('pointerup', up);
    });
    // A new file swaps the model's root: draw it again and fit.
    const onRoot = (sender, evt) => {
        const ch = evt.getProperty('edit')?.changes || [];
        if (ch.some((c) => c instanceof mxRootChange)) setTimeout(() => view.fit(), 50);
    };
    ui.editor.graph.getModel().addListener(mxEvent.CHANGE, onRoot);
    pane.unhookRoot = () => ui.editor.graph.getModel().removeListener(onRoot);
    return view;
}

/** The Print / export dialog for the new view (sheet.js loads on first use). */
async function openSheet(ui, view) {
    const m = await import('./sheet.js');
    if (!document.getElementById('sldv-sheet-css')) {
        const st = document.createElement('style');
        st.id = 'sldv-sheet-css';
        st.textContent = m.SHEET_CSS;
        document.head.appendChild(st);
    }
    m.openSheetDialog(view, ui);
}

/** Full window (true) or side by side (false); remembered in this browser. */
export async function setFull(on) {
    const ui = editorUi();
    if (!ui) return;
    if (!pane) await openSldView();
    if (!pane) return;
    pane.full = !!on;
    pane.el.classList.toggle('full', pane.full);
    saveFull(pane.full);
    if (pane.full) installEditorMenus(ui, () => pane);   // stay the outermost View/Edit/Arrange wrapper
    layout(ui);
    if (pane.full) pauseCanvas(ui.editor.graph);         // hidden under the editor: keep positions, stop drawing
    else resumeCanvas(ui.editor.graph);
    const v = pane.view;
    if (v) setTimeout(() => { if (pane && pane.view === v) { v.fit(); v.svg.focus({ preventScroll: true }); } }, 200);
}

export function isSldFull() {
    return !!(pane && pane.full);
}

export function closeSldView() {
    const ui = editorUi();
    if (!pane || !ui) return;
    if (pane.full) saveFull(false);       // closing is the way back to the old canvas
    const shown = showOldToolbar(ui);
    if (pane.view) pane.view.destroy();
    if (pane.unhookSel) pane.unhookSel();
    if (pane.unhookRoot) pane.unhookRoot();
    if (pane.unhookChecks) pane.unhookChecks();
    if (pane.flow) pane.flow.destroy();
    if (pane.unhookBoxes) pane.unhookBoxes();
    const dc = ui.diagramContainer;
    dc.style.right = (px(dc.style.right) - pane.appliedWidth) + 'px';
    if (ui.tabContainer) ui.tabContainer.style.right = dc.style.right;
    pane.el.remove();
    pane = null;
    resumeCanvas(ui.editor.graph);
    ui.editor.graph.sizeDidChange();
    if (shown && window.electrisimCopilotPlace) window.electrisimCopilotPlace();
}

export function isSldViewOpen() {
    return !!pane;
}

function install() {
    const ui = editorUi();
    if (!ui || !ui.actions || !ui.menus) { setTimeout(install, 200); return; }
    if (ui.actions.get('sldNewView')) return;
    const act = ui.actions.addAction('sldNewView', () => (pane ? closeSldView() : openSldView()));
    act.label = 'New SLD View (side by side)';
    act.setToggleAction(true);
    act.setSelectedCallback(() => !!pane && !pane.full);
    const full = ui.actions.addAction('sldFullEditor', () => {
        if (pane && pane.full) closeSldView();
        else setFull(true);
    });
    full.label = 'New SLD Editor (full window)';
    // In full-window mode the app's Print (File > Print, Ctrl+P) prints the new view, not the hidden canvas.
    const printAct = ui.actions.get('print');
    if (printAct && !printAct._sldv) {
        const base = printAct.funct;
        printAct.funct = function () {
            if (pane && pane.full && pane.view) return openSheet(ui, pane.view);
            return base.apply(this, arguments);
        };
        printAct._sldv = true;
    }
    full.setToggleAction(true);
    full.setSelectedCallback(() => !!(pane && pane.full));
    const view = ui.menus.get('view');
    if (view) {
        const base = view.funct;
        view.funct = function (menu, parent) {
            base.apply(this, arguments);
            menu.addSeparator(parent);
            const item = ui.menus.addMenuItem(menu, 'sldNewView', parent);
            if (item) item.setAttribute('title', 'Open the new single-line view beside the canvas, on the same network: edit in either one');
            const item2 = ui.menus.addMenuItem(menu, 'sldFullEditor', parent);
            if (item2) item2.setAttribute('title', 'Use the new single-line editor over the whole drawing area; untick to go back to the old canvas. Remembered in this browser.');
        };
    }
    installEditorMenus(ui, () => pane);
    window.openSldView = openSldView;
    window.closeSldView = closeSldView;
    window.setSldFull = setFull;
    window.getSldView = () => (pane ? pane.view : null);   // for tests and the console
    const q = location.search;
    if (/[?&]sld=old\b/.test(q)) return;                                  // the old canvas, once
    if (/[?&]sld=new\b/.test(q)) setTimeout(openSldView, 500);            // side by side, once
    else if (fullSaved()) setTimeout(() => { if (!pane) { setFull(true); } }, 500);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
else install();
