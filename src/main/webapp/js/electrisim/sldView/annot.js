/**
 * Controllers and annotations in the new SLD view (palette tiles and how the view draws them).
 *
 * - Controllers: the same icons, colours and descriptions as the old sidebar's Controls palette
 *   (app.min.js, CTRL_ICONS), split into its Steady-state and Dynamic tabs.
 * - Annotations: Text, Title and Note, the parts of the old sidebar's "Misc" palette the view can
 *   draw (user's choice, 21 Dec 2026: "Annotations group"). Tables, lists and swimlanes stay on the
 *   old canvas.
 */

/** type -> [colour, name, description, icon paths (viewBox 0 0 36 36)] */
export const CONTROLS = {
    RegControl: ['#1a73e8', 'Regulator Control (OpenDSS RegControl)', "Holds a bus voltage with a transformer's on-load tap changer. Steady-state, OpenDSS.",
        '<circle cx="15" cy="17" r="7"/><circle cx="15" cy="27" r="7"/><path d="M24 31 L33 13"/><path d="M29 13h4v4"/>'],
    CapControl: ['#188038', 'Capacitor Control (OpenDSS CapControl)', 'Switches a capacitor bank in and out on voltage, current or kvar. Steady-state, OpenDSS.',
        '<path d="M8 12h16M8 18h16M16 4v8M16 18v8"/><path d="M27 22a6 6 0 1 1-1 7" /><path d="M24 28l2 2 2-3"/>'],
    StorageController: ['#f9ab00', 'Storage Controller (OpenDSS StorageController)', 'Charges and discharges storage for peak shaving or load following. Steady-state, OpenDSS.',
        '<rect x="6" y="10" width="20" height="14" rx="2"/><path d="M26 15v4"/><path d="M11 17h4M13 15v4M19 17h3"/><path d="M30 12v12M27 21l3 3 3-3"/>'],
    WindTurbineController: ['#00838f', 'Wind Turbine Controller (steady-state)', "Sets a turbine's P from its power curve and the wind speed. Steady-state, pandapower and OpenDSS.",
        '<path d="M16 16v14M12 30h8"/><path d="M16 16l-2-10 4 0z" fill="currentColor"/><path d="M16 16l9 5-2 3z" fill="currentColor"/><path d="M16 16l-9 5 2 3z" fill="currentColor"/><path d="M26 8h7M26 12h5"/>'],
    ParkController: ['#6a1b9a', 'Park Controller (steady-state)', 'Controls a whole park at its connection point: Q, voltage, power factor or tan phi. Steady-state, pandapower.',
        '<path d="M8 30V18M17 30V14M26 30V18"/><path d="M8 18l-3-4M8 18l4-2M17 14l-3-5M17 14l4-2M26 18l-3-4M26 18l4-2"/><path d="M4 32h28"/>'],
    WindTurbineDynamicController: ['#ef6c00', 'Wind Turbine Controller (dynamic)', "Averages and rate-limits a turbine's power in time-domain studies. Dynamic.",
        '<path d="M12 16v14M8 30h8"/><path d="M12 16l-2-9 4 0z" fill="currentColor"/><path d="M12 16l8 4-2 3z" fill="currentColor"/><path d="M21 10q3-6 6 0t6 0"/>'],
};

/** Controllers that only one engine runs (from their descriptions); others run in both. */
export const CONTROL_ENGINE = { RegControl: 'dss', CapControl: 'dss', StorageController: 'dss', ParkController: 'pp' };

/** The icon as an svg element (for tiles), or positioned inside the view's svg (x, y, size). */
export function controlIcon(type, size = 30, x, y) {
    const d = CONTROLS[type];
    if (!d) return '';
    const pos = x != null ? ` x="${x}" y="${y}"` : '';
    return `<svg${pos} viewBox="0 0 36 36" width="${size}" height="${size}" fill="none" stroke="${d[0]}" color="${d[0]}"`
        + ` stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d[3]}</svg>`;
}

/** Text, Title and Note; styles as the old canvas writes them. */
export const ANNOTATIONS = [
    { annot: 'text', title: 'Text', w: 60, h: 30, value: 'Text', type: '', tags: 'text label annotation misc',
        style: 'text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;whiteSpace=wrap;rounded=0;fontSize=12;' },
    { annot: 'title', title: 'Title', w: 140, h: 40, value: 'Title', type: '', tags: 'title heading annotation misc',
        style: 'text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;whiteSpace=wrap;fontSize=20;fontStyle=1;' },
    { annot: 'note', title: 'Note', w: 160, h: 60, value: 'Note', type: '', tags: 'note comment box annotation misc',
        style: 'rounded=1;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#d6b656;align=left;verticalAlign=top;spacingLeft=6;spacingTop=4;fontSize=12;arcSize=8;' },
];

const ANNOT_ICONS = {
    text: '<path d="M9 9h18M18 9v19"/>',
    title: '<path d="M7 8v20M7 18h12M19 8v20"/><path d="M24 14l4-3v17"/>',
    note: '<path d="M6 6h24v17l-7 7H6z"/><path d="M30 23h-7v7"/><path d="M11 13h14M11 18h10"/>',
};

