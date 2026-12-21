/**
 * Side-by-side pane for the new SLD view (SLD plan §7, phase 1).
 *
 * View > New SLD View (or ?sld=new in the address) opens the new view to the right of the old
 * canvas, on the same model: edit in either and the other follows. The view module loads only
 * when the pane first opens.
 */

const PANE_MIN = 260;
const STORE_W = 'electrisim.sldView.width';
let pane = null;

const CSS = `
.sldv-pane{position:absolute;z-index:2;background:#fff;border-left:1px solid #d0d7de;display:flex;flex-direction:column;
  font:12px Inter,'Segoe UI',Roboto,Arial,sans-serif;color:#1f2328;min-width:${PANE_MIN}px}
.sldv-split{position:absolute;left:-4px;top:0;bottom:0;width:8px;cursor:col-resize;z-index:3}
.sldv-split:hover,.sldv-split.drag{background:rgba(9,105,218,.25)}
.sldv-bar{display:flex;align-items:center;gap:2px;padding:4px 6px;border-bottom:1px solid #d0d7de;background:#f6f8fa;flex:none}
.sldv-title{font-weight:600;margin-right:auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sldv-title small{font-weight:400;color:#57606a;margin-left:6px}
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
.sldv-svg .sldv-wire .ink{fill:none;stroke-linejoin:round;stroke-linecap:square;pointer-events:none;vector-effect:non-scaling-stroke}
.sldv-svg line.bus{stroke-width:4;stroke-linecap:butt;pointer-events:none}
.sldv-svg .sym{pointer-events:none}
.sldv-svg .box{display:none;fill:#fff;stroke:#57606a;stroke-width:1}
.sldv-svg .placeholder{fill:#fff;stroke:#8c959f;stroke-dasharray:3 2}
.sldv-svg .ph-text{font-size:8px;text-anchor:middle;fill:#57606a;pointer-events:none}
.sldv-svg text.lbl{font-size:9px;text-anchor:middle;fill:#1f2328;pointer-events:none}
.sldv-svg text.lbl.free{text-anchor:middle}
.sldv-svg .tag rect{fill:rgba(255,255,255,.92);stroke:#d0d7de;stroke-width:.6}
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
.sldv-tip{position:absolute;display:none;max-width:260px;padding:4px 8px;border-radius:4px;background:#cf222e;color:#fff;
  font-size:11px;line-height:1.35;pointer-events:none;z-index:5;box-shadow:0 2px 6px rgba(0,0,0,.2)}
.sldv-tip.show{display:block}
.sldv-tip.ok{background:#1a7f37}
.sldv-bar button.on{background:#ddf4ff;border-color:#54aeff}
`;

