/**
 * Golden-payload harness (SLD plan §7, phase 0).
 *
 * Opens diagrams, starts studies from their normal menu actions, and catches the request each
 * study sends to the backend instead of sending it. The request is normalised (mxObjectId ->
 * cell id, keys sorted, user-specific fields dropped) and posted to the local receiver
 * (frontend/tools/golden/golden_receiver.py), which saves it as <set>/<file>__<study>.json.
 * Compare two sets with frontend/tools/golden/compare_golden.py.
 *
 * Dev tool only: not loaded by index.html. In the browser console:
 *   const g = await import('/js/electrisim/dev/goldenPayloads.js');
 *   await g.captureGolden({ set: 'baseline' });
 */

export const DEFAULT_FILES = [
    'specs:reference_radial.drawio', 'specs:reference_transmission.drawio',
    'specs:reference_ai_campus.drawio', 'specs:reference_ai_factory_800vdc.drawio',
    'specs:reference_c003_revc.drawio', 'specs:reference_c003_revc2.drawio',
    'specs:reference_c003_ring.drawio', 'specs:reference_c003_ring10.drawio',
    'specs:reference_pcs3750_mv.drawio',
    'templates/basic/simple example.drawio', 'templates/distribution/multivoltage example.drawio',
    'templates/cigre/cigre_mv.drawio', 'templates/transmission/case9.drawio',
    'templates/transmission/IEEE_30.drawio', 'templates/low_voltage/kerber_dorfnetz.drawio',
];

export const DEFAULT_STUDIES = [
    'loadFlowCalculationPandaPower',          // inline builder in loadFlow.js
    'shortCircuitCalculation',                // prepareNetworkData
    'optimalPowerFlowCalculationPandaPower',  // OPF walker
    'harmonicAnanalysis',                     // OpenDSS walker
    'contingencyAnalysisPandaPower',
];

