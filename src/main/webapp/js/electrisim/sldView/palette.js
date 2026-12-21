/**
 * The new SLD view's own palette (SLD plan §7, phase 2; user's choice 21 Dec 2026: "New palette in the pane").
 *
 * Its entries are read from the old sidebar's own definition (Sidebar.prototype.addElectricalPalette), run
 * against a recorder instead of the sidebar, so both offer the same elements with the same styles and sizes.
 * A placed element then gets its parameters from electrisimConfigureNewCells, the old drop's own code.
 */

import { IEC_SYMBOLS } from '../sldStyle.js';
import { symbolFile } from './symbolSet.js';
import { CONTROLS, CONTROL_ENGINE, controlIcon, ANNOTATIONS, annotIcon } from './annot.js';
import { bayEntries, bayIcon } from './bays.js';

/** Engine marks: the old palette's Pandapower-only, Microgrid and OpenDSS-only sections. */
export const ENGINES = {
    pp: { mark: 'pp', name: 'pandapower only', hint: 'Pandapower-only element: OpenDSS studies do not include it.' },
    dss: { mark: 'dss', name: 'OpenDSS only', hint: 'OpenDSS-only element: pandapower studies do not include it.' },
};
const engineOfSection = (title) => (/pandapower-only|microgrid/i.test(title || '') ? 'pp' : /opendss-only/i.test(title || '') ? 'dss' : '');

const MORE = {
    'Shunt Reactor': 'shunt', 'SSC': 'ssc', 'TCSC': 'tcsc', 'VSC': 'vsc', 'B2B VSC': 'b2b-vsc', 'Load DC': 'load-dc',
    'Source DC': 'source-dc', 'DC Line': 'dc-line', 'DC Breaker': 'dc-breaker-closed', 'Switch': 'switch-closed',
    'Grounding Transformer': 'grounding-transformer', 'DC/DC Converter': 'dc-dc', 'DC Diode': 'dc-diode',
    'Battery': 'battery', 'Supercapacitor': 'supercap', 'Flywheel': 'flywheel', 'SOFC': 'sofc', 'PV Array': 'pv-array',
    'PCS': 'pcs', 'Solid-State Transformer': 'sst', 'DC Capacitor': 'dc-capacitor', 'Storage': 'storage',
};

// The pane's groups, by element type; a type not listed goes to "Other".
const GROUPS = [
    ['Sources', ['External Grid', 'Generator', 'Static Generator', 'Asymmetric Static Generator', 'Wind Turbine', 'PVSystem']],
    ['Buses', ['Bus', 'DC Bus']],
    ['Transformers', ['Transformer', 'Three Winding Transformer', 'Grounding Transformer']],
    ['Loads', ['Load', 'Asymmetric Load', 'Motor']],
    ['Branches', ['Impedance', 'Ward', 'Extended Ward', 'DC Line']],
    ['Switching', ['Switch', 'DC Breaker']],
    ['Compensation & FACTS', ['Shunt Reactor', 'Capacitor', 'SVC', 'TCSC', 'SSC']],
    ['Storage', ['Storage']],
    ['Converters', ['VSC', 'B2B VSC', 'PCS', 'Solid-State Transformer', 'DC/DC Converter', 'DC Diode']],
    ['DC & microgrid', ['Load DC', 'Source DC', 'DC Capacitor', 'Battery', 'Supercapacitor', 'Flywheel', 'SOFC', 'PV Array']],
    ['Single-phase (OpenDSS)', ['Load 1ph', 'Source 1ph', 'Generator 1ph', 'Transformer 1ph']],
    // as the old sidebar's Controls tabs
    ['Controls: steady-state', ['RegControl', 'CapControl', 'StorageController', 'WindTurbineController', 'ParkController']],
    ['Controls: dynamic', ['WindTurbineDynamicController']],
];