const ICON = {
    fit: '<svg viewBox="0 0 16 16"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>',
    zin: '<svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14M5 7h4M7 5v4"/></svg>',
    zout: '<svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14M5 7h4"/></svg>',
    route: '<svg viewBox="0 0 16 16"><path d="M2 3h5v10h7"/><circle cx="2" cy="3" r="1.2"/><circle cx="14" cy="13" r="1.2"/></svg>',
    rot: '<svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5"/></svg>',
    close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    pal: '<svg viewBox="0 0 16 16"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>',
    del: '<svg viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5"/></svg>',
    undo: '<svg viewBox="0 0 16 16"><path d="M5 3L2 6l3 3M2 6h7.5a4 4 0 0 1 0 8H7"/></svg>',
    redo: '<svg viewBox="0 0 16 16"><path d="M11 3l3 3-3 3M14 6H6.5a4 4 0 0 0 0 8H9"/></svg>',
};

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
        s.textContent = CSS;
        document.head.appendChild(s);
    }
    const el = document.createElement('div');
    el.className = 'sldv-pane';
    el.innerHTML = '<div class="sldv-split" title="Drag to resize"></div>'
        + '<div class="sldv-bar">'
        + `<button data-cmd="pal" class="on" title="Show or hide the palette: drag an element onto the view, or click it and then click where it goes">${ICON.pal}</button>`
        + '<span class="sldv-title">New SLD view<small>same model</small></span>'
        + '<input class="sldv-find" type="search" placeholder="Find element" title="Find an element by name and centre it">'
        + `<button data-cmd="fit" title="Fit to window (F, or double-click the background)">${ICON.fit}</button>`
        + `<button data-cmd="zin" title="Zoom in (+)">${ICON.zin}</button>`
        + `<button data-cmd="zout" title="Zoom out (-)">${ICON.zout}</button>`
        + `<button data-cmd="rot" title="Rotate selection 90° (R; Shift+R the other way)">${ICON.rot}</button>`
        + `<button data-cmd="route" title="Route wires square around symbols: the selected wires, or the wires of the selected elements, or all wires when nothing is selected (one undo step)">${ICON.route}</button>`
        + `<button data-cmd="del" title="Delete the selection with its wires (Delete)">${ICON.del}</button>`
        + `<button data-cmd="undo" title="Undo (Ctrl+Z)">${ICON.undo}</button>`
        + `<button data-cmd="redo" title="Redo (Ctrl+Y)">${ICON.redo}</button>`
        + `<button data-cmd="close" title="Close the new view">${ICON.close}</button></div>`
        + '<div class="sldv-body"><div class="sldv-host"></div></div><div class="sldv-status">Loading...</div>';
    ui.diagramContainer.parentNode.appendChild(el);
    pane = {
        el,
        host: el.querySelector('.sldv-host'),
        status: el.querySelector('.sldv-status'),
        width: parseInt(localStorage.getItem(STORE_W), 10) || Math.max(PANE_MIN, Math.round(ui.diagramContainer.clientWidth * 0.45)),
        appliedWidth: 0,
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
        });
        el.querySelector('.sldv-body').insertBefore(pane.palette.el, pane.host);
        view.onArmChange = (entry) => { if (!entry) pane.palette.disarm(); status(view); };
        setTimeout(() => view.cull(), 0);
    } catch (e) {
        console.error('SLD view: palette not available', e);
    }
    pane.sourceName = view.source.name;
    view.onViewChange = () => status(view);
    const sel = () => setTimeout(() => status(view), 0);
    ui.editor.graph.getSelectionModel().addListener(mxEvent.CHANGE, sel);
    pane.unhookSel = () => ui.editor.graph.getSelectionModel().removeListener(sel);
    status(view);

    el.querySelector('.sldv-bar').addEventListener('click', (ev) => {
        const b = ev.target.closest('button');
        if (!b) return;
        const cmd = b.getAttribute('data-cmd');
        // Keys (Ctrl+Z, Delete, R ...) go to the view, not to the button just clicked.
        if (cmd !== 'close') setTimeout(() => view.svg && view.svg.focus({ preventScroll: true }), 0);
        if (cmd === 'fit') view.fit();
        else if (cmd === 'zin') view.zoom(1.25);
        else if (cmd === 'zout') view.zoom(0.8);
        else if (cmd === 'rot') view.rotateSelection(90);
        else if (cmd === 'del') view.deleteSelection();
        else if (cmd === 'route') { const n = view.routeSelection(); pane.status.textContent = n ? `Routed ${n} wire${n === 1 ? '' : 's'} (Ctrl+Z undoes it)` : 'No wires to route'; }
        else if (cmd === 'undo') ui.actions.get('undo').funct();
        else if (cmd === 'redo') ui.actions.get('redo').funct();
        else if (cmd === 'pal' && pane.palette) { pane.palette.toggle(); b.classList.toggle('on'); }
        else if (cmd === 'close') closeSldView();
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

export function closeSldView() {
    const ui = editorUi();
    if (!pane || !ui) return;
    if (pane.view) pane.view.destroy();
    if (pane.unhookSel) pane.unhookSel();
    if (pane.unhookRoot) pane.unhookRoot();
    const dc = ui.diagramContainer;
    dc.style.right = (px(dc.style.right) - pane.appliedWidth) + 'px';
    if (ui.tabContainer) ui.tabContainer.style.right = dc.style.right;
    pane.el.remove();
    pane = null;
    ui.editor.graph.sizeDidChange();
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
    act.setSelectedCallback(() => !!pane);
    const view = ui.menus.get('view');
    if (view) {
        const base = view.funct;
        view.funct = function (menu, parent) {
            base.apply(this, arguments);
            menu.addSeparator(parent);
            const item = ui.menus.addMenuItem(menu, 'sldNewView', parent);
            if (item) item.setAttribute('title', 'Open the new single-line view beside the canvas, on the same network: edit in either one');
        };
    }
    window.openSldView = openSldView;
    window.closeSldView = closeSldView;
    if (/[?&]sld=new\b/.test(location.search)) setTimeout(openSldView, 500);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
else install();