const RUN_BUTTONS = ['Calculate', 'Analyze', 'Run Simulation', 'Run', 'Estimate', 'Run Analysis', 'Trace Curve', 'Run Harmonic Analysis'];
const DROP_KEYS = new Set(['user_email', 'userEmail', 'timestamp', 'requestId', 'request_id']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Load a diagram file into the editor, replacing what is open (no save prompt). */
export async function openDiagram(ui, path, receiver = 'http://127.0.0.1:5599') {
    let url = path;
    if (path.startsWith('specs:')) url = receiver + '/specs/' + path.slice(6);   // served by the receiver
    else if (!path.startsWith('/')) url = '/' + path;
    const res = await fetch(url + (url.includes('?') ? '&' : '?') + 'x=' + Date.now());
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const doc = mxUtils.parseXml(await res.text());
    const node = ui.editor.extractGraphModel(doc.documentElement, true);
    if (!node) throw new Error('no diagram in ' + path);
    ui.editor.graph.model.clear();
    ui.editor.setGraphXml(node);
    ui.editor.setModified(false);
    await sleep(400);
}

// A runtime id: a cell's mxObjectId ("mxCell#123"), or the same with '_' as the studies write it
// ("mxCell_123"). It changes with every page load, so a payload is compared by saved cell ids.
const RUNTIME_ID = /^mxCell[#_]\d+$/;
const runtimeKey = (s) => s.replace('#', '_');

/** Runtime id ("mxCell_123") -> cell id for every cell of the open diagram. */
function objectIdMap(model) {
    const map = new Map();
    for (const cell of Object.values(model.cells || {})) {
        if (cell && cell.mxObjectId) map.set(runtimeKey(cell.mxObjectId), cell.id);
    }
    return map;
}

/**
 * Runtime id -> cell id taken from the payload itself: an element entry carries its runtime
 * name ("mxCell_123") and, mostly, its saved id. Some studies build the request from copies of
 * the cells, whose mxObjectIds are not in the open model, so these entries win. The OpenDSS
 * collector sends the mxObjectId ("mxCell#123") as the id instead: that is no saved id, and the
 * open model's entry stands.
 */
function payloadIdMap(payload, modelMap) {
    const map = new Map(modelMap);
    const walk = (v) => {
        if (Array.isArray(v)) { v.forEach(walk); return; }
        if (!v || typeof v !== 'object') return;
        if (typeof v.name === 'string' && RUNTIME_ID.test(v.name) && typeof v.id === 'string' && v.id
            && !RUNTIME_ID.test(v.id)) map.set(runtimeKey(v.name), v.id);
        Object.values(v).forEach(walk);
    };
    walk(payload);
    return map;
}

/** A runtime id -> "cell:<saved id>", or "cell:?<n>" for one that is not in the payload or model. */
function stableId(value, idMap) {
    const key = runtimeKey(value);
    if (idMap.has(key)) return 'cell:' + idMap.get(key);
    // Not an element of the payload or the model: number them in order of first use.
    if (!idMap.__unknown) idMap.__unknown = new Map();
    if (!idMap.__unknown.has(key)) idMap.__unknown.set(key, idMap.__unknown.size + 1);
    return 'cell:?' + idMap.__unknown.get(key);
}

/**
 * Sorted-key copy with mxObjectIds replaced by stable cell ids and volatile fields removed.
 * Keys too: the time-series request keys its profiles by element name ("mxCell_123").
 */
export function normalisePayload(value, idMap) {
    if (Array.isArray(value)) return value.map((v) => normalisePayload(v, idMap));
    if (value && typeof value === 'object') {
        const entries = [];
        for (const key of Object.keys(value)) {
            if (DROP_KEYS.has(key)) continue;
            entries.push([RUNTIME_ID.test(key) ? stableId(key, idMap) : key, value[key]]);
        }
        entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        const out = {};
        for (const [key, v] of entries) out[key] = normalisePayload(v, idMap);
        return out;
    }
    if (typeof value === 'string' && RUNTIME_ID.test(value)) return stableId(value, idMap);
    return value;
}

/** Start one study and return its request body, without letting it reach the backend. */
export async function capturePayload(ui, action, timeoutMs = 60000) {
    let captured = null;
    const realFetch = window.fetch;
    window.fetch = function (url, opts) {
        if (captured === null && /:(5000)\b/.test(String(url)) && opts && opts.body) {
            captured = String(opts.body);
            return Promise.resolve(new Response(JSON.stringify({ message: 'captured by golden harness' }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        return realFetch.apply(this, arguments);
    };
    const alerts = window.alert;
    window.alert = () => {};
    try {
        const act = ui.actions.get(action);
        if (!act) return { error: 'no action ' + action };
        act.funct();
        await sleep(1500);
        const buttons = [...document.querySelectorAll('button')]
            .filter((b) => b.offsetParent && RUN_BUTTONS.includes(b.textContent.trim()));
        if (!buttons.length) return { error: 'no run button' };
        buttons[buttons.length - 1].click();
        for (let t = 0; t < timeoutMs && captured === null; t += 250) await sleep(250);
        return captured === null ? { error: 'no request within ' + timeoutMs + ' ms' } : { body: captured };
    } finally {
        window.fetch = realFetch;
        window.alert = alerts;
        try { ui.hideDialog(); } catch (e) { /* none open */ }
        document.querySelectorAll('.modal-overlay').forEach((el) => el.remove());
        delete window._globalDialogShowing;
    }
}

/**
 * Capture every study on every file and post the results to the receiver.
 * Returns { "<file>__<study>": "saved" | error text }.
 */
export async function captureGolden({ set = 'baseline', files = DEFAULT_FILES, studies = DEFAULT_STUDIES,
    receiver = 'http://127.0.0.1:5599', afterOpen = null } = {}) {
    const ui = window.App?._editorUi;
    if (!ui) throw new Error('editor not ready');
    const report = {};
    for (const file of files) {
        try { await openDiagram(ui, file, receiver); } catch (e) { report[file] = 'open failed: ' + e.message; continue; }
        if (afterOpen) await afterOpen(ui, file);   // e.g. change a drawing-only setting, to show the requests do not move
        for (const study of studies) {
            const key = file.replace(/^specs:/, 'specs/').replace(/[\\/]/g, '_').replace(/\.drawio$/, '') + '__' + study;
            const got = await capturePayload(ui, study);
            if (got.error) { report[key] = got.error; continue; }
            let payload;
            try {
                const raw = JSON.parse(got.body);
                payload = normalisePayload(raw, payloadIdMap(raw, objectIdMap(ui.editor.graph.getModel())));
            }
            catch (e) { report[key] = 'not JSON: ' + e.message; continue; }
            // A Blob, not a string: the engine check (engineCheck.js) reads string bodies naming an
            // engine, and would hold this upload as a study whose elements are missing.
            const res = await fetch(`${receiver}/${encodeURIComponent(set)}/${encodeURIComponent(key)}`,
                { method: 'POST', body: new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' }) });
            report[key] = res.ok ? 'saved' : 'receiver HTTP ' + res.status;
        }
    }
    return report;
}
