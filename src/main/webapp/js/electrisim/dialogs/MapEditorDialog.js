/**
 * MapEditorDialog - Dialog with embedded map for placing nodes and drawing cables
 * Generates electrical model with real cable lengths from geographic coordinates
 */

import { Dialog } from '../Dialog.js';
import { MapEditor, NODE_TYPES } from '../map/MapEditor.js';
import { mapToElectricalModel } from '../map/mapToElectricalModel.js';
import { attachBackdropCloseHandler } from '../utils/dialogStyles.js';

export class MapEditorDialog extends Dialog {
    constructor(editorUi) {
        super('Map Editor - Geographic Layout', 'Generate Electrical Model');
        this.ui = editorUi || window.App?.main?.editor?.editorUi;
        this.graph = this.ui?.editor?.graph;
        this.mapEditor = null;
    }

    show(callback) {
        this.callback = callback;
        this.ui = this.ui || window.App?.main?.editor?.editorUi;
        this.graph = this.ui?.editor?.graph;

        const container = document.createElement('div');
        Object.assign(container.style, {
            fontFamily: 'Arial, sans-serif',
            fontSize: '14px',
            width: '98vw',
            maxWidth: '2200px',
            height: '96vh',
            maxHeight: '1200px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            boxSizing: 'border-box'
        });

        // ---- layout: one slim top bar (tools, files, Generate), symbol palette on the left, map, one status line
        const FONT = "Inter, 'Segoe UI Variable Text', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
        Object.assign(container.style, {
            fontFamily: FONT, fontSize: '13px', color: '#1a1a2e',
            width: 'min(1600px, 96vw)', maxWidth: 'none', height: '92vh', maxHeight: 'none',
            display: 'flex', flexDirection: 'column', gap: '0', boxSizing: 'border-box'
        });
        if (!document.getElementById('electrisim-map-editor-css')) {
            const css = document.createElement('style');
            css.id = 'electrisim-map-editor-css';
            css.textContent = `
.me-bar{display:flex;align-items:center;gap:6px;padding:0 4px 8px;border-bottom:1px solid #e3e6ea;flex-shrink:0;min-width:0}
.me-title{font-weight:600;font-size:15px;margin-right:6px;white-space:nowrap}
.me-group{display:flex;gap:2px;padding:2px;background:#f1f3f5;border-radius:8px}
.me-sep{width:1px;height:24px;background:#dde1e6;margin:0 4px}
.me-ico{width:34px;height:34px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:6px;background:transparent;color:#3d4451;cursor:pointer;padding:0}
.me-ico:hover{background:#e4e7eb}
.me-ico.on{background:#fff;color:#1b5e20;box-shadow:0 0 0 1px #9ccc9c inset,0 1px 2px rgba(0,0,0,.08)}
.me-ico.danger:hover{background:#fdecea;color:#c62828}
.me-ico svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.me-help{font-weight:700;font-size:15px;text-decoration:none}
.me-grow{flex:1}
.me-btn{height:34px;padding:0 14px;border-radius:6px;border:1px solid #cfd4da;background:#fff;cursor:pointer;font:inherit;white-space:nowrap}
.me-btn:hover{background:#f5f6f7}
.me-btn.primary{border:0;background:#2e7d32;color:#fff;font-weight:600}
.me-btn.primary:hover{background:#27692a}
.me-body{flex:1;display:flex;min-height:0}
.me-pal{width:178px;flex-shrink:0;overflow-y:auto;padding:6px 8px 6px 0;border-right:1px solid #e3e6ea}
.me-gh{display:flex;align-items:center;gap:4px;width:100%;border:0;background:none;padding:8px 2px 4px;font:600 10.5px/1 ${FONT};letter-spacing:.05em;text-transform:uppercase;color:#6b7280;cursor:pointer;text-align:left}
.me-gh::before{content:'';border:4px solid transparent;border-top-color:#9aa1ab;margin-top:4px;transition:transform .15s}
.me-gh.shut::before{transform:rotate(-90deg);margin-top:0}
.me-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:3px}
.me-gh.shut+.me-grid{display:none}
.me-tile{display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 2px 4px;border:1px solid transparent;border-radius:6px;background:none;cursor:pointer;font:10px/1.15 ${FONT};color:#3d4451;min-height:56px}
.me-tile img{width:28px;height:28px;object-fit:contain}
.me-tile:hover{background:#f1f3f5}
.me-tile.on{background:#e8f5e9;border-color:#9ccc9c;color:#1b5e20}
.me-map{flex:1;position:relative;min-width:0}
.me-map #electrisim-map-editor-container{position:absolute;inset:0}
.me-area{position:absolute;top:10px;right:10px;z-index:1000;display:none;align-items:center;gap:6px;padding:8px 10px;background:#fff;border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.18);font-size:12px}
.me-area input{padding:3px 4px;border:1px solid #cfd4da;border-radius:4px;font:inherit}
.me-status{display:flex;gap:12px;align-items:center;padding:6px 4px 0;font-size:12px;color:#4b5563;flex-shrink:0;border-top:1px solid #e3e6ea;margin-top:0}
@media (max-width:1150px){.me-title,.me-long{display:none}}
@media (max-width:820px){.me-pal{width:120px}.me-grid{grid-template-columns:repeat(2,1fr)}}
.me-hint{flex:1;color:#1b5e20;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;
            document.head.appendChild(css);
        }
        const svg = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
        const ICON = {
            select: svg('<path d="M5 3l14 7.5-6.2 1.7L9.8 18.5z"/>'),
            cable: svg('<circle cx="5" cy="18" r="2.2"/><circle cx="19" cy="6" r="2.2"/><path d="M6.8 16.4L11 12.5l2.5 1.2 4-6"/>'),
            area: svg('<path d="M4 9l7-5 9 5-2.5 10.5L5.5 18z" stroke-dasharray="3 2.2"/><path d="M9 14l1.2-3 1.2 3M14 13l1.2-3 1.2 3"/>'),
            del: svg('<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/>'),
            save: svg('<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>'),
            open: svg('<path d="M12 16V5M7 9.5l5-5 5 5M5 20h14"/>'),
            keep: svg('<path d="M7 3.5h10v17l-5-3.5-5 3.5z"/>'),
            restore: svg('<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.5 4v4.5H8"/><path d="M12 8v4.3l3 1.8"/>')
        };
        const HINT = {
            select: 'Select / pan: click a node, cable or area to select it (Ctrl or Shift to add); drag a node to move it; Delete removes the selection.',
            add_node: 'Click the map to place it. Pick another symbol, or Select (Esc) when done.',
            draw_cable: 'Cable: click the start node, then optional bend points on the map, then the end node. Esc cancels.',
            draw_area: 'Wind farm area: click to add corners, click the first corner again to close it. Esc cancels.'
        };

        const bar = document.createElement('div');
        bar.className = 'me-bar';
        container.appendChild(bar);
        const title = document.createElement('span');
        title.className = 'me-title';
        title.textContent = 'Map Editor';
        bar.appendChild(title);

        const iconBtn = (parent, key, tip, onclick, extra) => {
            const b = document.createElement('button');
            b.className = 'me-ico' + (extra ? ' ' + extra : '');
            b.innerHTML = ICON[key];
            b.title = tip;
            b.setAttribute('aria-label', tip);
            b.onclick = onclick;
            parent.appendChild(b);
            return b;
        };
        const tools = document.createElement('div');
        tools.className = 'me-group';
        bar.appendChild(tools);
        const tiles = [];
        const hintEl = document.createElement('span');
        // the highlighted tool follows the editor's mode
        const syncTool = (mode, tile) => {
            [selectBtn, drawCableBtn, drawAreaBtn].forEach((b) => b.classList.remove('on'));
            tiles.forEach((t) => t.classList.toggle('on', t === tile));
            ({ select: selectBtn, draw_cable: drawCableBtn, draw_area: drawAreaBtn })[mode]?.classList.add('on');
            hintEl.textContent = HINT[mode] || '';
            if (mode !== 'select') areaPanel.style.display = 'none';
        };
        const selectBtn = iconBtn(tools, 'select', 'Select / pan (Esc)', () => { this.mapEditor?.setMode('select'); syncTool('select'); });
        const drawCableBtn = iconBtn(tools, 'cable', 'Draw cable: start node, optional bend points, end node. Length comes from the map.', () => {
            this.mapEditor?.setMode('draw_cable');
            if (this.mapEditor) this.mapEditor.cableDrawFrom = null;
            syncTool('draw_cable');
        });
        const drawAreaBtn = iconBtn(tools, 'area', 'Draw wind farm area, then fill it with turbines', () => {
            this.mapEditor?.setDefaultNodeType(NODE_TYPES.OFFSHORE_WIND_TURBINE);
            this.mapEditor?.setMode('draw_area');
            if (this.mapEditor) this.mapEditor.areaDrawPoints = [];
            syncTool('draw_area');
        });
        iconBtn(tools, 'del', 'Delete selected (Delete key)', () => this._deleteSelected(), 'danger');

        const sepA = document.createElement('span'); sepA.className = 'me-sep'; bar.appendChild(sepA);
        const files = document.createElement('div');
        files.className = 'me-group';
        bar.appendChild(files);
        iconBtn(files, 'save', 'Save map to a file (.json)', () => this._saveMap());
        iconBtn(files, 'open', 'Open a map file (.json)', () => this._loadMapClick());
        iconBtn(files, 'keep', 'Keep map in this browser (survives refresh)', () => this._saveToLocal());
        iconBtn(files, 'restore', 'Restore the map kept in this browser', () => this._loadFromLocal());
        const loadInput = document.createElement('input');
        loadInput.type = 'file';
        loadInput.accept = '.json,application/json';
        loadInput.style.display = 'none';
        loadInput.onchange = (e) => this._loadMapFile(e);
        bar.appendChild(loadInput);
        this._loadInput = loadInput;
        const help = document.createElement('a');
        help.className = 'me-ico me-help';
        help.href = 'https://electrisim.com/documentation.html#maps';
        help.target = '_blank';
        help.rel = 'noopener noreferrer';
        help.textContent = '?';
        help.title = 'Map Editor documentation';
        bar.appendChild(help);

        const grow = document.createElement('span'); grow.className = 'me-grow'; bar.appendChild(grow);
        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'me-btn';
        cancelBtn.textContent = 'Close';
        cancelBtn.onclick = () => this._close();
        bar.appendChild(cancelBtn);
        const generateBtn = document.createElement('button');
        generateBtn.className = 'me-btn primary';
        generateBtn.innerHTML = 'Generate<span class="me-long"> Electrical Model</span>';
        generateBtn.title = 'Generate Electrical Model: build the single-line diagram from the map, with cable lengths from the coordinates';
        generateBtn.onclick = () => this._generateModel();
        bar.appendChild(generateBtn);

        // ---- palette: the canvas's own IEC symbols, grouped
        const body = document.createElement('div');
        body.className = 'me-body';
        container.appendChild(body);
        const pal = document.createElement('div');
        pal.className = 'me-pal';
        body.appendChild(pal);
        const T = NODE_TYPES;
        const GROUPS = [
            ['Sources', [[T.OFFSHORE_WIND_TURBINE, 'Wind turbine', 'wind-turbine', 'Offshore wind turbine: static generator, 0.69 kV bus, 0.69/66 kV transformer and 66 kV bus'],
                [T.WIND_TURBINE, 'Generator', 'generator'], [T.ONSHORE_GRID, 'External grid', 'ext-grid'],
                [T.STATIC_GENERATOR, 'Static gen', 'static-gen'], [T.SOURCE_DC, 'Source DC', 'source-dc']]],
            ['Buses and transformers', [[T.BUS, 'Bus', 'bus'], [T.OFFSHORE_SUBSTATION, 'Offshore substation', 'transformer', 'Offshore substation (66 kV collection to export voltage); place it at least the minimum distance from the turbines'],
                [T.TRANSFORMER_3W, '3W transformer', '3w-transformer']]],
            ['Compensation', [[T.SHUNT_REACTOR, 'Shunt reactor', 'shunt'], [T.CAPACITOR, 'Capacitor', 'capacitor'], [T.GROUND, 'Ground', 'grounding-transformer']]],
            ['Loads and impedances', [[T.LOAD, 'Load', 'load'], [T.LOAD_ASYMMETRIC, 'Asym. load', 'asym-load'], [T.IMPEDANCE, 'Impedance', 'impedance'],
                [T.WARD, 'Ward', 'ward'], [T.EXTENDED_WARD, 'Ext. ward', 'ext-ward']]],
            ['Machines and storage', [[T.MOTOR, 'Motor', 'motor'], [T.STORAGE, 'Storage', 'storage']]],
            ['FACTS, DC and switching', [[T.SVC, 'SVC', 'svc'], [T.TCSC, 'TCSC', 'tcsc'], [T.SSC, 'SSC', 'ssc'], [T.DC_LINE, 'DC line', 'dc-line'],
                [T.DC_BUS, 'DC bus', 'dc-bus'], [T.LOAD_DC, 'Load DC', 'load-dc'], [T.SWITCH, 'Switch', 'switch'], [T.VSC, 'VSC', 'vsc'], [T.B2B_VSC, 'B2B VSC', 'b2b-vsc']]],
            ['OpenDSS', [[T.PVSYSTEM, 'PV system', 'pv']]]
        ];
        GROUPS.forEach(([name, items]) => {
            const gh = document.createElement('button');
            gh.className = 'me-gh';
            gh.textContent = name;
            gh.onclick = () => gh.classList.toggle('shut');
            pal.appendChild(gh);
            const grid = document.createElement('div');
            grid.className = 'me-grid';
            pal.appendChild(grid);
            items.forEach(([type, label, sym, tip]) => {
                if (!type) return;
                const t = document.createElement('button');
                t.className = 'me-tile';
                t.title = (tip || label) + ' - click, then click the map to place';
                t.innerHTML = `<img src="images/electrical/sym-${sym}.svg" alt=""><span>${label}</span>`;
                t.onclick = () => {
                    this.mapEditor?.setDefaultNodeType(type);
                    this.mapEditor?.setMode('add_node');
                    syncTool('add_node', t);
                    hintEl.textContent = label + ': ' + HINT.add_node;
                };
                tiles.push(t);
                grid.appendChild(t);
            });
        });

        const mapWrap = document.createElement('div');
        mapWrap.className = 'me-map';
        body.appendChild(mapWrap);
        const mapContainer = document.createElement('div');
        mapContainer.id = 'electrisim-map-editor-container';
        mapWrap.appendChild(mapContainer);

        // turbines for a selected area: a card over the map
        const areaPanel = document.createElement('div');
        areaPanel.className = 'me-area';
        areaPanel.innerHTML = '<b style="color:#1565c0">Area</b>';
        const turbineCountInput = document.createElement('input');
        turbineCountInput.type = 'number'; turbineCountInput.min = '1'; turbineCountInput.max = '500'; turbineCountInput.value = '66';
        turbineCountInput.style.width = '56px';
        turbineCountInput.title = 'Number of wind turbines';
        const minDistInput = document.createElement('input');
        minDistInput.type = 'number'; minDistInput.min = '0.2'; minDistInput.step = '0.1'; minDistInput.value = '1';
        minDistInput.style.width = '56px';
        minDistInput.title = 'Minimum distance between turbines (km)';
        const placeTurbinesBtn = document.createElement('button');
        placeTurbinesBtn.className = 'me-btn primary';
        placeTurbinesBtn.style.height = '28px';
        placeTurbinesBtn.textContent = 'Place turbines';
        placeTurbinesBtn.onclick = () => {
            const areas = this.mapEditor?.selectedAreas;
            if (!areas || areas.size === 0) return;
            const count = Math.max(1, parseInt(turbineCountInput.value, 10) || 66);
            const minDist = Math.max(0.2, parseFloat(minDistInput.value) || 1);
            for (const areaId of areas) {
                const added = this.mapEditor.placeTurbinesInArea(areaId, count, minDist);
                if (added.length < count) {
                    alert(`Placed ${added.length} of ${count} turbines. Area may be too small for ${count} turbines with ${minDist} km spacing.`);
                }
            }
            this.mapEditor?.setMode('select');
            this.mapEditor?._clearSelection();
            syncTool('select');
        };
        areaPanel.appendChild(turbineCountInput);
        areaPanel.appendChild(document.createTextNode('turbines, at least'));
        areaPanel.appendChild(minDistInput);
        areaPanel.appendChild(document.createTextNode('km apart'));
        areaPanel.appendChild(placeTurbinesBtn);
        mapWrap.appendChild(areaPanel);

        const statusBar = document.createElement('div');
        statusBar.className = 'me-status';
        container.appendChild(statusBar);
        hintEl.className = 'me-hint';
        statusBar.appendChild(hintEl);
        const status = document.createElement('span');
        status.id = 'map-editor-status';
        status.textContent = 'Nodes: 0 | Cables: 0';
        statusBar.appendChild(status);
        syncTool('select');
        this._syncTool = syncTool;
        // the map re-measures whenever its pane changes size (window resize, palette group folded)
        if (window.ResizeObserver) {
            this._resizeObs = new ResizeObserver(() => this.mapEditor?.map?.invalidateSize());
            this._resizeObs.observe(mapWrap);
        }

        this._showAsModal(container);

        this._keyHandler = (e) => {
            if (e.key === 'Escape') {
                if (this.mapEditor?.cancelCableDraw() || this.mapEditor?.cancelAreaDraw()) {
                    e.preventDefault();
                } else if (this.mapEditor && this.mapEditor.mode !== 'select') {
                    e.preventDefault();
                    this.mapEditor.setMode('select');
                }
                this._syncTool?.('select');
            } else if ((e.key === 'Delete' || e.key === 'Backspace') && !e.target.matches('input, textarea')) {
                e.preventDefault();
                this._deleteSelected();
            }
        };
        document.addEventListener('keydown', this._keyHandler);

        const updateStatus = (text) => {
            const statusEl = document.getElementById('map-editor-status');
            if (statusEl) statusEl.textContent = text;
        };

        requestAnimationFrame(() => {
            try {
                this.mapEditor = new MapEditor('electrisim-map-editor-container', {
                    defaultCenter: [54.5, 8.0],
                    defaultZoom: 8
                }).init();
                this.mapEditor.on('change', (data) => {
                    updateStatus(`Nodes: ${data.nodes.length} | Cables: ${data.cables.length} | Areas: ${data.areas?.length ?? 0}`);
                });
                this.mapEditor.on('selectionChange', () => {
                    const n = this.mapEditor?.selectedNodes?.size ?? 0;
                    const c = this.mapEditor?.selectedCables?.size ?? 0;
                    const a = this.mapEditor?.selectedAreas?.size ?? 0;
                    const data = this.mapEditor?.getData();
                    const base = data ? `Nodes: ${data.nodes.length} | Cables: ${data.cables.length} | Areas: ${data.areas?.length ?? 0}` : '';
                    const sel = (n + c + a) > 0 ? ` | Selected: ${n} node(s), ${c} cable(s), ${a} area(s)` : '';
                    updateStatus(base + sel);
                    areaPanel.style.display = a > 0 ? 'flex' : 'none';
                });
                this.mapEditor.on('cableDrawStart', (node) => {
                    updateStatus(`Cable from ${node.name}: Length 0.00 km — Click map for intermediate points, or click end node to finish. Esc to cancel.`);
                });
                this.mapEditor.on('cableDrawUpdate', (lengthKm) => {
                    const from = this.mapEditor?.nodes.get(this.mapEditor?.cableDrawFrom);
                    if (from) {
                        updateStatus(`Cable from ${from.name}: Length ${lengthKm.toFixed(2)} km — Click map for intermediate points, or click end node to finish. Esc to cancel.`);
                    }
                });
                this.mapEditor.on('cableDrawEnd', () => {
                    const data = this.mapEditor.getData();
                    updateStatus(`Nodes: ${data.nodes.length} | Cables: ${data.cables.length} | Areas: ${data.areas?.length ?? 0}`);
                    syncTool('select');
                });
                this.mapEditor.on('areaDrawn', (area) => {
                    syncTool('select');
                    const data = this.mapEditor.getData();
                    updateStatus(`Nodes: ${data.nodes.length} | Cables: ${data.cables.length} | Areas: ${data.areas?.length ?? 0}`);
                    this._showPlaceTurbinesDialog(area, updateStatus);
                });
                this.mapEditor.on('nodeAdded', (node) => {
                    if (node.type === NODE_TYPES.OFFSHORE_SUBSTATION) {
                        const turbines = this.mapEditor.getData().nodes.filter(n => n.type === NODE_TYPES.OFFSHORE_WIND_TURBINE);
                        if (turbines.length > 0) {
                            this.mapEditor.runAutoCableRouting();
                            const data = this.mapEditor.getData();
                            updateStatus(`Nodes: ${data.nodes.length} | Cables: ${data.cables.length} | Areas: ${data.areas?.length ?? 0} — 66 kV cable routing applied.`);
                        }
                    }
                });
            } catch (err) {
                console.error('MapEditor init error:', err);
                alert('Failed to initialize map. Make sure Leaflet is loaded.');
            }
        });
    }

    _showAsModal(container) {
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:10000;';
        const box = document.createElement('div');
        box.style.cssText = 'background:#fff;border-radius:10px;padding:10px 12px;max-height:96vh;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.25);';
        box.appendChild(container);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        this.modalOverlay = overlay;
        attachBackdropCloseHandler(overlay, box, () => this._close());
    }

    _saveMap() {
        if (!this.mapEditor) return;
        const data = this.mapEditor.getData();
        const json = JSON.stringify({
            version: 1,
            savedAt: new Date().toISOString(),
            ...data
        }, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `electrisim-map-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
    }

    _loadMapClick() {
        this._loadInput?.click();
    }

    _loadMapFile(e) {
        const file = e.target?.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            try {
                const data = JSON.parse(ev.target?.result || '{}');
                const nodes = data.nodes || [];
                const cables = data.cables || [];
                const areas = data.areas || [];
                if (nodes.length === 0 && cables.length === 0 && areas.length === 0) {
                    alert('File contains no map data.');
                    return;
                }
                this.mapEditor?.loadData({ nodes, cables, areas });
            } catch (err) {
                console.error('Load map error:', err);
                alert('Invalid map file: ' + (err.message || 'parse error'));
            }
            e.target.value = '';
        };
        reader.readAsText(file);
    }