const styleMap = (style) => {
    const o = {};
    for (const part of String(style || '').split(';')) {
        const i = part.indexOf('=');
        if (i > 0) o[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    return o;
};

/** The image the palette tile and the view draw for an entry. */
export function entryHref(entry) {
    const st = styleMap(entry.style);
    if (st.shape === 'image' && st.image) return st.image;
    const t = st.shapeELXXX;
    const name = IEC_SYMBOLS[t] || MORE[t];
    return name ? `images/electrical/sym-${name}.svg` : null;
}

let CATALOG = null;

/**
 * Run the sidebar's electrical palette definition against a recorder.
 * @returns {Array<{title: string, entries: Array<{style, w, h, value, title, type, tags}>}>}
 */
export function readCatalog() {
    if (CATALOG) return CATALOG;
    const groups = [];
    let pending = [];
    const rec = Object.create(Sidebar.prototype);
    Object.assign(rec, {
        graph: window.App && App._editorUi && App._editorUi.editor.graph,
        editorUi: window.App && App._editorUi,
        createVertexTemplateEntry(style, w, h, value, title, a, b, tags) {
            const st = styleMap(style);
            const entry = { style, w, h, value: value || '', title: title || st.shapeELXXX, type: st.shapeELXXX, tags: tags || '' };
            if (st.shapeELXXX) pending.push(entry);
            const f = () => document.createElement('a');
            f.entry = entry;
            return f;
        },
        createEdgeTemplateEntry() { const f = () => document.createElement('a'); return f; },
        getTagsForStencil() { return []; },
        setCurrentSearchEntryLibrary() {},
        addPaletteFunctions(id, title, expanded, fns) {
            const entries = (fns || []).map((f) => f && f.entry).filter(Boolean);
            const list = entries.length ? entries : pending;
            const eng = engineOfSection(title);
            if (eng) list.forEach((e) => { e.engine = eng; });
            groups.push({ id, title, entries: list });
            pending = [];
        },
        addPalette(id, title, expanded, onInit) {
            const host = document.createElement('div');
            try { if (onInit) onInit(host); } catch (e) { /* the recorder only needs the entries */ }
            groups.push({ id, title, entries: pending });
            pending = [];
        },
    });
    try {
        Sidebar.prototype.addElectricalPalette.call(rec);
    } catch (e) {
        console.warn('SLD palette: sidebar definition stopped early', e);
    }
    if (pending.length) groups.push({ id: 'more', title: 'More', entries: pending });

    // Regroup under the pane's names; one entry per type.
    const out = GROUPS.map(([title]) => ({ title, entries: [] }));
    const other = { title: 'Other', entries: [] };
    const seen = new Set();
    for (const g of groups) {
        for (const e of g.entries) {
            if (!e.type) continue;
            if (seen.has(e.type)) {                        // listed twice: keep the engine mark if any copy has one
                if (e.engine) { const first = groups.flatMap((x) => x.entries).find((x) => x.type === e.type && x !== e); if (first && !first.engine) first.engine = e.engine; }
                continue;
            }
            seen.add(e.type);
            if (!e.engine && CONTROL_ENGINE[e.type]) e.engine = CONTROL_ENGINE[e.type];
            const k = GROUPS.findIndex(([, types]) => types.includes(e.type));
            (k >= 0 ? out[k] : other).entries.push(e);
        }
    }
    for (const [k, [, types]] of GROUPS.entries()) {
        out[k].entries.sort((x, y) => types.indexOf(x.type) - types.indexOf(y.type));
    }
    CATALOG = [...out, other, { title: 'Annotations', entries: ANNOTATIONS }].filter((g) => g.entries.length);
    return CATALOG;
}

const PCSS = `
.sldv-pal{width:132px;flex:none;border-right:1px solid #d0d7de;background:#fbfcfd;display:flex;flex-direction:column;min-height:0}
.sldv-pal.closed{display:none}
.sldv-pal input{margin:6px;height:22px;border:1px solid #d0d7de;border-radius:4px;padding:0 6px;font:inherit;min-width:0}
.sldv-pal-list{overflow:auto;flex:1;padding:0 4px 8px}
.sldv-pal h4{margin:8px 2px 3px;font-size:10px;font-weight:600;color:#57606a;text-transform:uppercase;letter-spacing:.04em}
.sldv-pal-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:2px}
.sldv-tile{height:38px;border:1px solid transparent;border-radius:5px;background:none;cursor:grab;padding:3px;display:flex;
  align-items:center;justify-content:center;touch-action:none}
.sldv-tile:hover{background:#eaeef2;border-color:#d0d7de}
.sldv-tile.armed{background:#ddf4ff;border-color:#0969da}
.sldv-tile img{max-width:30px;max-height:30px;pointer-events:none}
.sldv-tile svg{pointer-events:none}
.sldv-tile.ctl{border-color:var(--c);background:color-mix(in srgb,var(--c) 8%,transparent);margin:1px}
.sldv-tile.ctl:hover{background:color-mix(in srgb,var(--c) 16%,transparent);border-color:var(--c)}
.sldv-tile .bar{width:30px;height:4px;background:#1f2328;border-radius:1px}
.sldv-tile .bar.dc{background:#1f2328;box-shadow:0 3px 0 -1px #fff,0 4px 0 #1f2328}
.sldv-tile{position:relative}
.sldv-tile .eng{position:absolute;right:1px;top:1px;font:700 7px/9px system-ui,sans-serif;padding:0 2px;border-radius:3px;color:#fff;pointer-events:none}
.sldv-tile .eng.pp{background:#1f6feb}
.sldv-tile .eng.dss{background:#bc4c00}
.sldv-pal-key{display:flex;gap:6px;margin:0 6px 2px;font-size:9px;color:#57606a;flex-wrap:wrap}
.sldv-pal-key .eng{display:inline-block;margin-right:2px;font:700 7px/9px system-ui,sans-serif;padding:0 2px;border-radius:3px;color:#fff}
.sldv-pal-key .eng.pp{background:#1f6feb}
.sldv-pal-key .eng.dss{background:#bc4c00}
.sldv-tile .txt{font-size:8px;color:#57606a;text-align:center;line-height:1.1}
.sldv-tile.bay{position:relative;color:#1f2328}
.sldv-tile.bay .txt{font-size:9px;line-height:1.1}
.sldv-tile.bay.act{color:#0969da}
.sldv-tile.bay .rm{position:absolute;top:0;right:1px;font-size:11px;line-height:11px;color:#57606a;display:none;cursor:pointer}
.sldv-tile.bay.mine:hover .rm{display:block}
.sldv-ghost{position:fixed;pointer-events:none;z-index:100000;opacity:.75;transform:translate(-50%,-50%)}
.sldv-ghost img{width:36px;height:36px}
`;

/**
 * Build the palette column. onPick(entry, ev) starts a drag; onArm(entry|null) arms click-to-place.
 */
export function buildPalette(host, { onDragStart, onArm, onSaveBay, onRemoveBay }) {
    if (!document.getElementById('sldv-pal-css')) {
        const s = document.createElement('style');
        s.id = 'sldv-pal-css';
        s.textContent = PCSS;
        document.head.appendChild(s);
    }
    const el = document.createElement('div');
    el.className = 'sldv-pal';
    el.innerHTML = '<input type="search" placeholder="Search elements" title="Type to filter the palette">'
        + '<div class="sldv-pal-key" title="Elements only one engine runs; the rest run in both.">'
        + '<span><span class="eng pp">pp</span>pandapower only</span><span><span class="eng dss">dss</span>OpenDSS only</span></div>'
        + '<div class="sldv-pal-list"></div>';
    host.appendChild(el);
    const list = el.querySelector('.sldv-pal-list');
    const tiles = [];
    let armed = null;
    let symSet = 'iec';

    for (const g of readCatalog()) {
        const h = document.createElement('h4');
        h.textContent = g.title;
        const grid = document.createElement('div');
        grid.className = 'sldv-pal-grid';
        list.appendChild(h);
        list.appendChild(grid);
        for (const e of g.entries) {
            const t = document.createElement('button');
            t.type = 'button';
            t.className = 'sldv-tile';
            const ctl = CONTROLS[e.type];
            const eng = ENGINES[e.engine];
            t.title = `${ctl ? ctl[1] + '\n' + ctl[2] : e.title}${eng ? '\n' + eng.hint : ''}\nDrag onto the view, or click and then click where it goes.`;
            t.setAttribute('aria-label', ctl ? ctl[1] : e.title);
            const href = e.annot ? null : entryHref(e);
            if (ctl) {
                t.innerHTML = controlIcon(e.type, 26);
                t.classList.add('ctl');
                t.style.setProperty('--c', ctl[0]);
            } else if (e.annot) t.innerHTML = annotIcon(e.annot);
            else if (e.type === 'Bus' || e.type === 'DC Bus') t.innerHTML = `<span class="bar${e.type === 'DC Bus' ? ' dc' : ''}"></span>`;
            else if (href) { t.innerHTML = `<img src="${symbolFile(href, symSet)}" alt="">`; t.dataset.href = href; }
            else t.innerHTML = `<span class="txt">${e.title.replace(/[<>&]/g, '')}</span>`;
            if (eng) t.insertAdjacentHTML('beforeend', `<span class="eng ${e.engine}">${eng.mark}</span>`);
            grid.appendChild(t);
            t.addEventListener('pointerdown', (ev) => {
                if (ev.button !== 0) return;
                ev.preventDefault();
                onDragStart(e, ev, href);
            });
            t.addEventListener('click', () => {
                armed = armed === e ? null : e;
                tiles.forEach((x) => x.el.classList.toggle('armed', x.entry === armed));
                onArm(armed);
            });
            tiles.push({ el: t, entry: e, head: h, grid, text: `${e.title} ${e.type} ${g.title} ${e.tags} ${ctl ? ctl[1] : ''} ${eng ? eng.name : ''}`.toLowerCase() });
        }
    }
    // Bays: built-in, your own (kept in this browser), and Save selection. Rebuilt when you save or remove one.
    const bayHead = document.createElement('h4');
    bayHead.textContent = 'Bays';
    const bayGrid = document.createElement('div');
    bayGrid.className = 'sldv-pal-grid bays';
    list.insertBefore(bayGrid, list.querySelector('h4'));
    list.insertBefore(bayHead, bayGrid);
    const renderBays = () => {
        for (let i = tiles.length - 1; i >= 0; i--) if (tiles[i].grid === bayGrid) tiles.splice(i, 1);
        bayGrid.innerHTML = '';
        for (const e of bayEntries()) {
            const t = document.createElement('button');
            t.type = 'button';
            t.className = 'sldv-tile bay' + (e.userBay ? ' mine' : '') + (e.action ? ' act' : '');
            t.setAttribute('aria-label', e.title);
            if (e.action) {
                t.title = 'Save selection as a bay: select the elements and wires of a bay, then click here. Kept in this browser.';
                t.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
                t.addEventListener('click', () => onSaveBay && onSaveBay());
            } else {
                t.title = `${e.title}${e.userBay ? ` (your own: ${e.userBay.n} elements)` : ''}\nDrop it on a bus to hang it there, or on empty space to bring its own bus.\nDrag onto the view, or click and then click where it goes.`;
                t.innerHTML = e.bay ? bayIcon(e.bay) : `<span class="txt">${e.title.replace(/[<>&]/g, '')}</span>`;
                if (e.userBay) {
                    const x = document.createElement('span');
                    x.className = 'rm';
                    x.title = `Remove "${e.title}" from your bays`;
                    x.textContent = '×';
                    x.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); });
                    x.addEventListener('click', (ev) => { ev.stopPropagation(); if (onRemoveBay) onRemoveBay(e.userBay.name); });
                    t.appendChild(x);
                }
                t.addEventListener('pointerdown', (ev) => {
                    if (ev.button !== 0) return;
                    ev.preventDefault();
                    onDragStart(e, ev, null);
                });
                t.addEventListener('click', () => {
                    armed = armed === e ? null : e;
                    tiles.forEach((x) => x.el.classList.toggle('armed', x.entry === armed));
                    onArm(armed);
                });
            }
            bayGrid.appendChild(t);
            tiles.push({ el: t, entry: e, head: bayHead, grid: bayGrid, text: `${e.title} ${e.tags} bays`.toLowerCase() });
        }
    };
    renderBays();

    el.querySelector('input').addEventListener('input', (ev) => {
        const q = ev.target.value.trim().toLowerCase();
        for (const t of tiles) t.el.style.display = !q || t.text.includes(q) ? '' : 'none';
        for (const grid of list.querySelectorAll('.sldv-pal-grid')) {
            const any = [...grid.children].some((c) => c.style.display !== 'none');
            grid.style.display = any ? '' : 'none';
            grid.previousSibling.style.display = any ? '' : 'none';
        }
    });
    return {
        el,
        disarm() { armed = null; tiles.forEach((x) => x.el.classList.remove('armed')); },
        refreshBays() { renderBays(); },
        /** Draw the tiles in the diagram's symbol set ('iec' or 'ansi'). */
        setSymbolSet(set) {
            symSet = set;
            for (const img of el.querySelectorAll('.sldv-tile[data-href] img')) img.src = symbolFile(img.parentNode.dataset.href, set);
        },
        toggle(open) { el.classList.toggle('closed', open === undefined ? !el.classList.contains('closed') : !open); },
    };
}
