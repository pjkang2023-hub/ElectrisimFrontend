// Electrisim: the side panels. The right-hand panel (Diagram / Style / Arrange / Text) can be resized by dragging its left
// border, like the symbol palette on the left. The width is remembered between sessions, and hiding and
// showing the panel (Ctrl+Shift+P) brings back the width you chose, not draw.io's fixed 240 px.
(function install() {
    const ui = window.App && App._editorUi;
    if (!ui || !ui.formatContainer || !ui.container) { setTimeout(install, 400); return; }
    if (ui._formatResize) return;
    ui._formatResize = true;

    const MIN = 200, MAX = () => Math.max(MIN, Math.round(ui.container.clientWidth * 0.6));
    const KEY = 'electrisim-format-width';
    let chosen = parseInt(localStorage.getItem(KEY), 10) || ui.formatWidth || 240;

    const bar = document.createElement('div');
    bar.className = 'geFormatResize';
    bar.title = 'Drag to resize the panel';
    Object.assign(bar.style, { position: 'absolute', width: '7px', cursor: 'ew-resize', zIndex: '2', background: 'transparent' });
    bar.addEventListener('mouseenter', () => { bar.style.background = 'rgba(80,120,200,0.25)'; });
    bar.addEventListener('mouseleave', () => { if (!dragging) bar.style.background = 'transparent'; });
    ui.container.appendChild(bar);

    const place = () => {
        const fc = ui.formatContainer, w = ui.format ? ui.formatWidth : 0;
        bar.style.display = w > 0 && fc.style.display !== 'none' ? '' : 'none';
        bar.style.right = (w - 4) + 'px';
        bar.style.top = fc.style.top;
        bar.style.bottom = fc.style.bottom || '0px';
    };
    const setWidth = (w) => {
        ui.formatWidth = Math.max(MIN, Math.min(MAX(), Math.round(w)));
        ui.refresh();
    };

    let dragging = false;
    bar.addEventListener('pointerdown', (e) => {
        dragging = true;
        try { bar.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
        document.body.style.cursor = 'ew-resize';
        e.preventDefault();
    });
    bar.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const box = ui.container.getBoundingClientRect();
        setWidth(box.right - e.clientX);
    });
    const stop = () => {
        if (!dragging) return;
        dragging = false;
        document.body.style.cursor = '';
        bar.style.background = 'transparent';
        chosen = ui.formatWidth;
        localStorage.setItem(KEY, String(chosen));
        ui.fireEvent(new mxEventObject('formatWidthChanged'));
        ui.format && ui.format.refresh();
    };
    bar.addEventListener('pointerup', stop);
    bar.addEventListener('pointercancel', stop);
    bar.addEventListener('dblclick', () => { chosen = 240; localStorage.setItem(KEY, '240'); setWidth(240); ui.fireEvent(new mxEventObject('formatWidthChanged')); });

    const refresh = ui.refresh;
    ui.refresh = function () { const r = refresh.apply(this, arguments); place(); return r; };

    const toggle = ui.toggleFormatPanel;
    ui.toggleFormatPanel = function (show) {
        const r = toggle.apply(this, arguments);
        if (this.formatWidth > 0 && chosen !== this.formatWidth) setWidth(chosen);
        return r;
    };

    if (ui.formatWidth > 0 && ui.formatWidth !== chosen) setWidth(chosen); else { ui.refresh(); }
}());

// The symbol palette on the left: draw.io's own splitter already drags; here it gets the same hover tint and
// tooltip as the right border, and its width is remembered between sessions. A click still collapses or
// expands the palette.
(function installLeft() {
    const ui = window.App && App._editorUi;
    if (!ui || !ui.hsplit || !ui.hsplit.parentNode) { setTimeout(installLeft, 400); return; }
    if (ui._paletteResize) return;
    ui._paletteResize = true;

    const KEY = 'electrisim-palette-width';
    const h = ui.hsplit;
    h.title = 'Drag to resize the palette; click to collapse or expand';
    h.addEventListener('mouseenter', () => { h.style.backgroundColor = 'rgba(80,120,200,0.25)'; });
    h.addEventListener('mouseleave', () => { h.style.backgroundColor = ''; });

    const saved = parseInt(localStorage.getItem(KEY), 10);
    if (saved >= 120 && saved <= 800) { ui.hsplitPosition = saved; ui.refresh(); }

    // remember the width once a drag ends (a collapse to 0 is not a width to keep)
    const remember = () => setTimeout(() => {
        const w = ui.hsplitPosition;
        if (w >= 120) localStorage.setItem(KEY, String(Math.round(w)));
    }, 0);
    document.addEventListener('pointerup', remember);
    document.addEventListener('mouseup', remember);
}());