    static get LOCAL_STORAGE_KEY() { return 'electrisim-map-editor-data'; }

    _saveToLocal() {
        if (!this.mapEditor) return;
        try {
            const data = this.mapEditor.getData();
            const json = JSON.stringify({
                version: 1,
                savedAt: new Date().toISOString(),
                ...data
            });
            localStorage.setItem(MapEditorDialog.LOCAL_STORAGE_KEY, json);
            alert('Map saved to browser storage.');
        } catch (err) {
            console.error('Save to local error:', err);
            alert('Failed to save: ' + (err.message || 'storage error'));
        }
    }

    _loadFromLocal() {
        try {
            const json = localStorage.getItem(MapEditorDialog.LOCAL_STORAGE_KEY);
            if (!json) {
                alert('No saved map found in browser storage.');
                return;
            }
            const data = JSON.parse(json);
            const nodes = data.nodes || [];
            const cables = data.cables || [];
            const areas = data.areas || [];
            if (nodes.length === 0 && cables.length === 0 && areas.length === 0) {
                alert('Saved map is empty.');
                return;
            }
            this.mapEditor?.loadData({ nodes, cables, areas });
        } catch (err) {
            console.error('Load from local error:', err);
            alert('Failed to load: ' + (err.message || 'parse error'));
        }
    }

