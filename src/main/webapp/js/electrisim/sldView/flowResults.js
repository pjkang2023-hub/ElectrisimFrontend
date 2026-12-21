/**
 * Load-flow results drawn in the new SLD view (SLD plan phase 3): the voltage heat map and the P / Q
 * flow arrows, still or moving along the wires.
 *
 * The old canvas draws these as screen overlays (results/loadFlowColouring.js, loadFlowAnimation.js)
 * fed with the load flow's result. This module listens to the same calls, keeps that result, and
 * draws it again in the view's own coordinates, following the same Colour and Animate switches
 * (the Power flow legend). It reads the model only; nothing here edits it.
 */

const SVG = 'http://www.w3.org/2000/svg';
const COLOR_P = '#F9A825';
const COLOR_Q = '#1565C0';
const FLOW_EPS = 0.001;
const HEAT_RADIUS_PX = 110;
const MAX_ANIMATED = 600;        // moving arrows; above this the arrows stand still (SMIL cost)

// ---------- the shared result (one per page, whichever view is open) ----------

const hub = { json: null, listeners: new Set() };

function notify() { for (const fn of hub.listeners) { try { fn(); } catch (e) { console.warn('SLD view: flow results', e); } } }

/** Hook the old overlays' start / stop / toggle calls once, so a result is kept even before a view opens. */
function installHooks() {
    if (window.__sldFlowHooks || typeof window.startLoadFlowPowerAnimation !== 'function') return;
    window.__sldFlowHooks = true;
    const wrap = (name, after) => {
        const orig = window[name];
        if (typeof orig !== 'function') return false;
        window[name] = function (...args) {
            const r = orig.apply(this, args);
            try { after(...args); } catch (e) { console.warn('SLD view: hook ' + name, e); }
            return r;
        };
        return true;
    };
    const keep = (graph, json) => { if (json) { hub.json = json; notify(); } };
    wrap('startLoadFlowPowerAnimation', keep);
    wrap('startLoadFlowDiagramColour', keep);
    wrap('stopLoadFlowPowerAnimation', () => { hub.json = null; notify(); });
    wrap('setLoadFlowDiagramColour', () => notify());
    // The legend's Animate switch calls a function the module keeps to itself: follow the checkbox.
    document.addEventListener('change', (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest('#electrisim-loadflow-animation-legend')) setTimeout(notify, 0);
    }, true);
}

// The old overlay scripts load before the view modules; hook as soon as this module loads.
if (typeof window !== 'undefined') {
    installHooks();
    if (!window.__sldFlowHooks) {
        if (document.readyState === 'complete') setTimeout(installHooks, 0);
        else window.addEventListener('load', installHooks, { once: true });
    }
}

const pref = (fn) => typeof window[fn] === 'function' && !!window[fn]();

// ---------- reading the result against the model ----------

const semanticId = (c) => String((c && c.mxObjectId) || '').replace('#', '_');
const isLine = (c) => /(?:^|;)shapeELXXX=Line(?:;|$)/.test(String((c && c.style) || ''));

function voltageRgb(vm) {
    const d = Math.abs(Number(vm) - 1);
    if (!isFinite(d)) return [160, 170, 160];
    const stops = [[0, [56, 196, 72]], [0.03, [120, 210, 60]], [0.05, [230, 210, 40]], [0.08, [235, 140, 30]], [0.1, [210, 50, 45]]];
    if (d >= stops[stops.length - 1][0]) return stops[stops.length - 1][1];
    for (let i = 1; i < stops.length; i++) {
        if (d <= stops[i][0]) {
            const [a, ca] = stops[i - 1], [b, cb] = stops[i];
            const t = (d - a) / (b - a);
            return ca.map((v, k) => Math.round(v + (cb[k] - v) * t));
        }
    }
    return stops[0][1];
}

function centreOf(view, cell) {
    const n = cell && view.nodes.get(cell.id);
    if (!n || !n.item) return null;
    const it = n.item;
    return { x: it.x + it.w / 2, y: it.y + it.h / 2 };
}

