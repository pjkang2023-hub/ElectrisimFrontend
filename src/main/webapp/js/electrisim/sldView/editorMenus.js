/**
 * Edit, View and Arrange menus for the new SLD editor (SLD plan phase 5, switch-over; user's choice
 * 21 Dec 2026: "New menus").
 *
 * While the new editor fills the window, these three menus act on it, and draw.io's canvas-only items
 * (Edit Style, Edit Geometry, Edit Tooltip, Open Link, Format Panel, Outline, Scrollbars, Ruler, Guides,
 * Shadow, Connection Arrows/Points, Page Scale, Units, To Front/Back, Group, Navigation, Autosize ...)
 * are gone. Side by side, or on the old canvas (?sld=old, or after Close), the old menus come back
 * unchanged, because the old canvas is then in view.
 *
 * Each item does what the editor's own toolbar button or key does, so there is one behaviour for each
 * command. File, Simulate, Site, Settings and Copilot are not touched here.
 */

import { pasteAt, deleteSelection } from './authoring.js';
import { netCellOf } from './subDiagrams.js';

/** The gray shortcut text at the right of a menu item, as draw.io's own items show it. */
function shortcut(item, text) {
    if (!item || !text) return item;
    const cell = item.firstChild && item.firstChild.nextSibling && item.firstChild.nextSibling.nextSibling;
    if (!cell) return item;
    const s = document.createElement('span');
    s.style.color = 'gray';
    s.textContent = text;
    cell.appendChild(s);
    return item;
}

function tip(item, text) { if (item && text) item.setAttribute('title', text); return item; }

/**
 * Install. getPane() returns the open SLD pane or null; the new menus apply only when it is full-window.
 * Other modules wrap the View menu too (Map Editor, Result Boxes), some after this runs; so this can be
 * called again (the pane does, each time it goes full-window) and wraps again only when it is no longer
 * the outermost wrapper.
 */