    _generateModel() {
        if (!this.mapEditor || !this.graph) {
            alert('Map or graph not ready.');
            return;
        }
        const data = this.mapEditor.getData();
        if (data.nodes.length === 0) {
            alert('Add at least one node to the map.');
            return;
        }
        try {
            const point = { x: 100, y: 100 };
            if (this.graph.getView()) {
                const tr = this.graph.getView().translate;
                const s = this.graph.getView().scale;
                point.x = 100 + tr.x * s;
                point.y = 100 + tr.y * s;
            }
            mapToElectricalModel(this.graph, data, point);
            this._close();
            if (this.callback) this.callback(data);
        } catch (err) {
            console.error('mapToElectricalModel error:', err);
            alert('Error generating model: ' + err.message);
        }
    }

    _deleteSelected() {
        if (!this.mapEditor) return;
        this.mapEditor.deleteSelected();
    }

    _showPlaceTurbinesDialog(area, updateStatus) {
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;z-index:10001;';
        const box = document.createElement('div');
        box.style.cssText = 'background:#fff;border-radius:8px;padding:16px;min-width:280px;box-shadow:0 4px 20px rgba(0,0,0,0.2);';
        box.innerHTML = `<div style="font-weight:600;margin-bottom:12px;color:#1565c0;">Place wind turbines in ${area.id}</div>`;
        const countLabel = document.createElement('label');
        countLabel.style.cssText = 'display:block;margin-bottom:4px;font-size:12px;';
        countLabel.textContent = 'Number of turbines:';
        const countInput = document.createElement('input');
        countInput.type = 'number';
        countInput.min = '1';
        countInput.max = '500';
        countInput.value = '66';
        countInput.style.cssText = 'width:80px;padding:6px;margin-bottom:12px;';
        const distLabel = document.createElement('label');
        distLabel.style.cssText = 'display:block;margin-bottom:4px;font-size:12px;';
        distLabel.textContent = 'Minimum distance (km):';
        const distInput = document.createElement('input');
        distInput.type = 'number';
        distInput.min = '0.2';
        distInput.step = '0.1';
        distInput.value = '1';
        distInput.style.cssText = 'width:80px;padding:6px;margin-bottom:16px;';
        const btnRow = document.createElement('div');
        btnRow.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';
        const cancelBtn = document.createElement('button');
        cancelBtn.textContent = 'Skip';
        cancelBtn.style.cssText = 'padding:6px 14px;cursor:pointer;border:1px solid #ccc;border-radius:4px;background:#fff;';
        cancelBtn.onclick = () => {
            document.body.removeChild(overlay);
        };
        const placeBtn = document.createElement('button');
        placeBtn.textContent = 'Place Turbines';
        placeBtn.style.cssText = 'padding:6px 14px;cursor:pointer;border:none;border-radius:4px;background:#4caf50;color:#fff;font-weight:600;';
        placeBtn.onclick = () => {
            const count = Math.max(1, parseInt(countInput.value, 10) || 66);
            const minDist = Math.max(0.2, parseFloat(distInput.value) || 1);
            const added = this.mapEditor.placeTurbinesInArea(area.id, count, minDist);
            document.body.removeChild(overlay);
            if (updateStatus) {
                updateStatus('Please place one or more offshore substations on the map. Once placed, I will automatically calculate and draw the optimal 66 kV cable routing.');
            }
            if (added.length < count) {
                alert(`Placed ${added.length} of ${count} turbines. The area may be too small for ${count} turbines with ${minDist} km spacing.`);
            }
        };
        box.appendChild(countLabel);
        box.appendChild(countInput);
        box.appendChild(distLabel);
        box.appendChild(distInput);
        btnRow.appendChild(cancelBtn);
        btnRow.appendChild(placeBtn);
        box.appendChild(btnRow);
        overlay.appendChild(box);
        attachBackdropCloseHandler(overlay, box, () => document.body.removeChild(overlay));
        document.body.appendChild(overlay);
    }

    _close() {
        this._resizeObs?.disconnect();
        this._resizeObs = null;
        if (this._keyHandler) {
            document.removeEventListener('keydown', this._keyHandler);
            this._keyHandler = null;
        }
        if (this.mapEditor) {
            this.mapEditor.destroy();
            this.mapEditor = null;
        }
        if (this.modalOverlay && this.modalOverlay.parentNode) {
            this.modalOverlay.parentNode.removeChild(this.modalOverlay);
        }
        this.modalOverlay = null;
    }
}