function wirePoints(view, edge) {
    const n = edge && view.nodes.get(edge.id);
    const pts = n && n.item && n.item.points;
    return pts && pts.length >= 2 ? pts.map((p) => ({ x: p.x, y: p.y })) : null;
}

const d2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** The drawn path of a branch: its wire, or the two wires of a line symbol or transformer through it. */
function branchPath(view, cell) {
    const model = view.model;
    if (model.isEdge(cell)) return wirePoints(view, cell);
    const c = centreOf(view, cell);
    const wires = (model.getEdges(cell) || []).map((e) => wirePoints(view, e)).filter(Boolean);
    if (!c || !wires.length) return null;
    const toward = (pts) => (d2(pts[0], c) < d2(pts[pts.length - 1], c) ? pts.slice().reverse() : pts);   // ends at the symbol
    if (wires.length === 1) return toward(wires[0]);
    const a = toward(wires[0]), b = toward(wires[1]).slice().reverse();                                 // b starts at it
    return a.concat([c], b);
}

function reactiveKind(qFrom, qTo) {
    return (Number(qFrom) || 0) + (Number(qTo) || 0) >= 0 ? 'inductive' : 'capacitive';
}

/** Branches with flow: { path (from the P sending end), pScale, qScale, qForward, qKind }. */
function collectSpecs(view, json) {
    const graph = view.graph, model = view.model;
    if (typeof window.buildGraphCellLookupMap !== 'function' || typeof window.resolveGraphCellForResult !== 'function'
        || typeof window.resolveBranchFlowDirection !== 'function') return [];
    const map = window.buildGraphCellLookupMap(graph);
    const bySem = new Map();
    for (const c of Object.values(model.cells || {})) if (c && c.mxObjectId) bySem.set(semanticId(c), c);
    const lines = json.lines || [], trafos = json.transformers || [], switches = json.switches || [];
    const all = lines.concat(trafos, switches);
    const maxOf = (keys) => all.reduce((m, r) => Math.max(m, ...keys.map((k) => Math.abs(Number(r[k])) || 0)), 0);
    const maxP = maxOf(['p_from_mw', 'p_to_mw', 'p_hv_mw', 'p_lv_mw']);
    const maxQ = maxOf(['q_from_mvar', 'q_to_mvar', 'q_hv_mvar', 'q_lv_mvar']);
    const scale = (v, mx) => (mx > 0 ? Math.sqrt(Math.min(1, Math.abs(v) / mx)) : 0.5);
    const specs = [];
    const add = (row, k) => {
        let cell;
        try { cell = window.resolveGraphCellForResult(map, row, graph); } catch (_) { cell = null; }
        if (!cell || !model.contains(cell)) return;
        // the cell the direction is read against, as the old canvas does
        const drawable = cell.edge || isLine(cell) ? cell : ((model.getEdges(cell) || [])[0] || cell);
        const pDir = window.resolveBranchFlowDirection(row, drawable, model, { pFromKey: k.pf, pToKey: k.pt });
        const qDir = window.resolveBranchFlowDirection(row, drawable, model, { pFromKey: k.qf, pToKey: k.qt });
        const pMag = pDir && pDir.hasFlow ? Number(pDir.pMw) : 0;
        const qf = Number(row[k.qf]) || 0, qt = Number(row[k.qt]) || 0;
        const qMag = qDir && qDir.hasFlow ? Math.max(Math.abs(qf), Math.abs(qt)) : 0;
        if (pMag < FLOW_EPS && qMag < FLOW_EPS) return;
        let path = branchPath(view, cell);
        if (!path || path.length < 2) return;
        // run the path from the bus the active power leaves
        const from = centreOf(view, bySem.get(pDir && pDir.flowFromId));
        if (from && d2(path[path.length - 1], from) < d2(path[0], from)) path = path.slice().reverse();
        let qForward = true;
        const qFrom = centreOf(view, bySem.get(qDir && qDir.flowFromId));
        if (qFrom) qForward = d2(path[0], qFrom) <= d2(path[path.length - 1], qFrom);
        specs.push({ path, pMag, qMag, pScale: scale(pMag, maxP), qScale: scale(qMag, maxQ), qForward, qKind: reactiveKind(qf, qt) });
    };
    const lk = { pf: 'p_from_mw', pt: 'p_to_mw', qf: 'q_from_mvar', qt: 'q_to_mvar' };
    lines.forEach((r) => add(r, lk));
    trafos.forEach((r) => add(r, { pf: 'p_hv_mw', pt: 'p_lv_mw', qf: 'q_hv_mvar', qt: 'q_lv_mvar' }));
    switches.forEach((r) => { if (!(r.closed === false || r.closed === 'false')) add(r, lk); });
    return specs;
}