export function installEditorMenus(ui, getPane) {
    const active = () => { const p = getPane(); return p && p.full && p.view ? p : null; };
    const wrap = (name, build) => {
        const m = ui.menus.get(name);
        if (!m || (m.funct && m.funct._sldvMenu)) return;
        const base = m.funct;
        const f = function (menu, parent) {
            const pane = active();
            if (!pane) return base.apply(this, arguments);
            return build(menu, parent, pane);
        };
        f._sldvMenu = true;
        m.funct = f;
    };
    const add = (menu, parent, label, fn, opts = {}) => {
        const it = menu.addItem(label, null, () => { fn(); focusView(getPane()); }, parent, null, opts.enabled !== false);
        if (opts.checked) menu.addCheckmark(it, Editor.checkmarkImage);
        shortcut(it, opts.key);
        return tip(it, opts.tip);
    };
    const action = (menu, parent, name, label, key, tipText) => {
        const a = ui.actions.get(name);
        if (!a) return null;
        return add(menu, parent, label || a.label, () => a.funct(), { key, enabled: a.isEnabled ? a.isEnabled() : true, tip: tipText, checked: a.toggleAction && a.isSelected && a.isSelected() });
    };
    // Some wrap the View menu again when a diagram opens (Result Boxes): re-assert this wrapper just before
    // a menu of the menu bar opens (capture phase, so it runs before draw.io's own handler).
    if (!ui._sldvMenuGuard) {
        ui._sldvMenuGuard = true;
        const again = (ev) => { if (ev.target.closest && ev.target.closest('.geMenubar .geItem')) installEditorMenus(ui, getPane); };
        document.addEventListener('mousedown', again, true);
        document.addEventListener('pointerdown', again, true);
        document.addEventListener('touchstart', again, true);
    }
    const bar = (pane, cmd) => { const b = pane.el.querySelector(`[data-cmd="${cmd}"]`); if (b) b.click(); };

    wrap('edit', (menu, parent, pane) => {
        const view = pane.view, graph = view.graph;
        const sel = graph.getSelectionCount() > 0;
        const sub = !!view.source.sub;
        action(menu, parent, 'undo', 'Undo', 'Ctrl+Z');
        action(menu, parent, 'redo', 'Redo', 'Ctrl+Y');
        menu.addSeparator(parent);
        add(menu, parent, 'Cut', () => { if (!view.subOnly('Cut elements')) ui.actions.get('cut').funct(); }, { key: 'Ctrl+X', enabled: sel });
        add(menu, parent, 'Copy', () => ui.actions.get('copy').funct(), { key: 'Ctrl+C', enabled: sel });
        add(menu, parent, 'Paste', () => {
            if (view.subOnly('Paste elements')) return;
            const b = view.viewBox();
            pasteAt(view, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
        }, { key: 'Ctrl+V', enabled: !sub && !mxClipboard.isEmpty(), tip: 'Paste in the middle of the view (Ctrl+V pastes at the pointer)' });
        add(menu, parent, 'Duplicate', () => { if (!view.subOnly('Duplicate elements')) ui.actions.get('duplicate').funct(); }, { key: 'Ctrl+D', enabled: sel && !sub });
        add(menu, parent, 'Delete', () => deleteSelection(view), { key: 'Delete', enabled: sel, tip: 'Delete the selection with its wires (one undo step)' });
        menu.addSeparator(parent);
        add(menu, parent, 'Component Data…', () => {
            const net = netCellOf(view.model, graph.getSelectionCell());
            if (net) ui.showDataDialog(net);
        }, { key: 'Enter', enabled: graph.getSelectionCount() === 1, tip: 'The data window of the selected element' });
        add(menu, parent, 'Find Element…', () => { const f = pane.el.querySelector('.sldv-find'); if (f) { f.focus(); f.select(); } }, { key: 'Ctrl+F', tip: 'Find an element by name and centre it' });
        menu.addSeparator(parent);
        add(menu, parent, 'Select All', () => {
            if (sub) graph.setSelectionCells((view.model.getChildren(view.source.layer) || []).filter((c) => view.model.isVertex(c)));
            else ui.actions.get('selectAll').funct();
        }, { key: 'Ctrl+A' });
        add(menu, parent, 'Select None', () => graph.clearSelection(), { key: 'Esc', enabled: sel });
    });

    wrap('view', (menu, parent, pane) => {
        const view = pane.view;
        add(menu, parent, 'Fit to Window', () => view.fit(), { key: 'F' });
        add(menu, parent, 'Zoom In', () => view.zoom(1.25), { key: '+' });
        add(menu, parent, 'Zoom Out', () => view.zoom(0.8), { key: '−' });
        menu.addSeparator(parent);
        add(menu, parent, 'Palette', () => bar(pane, 'pal'), { checked: !!pane.el.querySelector('[data-cmd="pal"].on'), tip: 'The element palette on the left' });
        add(menu, parent, 'Layers…', () => bar(pane, 'layers'), { tip: 'Show, hide, lock and order the layers' });
        add(menu, parent, 'Diagrams…', () => bar(pane, 'diagrams'), { tip: `Now: ${view.source.name}. Switch, make or rename diagrams of this network` });
        add(menu, parent, 'Checks…', () => bar(pane, 'checks'), { tip: 'Network and drawing checks, with one-click fixes' });
        add(menu, parent, 'Topology Colours…', () => bar(pane, 'topo'), { tip: 'Colour by voltage level, feeder, island or energised state' });
        menu.addSeparator(parent);
        add(menu, parent, 'ANSI Symbols', () => bar(pane, 'symset'), { checked: view.symbolSet === 'ansi', tip: 'Draw this diagram with ANSI/IEEE symbols instead of IEC (saved with the diagram)' });
        action(menu, parent, 'resultBoxes');
        action(menu, parent, 'mapEditor');
        menu.addSeparator(parent);
        add(menu, parent, 'Side by Side with the Old Canvas', () => bar(pane, 'side'), { tip: 'Show the old canvas beside the new editor, on the same network' });
        add(menu, parent, 'Old Canvas', () => bar(pane, 'close'), { tip: 'Close the new editor and go back to the old canvas (remembered in this browser)' });
    });

    wrap('arrange', (menu, parent, pane) => {
        const view = pane.view, graph = view.graph;
        const n = graph.getSelectionCount();
        const say = (t) => { setTimeout(() => { pane.status.textContent = t; }, 0); };
        add(menu, parent, 'Rotate', () => view.rotateSelection(90), { key: 'R', enabled: n > 0 });
        add(menu, parent, 'Rotate Back', () => view.rotateSelection(-90), { key: 'Shift+R', enabled: n > 0 });
        add(menu, parent, 'Flip Horizontal', () => view.flipSelection('h'), { key: 'H', enabled: n > 0 });
        add(menu, parent, 'Flip Vertical', () => view.flipSelection('v'), { key: 'V', enabled: n > 0 });
        menu.addSeparator(parent);
        const al = menu.addItem('Align', null, null, parent, null, n > 1);
        for (const [how, label] of [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']]) {
            add(menu, al, label, () => view.alignSelection(how));
        }
        const di = menu.addItem('Distribute', null, null, parent, null, n > 2);
        add(menu, di, 'Horizontally', () => view.distributeSelection('h'));
        add(menu, di, 'Vertically', () => view.distributeSelection('v'));
        menu.addSeparator(parent);
        add(menu, parent, 'Route Wires', () => { const k = view.routeSelection(); say(k ? `Routed ${k} wire${k === 1 ? '' : 's'} (Ctrl+Z undoes it)` : 'No wires to route'); },
            { tip: 'Re-route the selected wires (all wires when nothing is selected) square around the symbols' });
        const lay = menu.addItem('Layout', null, null, parent, null, !view.source.sub);
        const run = (which) => async () => {
            if (typeof window.runSldLayout !== 'function') await import('../sldAutoLayout.js');
            window.runSldLayout(ui, which);
            if (which === 'arrange' || which === 'auto') setTimeout(() => view.fit(), 150);   // after the view has redrawn
        };
        add(menu, lay, 'Optimal Arrange', run('arrange'), { tip: 'Straight wires, a balanced single-line diagram (one undo step)' });
        add(menu, lay, 'Auto Layout', run('auto'), { tip: 'Lay the whole page out as a single-line diagram (one undo step)' });
        add(menu, lay, 'Tidy Result Boxes', run('tidy'), { tip: 'Move result boxes off the symbols and each other' });
        add(menu, lay, 'Snap to Grid', run('snap'), { tip: 'Snap elements to the grid' });
    });
}

function focusView(pane) {
    if (pane && pane.view && pane.view.svg) setTimeout(() => pane.view.svg.focus({ preventScroll: true }), 0);
}