export function annotIcon(kind) {
    return `<svg viewBox="0 0 36 36" width="28" height="28" fill="none" stroke="#57606a" stroke-width="1.8"`
        + ` stroke-linecap="round" stroke-linejoin="round">${ANNOT_ICONS[kind] || ''}</svg>`;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const r1 = (v) => Math.round(v * 10) / 10;
const colour = (v) => (v && v !== 'none' && /^#?[\w(),. %]+$/.test(v) ? v : null);

/** A controller box: its fill and border from the style, the icon at the left, then its label. */
export function drawControl(item, label) {
    const st = item.style, d = CONTROLS[item.type];
    const { x, y, w, h } = item;
    const fill = colour(st.fillColor) || '#fff', stroke = colour(st.strokeColor) || d[0];
    const k = Math.max(12, Math.min(h - 6, 28));
    const text = String(label || item.type).split('\n')[0];
    return `<rect class="ctl" x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="5" fill="${esc(fill)}" stroke="${esc(stroke)}"/>`
        + controlIcon(item.type, k, r1(x + 4), r1(y + (h - k) / 2))
        + `<text class="ctl-text" x="${r1(x + k + 9)}" y="${r1(y + h / 2 + 3.5)}" fill="${esc(stroke)}">${esc(text)}</text>`;
}

/** A free cell (no element type): an optional box from its fill and border, then its text as styled. */
export function drawAnnotation(item) {
    const st = item.style, raw = String(item.cell && item.cell.style || '');
    const isText = /^text(;|$)/.test(raw) || st.shape === 'text';
    const { x, y, w, h } = item;
    const fill = isText ? null : colour(st.fillColor), stroke = isText ? null : colour(st.strokeColor);
    let out = '';
    if (fill || stroke) {
        const rx = st.rounded === '1' ? Math.min(w, h) * (Number(st.arcSize) || 10) / 100 : 0;
        out += `<rect class="annot-box" x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="${r1(rx)}"`
            + ` fill="${esc(fill || 'none')}" stroke="${esc(stroke || 'none')}"/>`;
    }
    const text = item.text || '';
    if (!text) return out;
    const size = Number(st.fontSize) || 12;
    const bold = (Number(st.fontStyle) || 0) & 1, italic = (Number(st.fontStyle) || 0) & 2;
    const align = st.align || 'center', valign = st.verticalAlign || 'middle';
    const lines = text.split('\n');
    const lh = size * 1.2;
    const padL = Number(st.spacingLeft) || 2, padT = Number(st.spacingTop) || 2;
    const tx = align === 'left' ? x + padL + 2 : align === 'right' ? x + w - 4 : x + w / 2;
    const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';
    const block = lines.length * lh;
    const top = valign === 'top' ? y + padT + 2 : valign === 'bottom' ? y + h - block - 2 : y + (h - block) / 2;
    out += `<text class="annot" x="${r1(tx)}" y="${r1(top + size * 0.95)}" font-size="${size}" text-anchor="${anchor}"`
        + `${bold ? ' font-weight="700"' : ''}${italic ? ' font-style="italic"' : ''} fill="${esc(colour(st.fontColor) || '#1f2328')}">`
        + lines.map((l, i) => `<tspan x="${r1(tx)}" dy="${i ? r1(lh) : 0}">${esc(l)}</tspan>`).join('') + '</text>';
    return out;
}

/**
 * Edit a free cell's text in place: a text box over it; Enter (Shift+Enter for a new line) or a click
 * elsewhere saves, Esc cancels. The change goes through the model, so it is one undo step.
 */
export function editAnnotation(view, cell) {
    const g = cell.getGeometry();
    if (!g) return;
    const r = view.svg.getBoundingClientRect(), hr = view.host.getBoundingClientRect();
    const st = view.model.getStyle(cell) || '';
    const size = (Number((/fontSize=([\d.]+)/.exec(st) || [])[1]) || 12) * view.scale;
    const ta = document.createElement('textarea');
    ta.className = 'sldv-annot-edit';
    let current = '';
    try { current = view.graph.convertValueToString(cell) || ''; } catch (e) { current = ''; }
    ta.value = String(current).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
    Object.assign(ta.style, {
        position: 'absolute', zIndex: 20,
        left: (r.left - hr.left + view.tx + g.x * view.scale) + 'px',
        top: (r.top - hr.top + view.ty + g.y * view.scale) + 'px',
        width: Math.max(80, g.width * view.scale) + 'px', height: Math.max(28, g.height * view.scale) + 'px',
        fontSize: Math.max(10, size) + 'px', font: `${Math.max(10, size)}px Inter,'Segoe UI',Arial,sans-serif`,
        border: '1.5px solid #0969da', borderRadius: '4px', padding: '2px 4px', resize: 'none', background: '#fff',
    });
    view.host.appendChild(ta);
    ta.focus();
    ta.select();
    let done = false;
    const finish = (save) => {
        if (done) return;
        done = true;
        const text = ta.value;
        ta.remove();
        if (save && text !== ta.defaultValue && text !== current) {
            const html = /(^|;)html=1(;|$)/.test(st);
            const value = html ? esc(text).replace(/\n/g, '<br>') : text;
            const v = cell.value;
            view.model.beginUpdate();
            try {
                if (v && typeof v === 'object' && v.setAttribute) {
                    const c = v.cloneNode(true);
                    c.setAttribute('label', value);
                    view.model.setValue(cell, c);
                } else view.model.setValue(cell, value);
            } finally { view.model.endUpdate(); }
        }
        view.svg.focus({ preventScroll: true });
    };
    ta.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
        else if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); finish(true); }
    });
    ta.addEventListener('blur', () => finish(true));
}