// ---------- drawing ----------

const f2 = (v) => Math.round(v * 100) / 100;
const pathD = (pts) => 'M' + pts.map((p) => f2(p.x) + ' ' + f2(p.y)).join('L');

function lengthOf(pts) {
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += Math.sqrt(d2(pts[i], pts[i - 1]));
    return L;
}

function pointAt(pts, dist) {
    for (let i = 1; i < pts.length; i++) {
        const seg = Math.sqrt(d2(pts[i], pts[i - 1]));
        if (dist <= seg || i === pts.length - 1) {
            const t = seg ? Math.min(1, dist / seg) : 0;
            return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t,
                angle: Math.atan2(pts[i].y - pts[i - 1].y, pts[i].x - pts[i - 1].x) * 180 / Math.PI };
        }
        dist -= seg;
    }
    return null;
}

/** One chevron (and, for Q, its coil or bars) drawn at the origin pointing along +x. */
function chevron(size, color, side, kind) {
    const w = size * 1.35, h = size;
    let tail = '';
    const sw = f2(size * 0.12);
    if (kind === 'inductive') {
        const s = f2(Math.max(size * 0.32, 0.1)), x0 = f2(-w / 2 - s * 4.2);
        tail = `<path d="M${x0} 0a${s} ${s} 0 1 0 ${f2(s * 2)} 0a${s} ${s} 0 1 0 ${f2(s * 2)} 0" fill="none" stroke="${color}" stroke-width="${sw}"/>`;
    } else if (kind === 'capacitive') {
        const hh = f2(size * 0.42), x1 = f2(-w / 2 - size * 0.85), x2 = f2(-w / 2 - size * 0.35);
        tail = `<path d="M${x1} ${-hh}V${hh}M${x2} ${-hh}V${hh}" fill="none" stroke="${color}" stroke-width="${sw}"/>`;
    }
    return `<g transform="translate(0 ${f2(side)})"><polygon points="${f2(w / 2)},0 ${f2(-w / 2)},${f2(-h / 2)} ${f2(-w / 2)},${f2(h / 2)}" fill="${color}" opacity="0.92"/>${tail}</g>`;
}

function drawFlow(layer, specs, viewScale, animate) {
    const px = 1 / Math.max(viewScale, 0.02);      // one screen pixel in diagram units
    const countOf = (len) => Math.max(2, Math.min(5, Math.floor(len * viewScale / 80)));
    let total = 0;
    if (animate) for (const s of specs) total += countOf(lengthOf(s.path)) * ((s.pMag >= FLOW_EPS) + (s.qMag >= FLOW_EPS));
    const moving = animate && total <= MAX_ANIMATED;
    layer.dataset.moving = moving ? '1' : (animate ? 'capped' : '0');
    const out = [];
    for (const s of specs) {
        const len = lengthOf(s.path);
        if (len * viewScale < 8) continue;
        const flows = [];
        if (s.pMag >= FLOW_EPS) flows.push({ pts: s.path, color: COLOR_P, scale: s.pScale, side: -7 * px, kind: null });
        if (s.qMag >= FLOW_EPS) flows.push({ pts: s.qForward ? s.path : s.path.slice().reverse(), color: COLOR_Q, scale: s.qScale, side: s.qForward ? 7 * px : -7 * px, kind: s.qKind });
        for (const f of flows) {
            const size = (7 + f.scale * 7) * px;
            const mark = chevron(size, f.color, f.side, f.kind);
            if (!moving) {
                const p = pointAt(f.pts, len / 3);      // clear of the result box, which sits at the middle
                if (p) out.push(`<g transform="translate(${f2(p.x)} ${f2(p.y)}) rotate(${f2(p.angle)})">${mark}</g>`);
                continue;
            }
            const count = countOf(len);
            const speed = (0.12 + f.scale * 0.16) * 0.28;     // path lengths per second, as on the old canvas
            const dur = Math.max(1.2, 1 / speed);
            const d = pathD(f.pts);
            for (let i = 0; i < count; i++) {
                out.push(`<g>${mark}<animateMotion dur="${f2(dur)}s" begin="${f2(-dur * i / count)}s" repeatCount="indefinite" rotate="auto" path="${d}"/></g>`);
            }
        }
    }
    layer.innerHTML = out.join('');
}

function drawHeat(view, layer, defs, json) {
    const graph = view.graph;
    layer.textContent = '';
    for (const g of defs.querySelectorAll('radialGradient[id^="sldv-heat-"]')) g.remove();
    if (typeof window.buildGraphCellLookupMap !== 'function' || typeof window.resolveGraphCellForResult !== 'function') return;
    const map = window.buildGraphCellLookupMap(graph);
    const r = HEAT_RADIUS_PX / Math.max(view.scale, 0.02);
    const grads = new Map();
    const out = [];
    for (const row of json.busbars || json.buses || []) {
        const vm = Number(row.vm_pu);
        if (!isFinite(vm)) continue;
        let cell;
        try { cell = window.resolveGraphCellForResult(map, row, graph); } catch (_) { cell = null; }
        const c = centreOf(view, cell);
        if (!c) continue;
        const rgb = voltageRgb(vm);
        const key = rgb.join('-');
        if (!grads.has(key)) grads.set(key, rgb);
        out.push(`<circle cx="${f2(c.x)}" cy="${f2(c.y)}" r="${f2(r)}" fill="url(#sldv-heat-${key})"/>`);
    }
    defs.insertAdjacentHTML('beforeend', [...grads].map(([key, [R, G, B]]) =>
        `<radialGradient id="sldv-heat-${key}"><stop offset="0.08" stop-color="rgb(${R},${G},${B})" stop-opacity="0.55"/>`
        + `<stop offset="0.55" stop-color="rgb(${R},${G},${B})" stop-opacity="0.28"/><stop offset="1" stop-color="rgb(${R},${G},${B})" stop-opacity="0"/></radialGradient>`).join(''));
    layer.innerHTML = out.join('');
}

/**
 * Draw the kept load-flow result in a view, and again whenever the result, the switches, the model
 * or the zoom changes. Returns { redraw, destroy }.
 */
export function attachFlowResults(view) {
    installHooks();
    const defs = view.svg.querySelector('defs');
    let specs = null, specsFor = null, timer = 0, zoomTimer = 0;
    const draw = () => {
        timer = 0;
        const json = hub.json;
        if (!json || !view.svg.isConnected) { view.flowLayer.textContent = ''; view.heatLayer.textContent = ''; specs = null; return; }
        if (!specs || specsFor !== json) {
            try { specs = collectSpecs(view, json); } catch (e) { console.warn('SLD view: flow arrows', e); specs = []; }
            specsFor = json;
        }
        drawFlow(view.flowLayer, specs, view.scale, pref('readSavedAnimatePowerFlow'));
        if (pref('readSavedColourDiagram')) drawHeat(view, view.heatLayer, defs, json);
        else view.heatLayer.textContent = '';
    };
    const soon = () => { if (!timer) timer = setTimeout(draw, 0); };
    const onModel = () => { specs = null; clearTimeout(timer); timer = setTimeout(draw, 300); };
    hub.listeners.add(soon);
    view.model.addListener(mxEvent.CHANGE, onModel);
    draw();
    return {
        /** After a zoom: sizes are kept constant on screen. */
        redraw() { clearTimeout(zoomTimer); zoomTimer = setTimeout(() => { if (hub.json) draw(); }, 120); },
        destroy() { hub.listeners.delete(soon); view.model.removeListener(onModel); clearTimeout(timer); clearTimeout(zoomTimer); },
        get result() { return hub.json; },
        get count() { return specs ? specs.length : 0; },
    };
}
