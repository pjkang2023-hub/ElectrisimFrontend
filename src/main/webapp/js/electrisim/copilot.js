/**
 * Electrisim Copilot: the assistant panel, the Copilot menu (in place of Help) and the page side of its tools.
 *
 * The service (electrisim/copilot, http://127.0.0.1:5504) runs the agent on Claude or a local model. Tools that read
 * or change the diagram run here: the service sends a `client_call` down the event stream and this module answers it
 * through /api/copilot/reply. Every change to the diagram is shown first with Apply / Reject, and applied in one
 * model update so Edit > Undo takes it back.
 *
 * Globals: electrisimBuildHelpMenu (app.min.js help menus), electrisimCopilotToolbarButton (toolbar),
 * electrisimCopilotToggle, electrisimCopilotAsk.
 */
import { STUDY_FAMILIES } from './studyMenu.js';
import { mainParams } from './utils/elementParams.js';
import { activeOperatingState, chooseOperatingState, siteStates, checkDesignResult } from './operatingState.js';

const URL_KEY = 'electrisim.copilot.url';
const WIDTH_KEY = 'electrisim.copilot.width';
const base = () => (localStorage.getItem(URL_KEY) || 'http://127.0.0.1:5504').replace(/\/$/, '');
const api = (p) => base() + '/api/copilot' + p;

const editorUi = () => (window.App && window.App._editorUi) || window.editorUi || null;
const graphOf = () => editorUi()?.editor?.graph || null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ------------------------------------------------------------------------------------------------ diagram access
const typeOf = (c) => (c && c.style && (/shapeELXXX=([^;]+)/.exec(c.style) || [])[1]) || null;
const NOT_ELEMENTS = new Set(['Result', 'NotEditableLine']);
const isElement = (c) => { const t = typeOf(c); return !!t && !NOT_ELEMENTS.has(t); };
const SKIP_ATTR = /^(label|placeholders|parameters|rowDefs.*|.*_parameters|Load_flow_parameters|Short_circuit_parameters)$/i;

function attrsOf(c, all) {
    const out = {};
    const v = c && c.value;
    if (!v || typeof v !== 'object' || !v.attributes) return out;
    for (const a of Array.from(v.attributes)) {
        if (SKIP_ATTR.test(a.name)) continue;
        const val = String(a.value);
        if (val === '' || /^mxCell#/.test(val) || (!all && val.length > 60)) continue;   // runtime refs mean nothing
        out[a.name] = val;
    }
    return all ? out : mainParams(typeOf(c), out);   // the type's defining parameters first
}
const nameOf = (c) => {
    // the name shown on the canvas is a plain child label (e.g. "Bus-1 110kV"); the name attribute is often generic
    const shown = (c && c.children || []).find((k) => !typeOf(k) && typeof k.value === 'string' && k.value.trim());
    if (shown) return textOf(shown.value).replace(/\s+/g, " ");
    const v = c && c.value;
    const n = v && typeof v === 'object' && v.getAttribute ? v.getAttribute('name') : null;
    return n || (typeof v === 'string' ? v : '') || '';
};

function connectionsOf(c) {
    const out = [];
    const add = (o) => { if (o && isElement(o) && o !== c && !out.some((x) => x.id === o.id)) out.push({ id: o.id, type: typeOf(o), name: nameOf(o) }); };
    if (c.edge) { add(c.source); add(c.target); return out; }
    for (const e of c.edges || []) {
        const t = typeOf(e);
        if (t === 'Result') continue;
        if (isElement(e)) { add(e); continue; }
        add(e.source === c ? e.target : e.source);
    }
    return out;
}

function elements(filter) {
    const g = graphOf();
    if (!g) return [];
    return Object.values(g.model.cells).filter((c) => isElement(c) && (!filter || filter(c)));
}

function describe(c, all) {
    return { id: c.id, type: typeOf(c), name: nameOf(c), params: attrsOf(c, all), connects: connectionsOf(c) };
}

const textOf = (html) => { const d = document.createElement('div'); d.innerHTML = String(html ?? ''); return (d.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim(); };

/** Result boxes by element id: vertex results are child cells; a line's result is an edge between its two buses. */
function resultsByElement() {
    const g = graphOf();
    const out = {};
    if (!g) return out;
    const cells = Object.values(g.model.cells);
    const lines = cells.filter((c) => c.edge && isElement(c));
    for (const r of cells) {
        if (typeOf(r) !== 'Result') continue;
        const text = textOf(g.getLabel(r));
        if (!text) continue;
        let owner = r.parent && isElement(r.parent) ? r.parent : null;
        if (!owner && r.edge) {
            const same = lines.filter((l) => (l.source === r.source && l.target === r.target) || (l.source === r.target && l.target === r.source));
            owner = same.find((l) => text.startsWith(nameOf(l))) || same[0] || null;
        }
        if (owner) out[owner.id] = (out[owner.id] ? out[owner.id] + '\n' : '') + text;
    }
    return out;
}

// ------------------------------------------------------------------------------------------------ client tools
const PAGE_TOOLS = {
    diagram_read(args) {
        const want = (args.element_type || '').toLowerCase();
        let els = elements((c) => !want || typeOf(c).toLowerCase().includes(want));
        if (args.ids && args.ids.length) els = args.ids.map((id) => graphOf()?.model.getCell(id)).filter(isElement);
        const counts = {};
        elements().forEach((c) => { counts[typeOf(c)] = (counts[typeOf(c)] || 0) + 1; });
        if (!graphOf()) return { ok: false, content: 'No diagram is open in Electrisim.' };
        return { ok: true, content: { file: fileTitle(), counts, elements: els.slice(0, 400).map((c) => describe(c, args.all_params || (args.ids && args.ids.length))),
            note: els.length > 400 ? `${els.length - 400} more elements not listed: filter by element_type` : undefined } };
    },
    selection_read() {
        const g = graphOf();
        const sel = (g ? g.getSelectionCells() : []).filter(isElement);
        return { ok: true, content: sel.length ? sel.map((c) => describe(c, true)) : 'Nothing is selected.' };
    },
    results_read(args) {
        const res = resultsByElement();
        let ids = Object.keys(res);
        const g = graphOf();
        if (args.ids && args.ids.length) ids = args.ids.filter((id) => res[id]);
        if (args.element_type) ids = ids.filter((id) => (typeOf(g.model.getCell(id)) || '').toLowerCase().includes(args.element_type.toLowerCase()));
        if (!ids.length) return { ok: true, content: 'No results on the diagram. Run a study first (run_study).' };
        return { ok: true, content: ids.slice(0, 400).map((id) => ({ id, type: typeOf(g.model.getCell(id)), name: nameOf(g.model.getCell(id)), result: res[id] })) };
    },
    show_element(args) {
        const g = graphOf();
        const c = g && g.model.getCell(args.id);
        if (!isElement(c)) return { ok: false, content: `No element with id ${args.id}.` };
        g.setSelectionCell(c);
        g.scrollCellToVisible(c, true);
        if (args.open_dialog && editorUi().showDataDialog) editorUi().showDataDialog(c);
        return { ok: true, content: `Showing ${nameOf(c) || c.id} (${typeOf(c)}).` };
    },
    run_study: runStudy,
    mode_switch: async (args) => {
        const r = await card('Switch to Build mode?', `<p>${esc(args.reason)}</p><p class="ecp-muted">In Build mode the Copilot can change the diagram. Each change is shown first with Apply / Reject.</p>`,
            [['switch', 'Switch to Build'], ['stay', 'Stay in Ask']]);
        if (r.choice !== 'switch') return { ok: false, content: 'The user chose to stay in Ask mode.' + (r.note ? ' Note: ' + r.note : '') };
        setMode('build');
        return { ok: true, switched: true, content: 'The user switched to Build mode. Continue with the change.' };
    },
    operating_state(args) {
        const st = siteStates();
        const how = 'The user loads one, or makes one from the drawing and adds states, with Site > Operating State...';
        if (args.action === 'list' || !args.action) {
            if (!st) return { ok: true, content: 'No Site is loaded, so studies run in the drawn (normal) state. ' + how };
            return { ok: true, content: st };
        }
        if (!st) return { ok: false, content: 'No Site is loaded. ' + how };
        if (args.action === 'clear') {
            chooseOperatingState(null);
            return { ok: true, content: 'Studies now run in the drawn (normal) state.' };
        }
        if (!args.state_id || !chooseOperatingState(args.state_id)) {
            return { ok: false, content: `No state ${args.state_id || '(none given)'}; the Site's states: ${st.states.map((x) => x.id).join(', ')}` };
        }
        return { ok: true, content: `Studies now run in ${args.state_id}. The banner at the foot of the drawing shows it; `
            + 'a study run now comes back with the twin\'s verdict (inside, provisional or outside).' };
    },
    async check_design() {
        try {
            const out = await checkDesignResult(editorUi());
            // FAILs first; a finding repeated in several states once, with the states it appears in
            const rank = { fail: 0, warn: 1 };
            const merged = new Map();
            for (const f of (out.findings || []).filter((x) => x.severity !== 'pass')) {
                const key = `${f.severity}|${f.gate}|${f.message}`;
                const state = String(f.scope || '').split('/')[0];
                if (!merged.has(key)) merged.set(key, { severity: f.severity, gate: f.gate, message: f.message, remedy: f.remedy || undefined, where: f.scope, states: [] });
                if (state && !merged.get(key).states.includes(state)) merged.get(key).states.push(state);
            }
            const all = [...merged.values()].sort((a, b) => (rank[a.severity] ?? 2) - (rank[b.severity] ?? 2));
            const findings = all.slice(0, 60);
            return { ok: true, content: { site: out.site_id, site_loaded: out.site_loaded, states: out.states, counts: out.counts, notes: out.notes || [],
                findings, more: all.length > 60 ? (all.length - 60) + ' more distinct findings not listed' : undefined,
                reading: 'The gates screen from ratings: a PASS is necessary, not sufficient - a study decides.' } };
        } catch (e) {
            return { ok: false, content: 'Check Design failed: ' + (e && e.message || e) };
        }
    },
    edit_elements: editElements,
    delete_elements: deleteElements,
    draw_network: drawNetwork,
    layout: async (args) => {
        const names = { style: 'Make symbol sizes and fonts uniform', arrange: 'Optimal Arrange: straight wires, balanced single-line diagram', auto: 'Auto-layout the single-line diagram', tidy: 'Put result boxes beside their elements', snap: 'Snap elements to the grid' };
        const r = await card('Tidy the drawing?', `<p>${esc(names[args.action] || args.action)}.</p>`, [['apply', 'Apply'], ['reject', 'Reject']]);
        if (r.choice !== 'apply') return rejected(r);
        if (typeof window.runSldLayout !== 'function') await import('./sldAutoLayout.js');
        const res = window.runSldLayout(editorUi(), args.action) || { ok: true };
        if (res.cancelled) return { ok: false, content: 'The user cancelled the layout (a large page).' };
        if (!res.ok) return { ok: false, content: 'The layout found no single-line network on this page (it needs buses and the elements connected to them).' };
        if (res.moved === 0) return { ok: true, content: 'Nothing to do: every element is already on the grid.' };
        return { ok: true, content: `Done: ${names[args.action]}${res.moved ? ` (${res.moved} element(s) moved)` : ''}. The user can undo it with Edit > Undo.` };
    },
};

const rejected = (r) => ({ ok: false, content: 'The user rejected the change.' + (r.note ? ' Their note: ' + r.note : ' Ask what they want instead.') });

async function editElements(args) {
    const g = graphOf();
    if (!g) return { ok: false, content: 'No diagram is open.' };
    const rows = [], problems = [];
    for (const ch of args.changes || []) {
        const c = g.model.getCell(ch.id);
        if (!isElement(c)) { problems.push(`no element with id ${ch.id}`); continue; }
        for (const [k, v] of Object.entries(ch.params || {})) {
            const old = c.value && c.value.getAttribute ? c.value.getAttribute(k) : null;
            rows.push({ c, k, old, v: String(v) });
        }
    }
    if (problems.length && !rows.length) return { ok: false, content: 'Nothing to change: ' + problems.join('; ') };
    const table = '<table class="ecp-table"><tr><th>Element</th><th>Parameter</th><th>Now</th><th>New</th></tr>' +
        rows.map((r) => `<tr><td>${esc(nameOf(r.c) || r.c.id)}<div class="ecp-muted">${esc(typeOf(r.c))}</div></td><td><code>${esc(r.k)}</code>${r.old === null ? ' <span class="ecp-warn">new</span>' : ''}</td><td>${esc(r.old ?? '')}</td><td><b>${esc(r.v)}</b></td></tr>`).join('') + '</table>' +
        (problems.length ? `<p class="ecp-warn">Skipped: ${esc(problems.join('; '))}</p>` : '');
    const r = await card('Change ' + rows.length + ' parameter' + (rows.length === 1 ? '' : 's') + '?', (args.summary ? `<p>${esc(args.summary)}</p>` : '') + table,
        [['apply', 'Apply'], ['reject', 'Reject']], () => { if (rows[0]) { g.setSelectionCells([...new Set(rows.map((x) => x.c))]); g.scrollCellToVisible(rows[0].c, true); } });
    if (r.choice !== 'apply') return rejected(r);
    const m = g.model;
    m.beginUpdate();
    try {
        const byCell = new Map();
        rows.forEach((x) => { if (!byCell.has(x.c)) byCell.set(x.c, []); byCell.get(x.c).push(x); });
        for (const [c, list] of byCell) {
            let v = c.value;
            if (!v || typeof v !== 'object') {
                const obj = mxUtils.createXmlDocument().createElement('object');
                obj.setAttribute('label', v || '');
                v = obj;
            } else v = v.cloneNode(true);
            list.forEach((x) => v.setAttribute(x.k, x.v));
            m.setValue(c, v);
        }
    } finally { m.endUpdate(); }
    return { ok: true, content: `Applied ${rows.length} change(s)` + (problems.length ? `; skipped: ${problems.join('; ')}` : '') + '. Results on the diagram are from before the change: run the study again to update them.' };
}

async function deleteElements(args) {
    const g = graphOf();
    const cells = (args.ids || []).map((id) => g && g.model.getCell(id)).filter(isElement);
    if (!cells.length) return { ok: false, content: 'None of those ids is an element on the diagram.' };
    const list = '<ul>' + cells.map((c) => `<li>${esc(nameOf(c) || c.id)} <span class="ecp-muted">(${esc(typeOf(c))})</span></li>`).join('') + '</ul>';
    const r = await card(`Delete ${cells.length} element${cells.length === 1 ? '' : 's'}?`, (args.summary ? `<p>${esc(args.summary)}</p>` : '') + list,
        [['apply', 'Delete'], ['reject', 'Reject']], () => g.setSelectionCells(cells));
    if (r.choice !== 'apply') return rejected(r);
    const all = Object.values(g.model.cells);
    const extra = [];
    cells.filter((c) => c.edge).forEach((l) => all.forEach((x) => {    // a line's result edge
        if (x.edge && typeOf(x) === 'Result' && ((x.source === l.source && x.target === l.target) || (x.source === l.target && x.target === l.source))) extra.push(x);
    }));
    cells.filter((c) => !c.edge).forEach((v) => (v.edges || []).forEach((e) => { if (typeOf(e) === 'NotEditableLine') extra.push(e); }));
    g.model.beginUpdate();
    try { g.removeCells([...cells, ...extra], true); } finally { g.model.endUpdate(); }
    return { ok: true, content: `Deleted ${cells.length} element(s). The user can undo it with Edit > Undo.` };
}

async function drawNetwork(args) {
    const g = graphOf();
    if (!g) return { ok: false, content: 'No diagram is open. Ask the user to open or create one.' };
    if (typeof window.buildDiagramFromModelJson !== 'function') return { ok: false, content: 'The diagram builder is not loaded on this page.' };
    const counts = (args.report && args.report.counts) || {};
    const warn = (args.report && args.report.warnings) || [];
    const body = (args.summary ? `<p>${esc(args.summary)}</p>` : '') +
        '<p>' + Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${n} ${esc(k)}`).join(', ') + `</p><p class="ecp-muted">Layout: ${esc(args.layout || 'auto')}. Drawn beside what is on the diagram.</p>` +
        (warn.length ? '<p class="ecp-warn">' + warn.map(esc).join('<br>') + '</p>' : '');
    const r = await card('Draw this network?', body, [['apply', 'Draw'], ['reject', 'Reject']]);
    if (r.choice !== 'apply') return rejected(r);
    const res = (await window.buildDiagramFromModelJson(g, args.model, args.layout || 'auto')) || {};
    if (!(res.cellsAdded > 0)) return { ok: false, content: 'The import ran but drew nothing.' };
    return { ok: true, content: { drawn: true, cells_added: res.cellsAdded, layout: res.layout, unplaced_buses: res.unplaced || [] } };
}

// run a study the way the Simulate menu does: open its window, press its Calculate / Run button, wait for results
const SUBMIT = /^(calculate|run|start|ok|compute|simulate|analy[sz]e|run study|run analysis)\b/i;
function snapshot() { return resultsByElement(); }
const visibleDialogs = () => Array.from(document.querySelectorAll('.geDialog, [role="dialog"]')).filter((d) => d.offsetParent);

async function runStudy(args) {
    const ui = editorUi();
    const act = ui && ui.actions.get(args.action);
    if (!act) return { ok: false, content: `This page has no study action ${args.action}.` };
    if (!graphOf()) return { ok: false, content: 'No diagram is open.' };
    const before = snapshot();
    const buttonsBefore = new Set(document.querySelectorAll('button'));
    const dialogsBefore = new Set(visibleDialogs());
    const errors = [];
    const origErr = console.error;
    console.error = function () { errors.push(Array.prototype.map.call(arguments, String).join(' ').slice(0, 300)); return origErr.apply(console, arguments); };
    try {
        await act.funct();
        if (args.open_settings_only) return { ok: true, content: 'Opened the study window for the user to set and run.' };
        let btn = null;
        for (let t = 0; t < 40 && !btn; t++) {
            await sleep(200);
            btn = Array.from(document.querySelectorAll('button')).filter((b) => !buttonsBefore.has(b) && b.offsetParent && !b.disabled && SUBMIT.test(b.textContent.trim())).pop() || null;
        }
        if (!btn) return { ok: false, content: 'The study window did not offer a Calculate / Run button. The user can run it from Simulate.' };
        const label = btn.textContent.trim();
        btn.click();
        const t0 = Date.now();
        let last = JSON.stringify(before), stable = 0, changed = false;
        while (Date.now() - t0 < 300000) {
            await sleep(700);
            const now = JSON.stringify(snapshot());
            if (now !== last) { last = now; stable = Date.now(); changed = true; }
            else if (changed && Date.now() - stable > 2500) break;
            else if (!changed && Date.now() - t0 > 45000) break;
            if (window.__ecpStop) break;
        }
        const after = snapshot();
        const updated = Object.keys(after).filter((k) => after[k] !== before[k]).length;
        const newWindows = visibleDialogs().filter((d) => !dialogsBefore.has(d)).map((d) => textOf(d.innerText).slice(0, 160));
        return { ok: changed || newWindows.length > 0, content: {
            study: args.study, pressed: label, result_boxes_updated: updated, windows_open: newWindows.slice(0, 3),
            console_errors: errors.slice(0, 5),
            next: changed ? 'Read the results with results_read.' : 'No result boxes changed: the study may have failed (see console_errors) or shows its results in a window.' } };
    } catch (e) {
        return { ok: false, content: 'The study failed: ' + (e && e.message || e) };
    } finally {
        console.error = origErr;
    }
}

// ------------------------------------------------------------------------------------------------ panel
let state = { session: null, mode: 'ask', busy: false, abort: null, view: 'chat', settings: null, status: null };
let panel = null;

const CSS = `
#ecp{position:fixed;right:0;bottom:0;z-index:6;display:flex;flex-direction:column;background:#fff;border-left:1px solid #d6d9e0;font:13px/1.45 "Segoe UI",Helvetica,Arial,sans-serif;color:#1a1a2e;box-shadow:-4px 0 14px rgba(0,0,0,.06)}
#ecp *{box-sizing:border-box}
#ecp .ecp-split{position:absolute;left:-3px;top:0;bottom:0;width:6px;cursor:col-resize}
#ecp header{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid #e5e7eb;background:#f7f8fb}
#ecp header .ecp-title{font-weight:600;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ecp button{font:inherit;cursor:pointer;border:1px solid #cfd4dc;background:#fff;border-radius:6px;padding:3px 8px;color:inherit}
#ecp button:hover{background:#f0f2f6}
#ecp button.ecp-primary{background:#5b4bb7;border-color:#5b4bb7;color:#fff}
#ecp button.ecp-primary:hover{background:#4a3ba0}
#ecp button.ecp-icon{border:none;background:none;padding:3px 6px;font-size:15px}
#ecp .ecp-tabs{display:flex;gap:2px;padding:6px 10px 0;border-bottom:1px solid #e5e7eb}
#ecp .ecp-tabs button{border:none;border-bottom:2px solid transparent;border-radius:0;background:none;padding:4px 10px}
#ecp .ecp-tabs button.on{border-bottom-color:#5b4bb7;color:#5b4bb7;font-weight:600}
#ecp .ecp-tabs .ecp-sp{flex:1}
#ecp select,#ecp input,#ecp textarea{font:inherit;border:1px solid #cfd4dc;border-radius:6px;padding:4px 6px;background:#fff;color:inherit}
#ecp .ecp-body{flex:1;overflow:auto;padding:10px 12px}
#ecp .ecp-msg{margin:0 0 10px}
#ecp .ecp-user{background:#eef0fb;border-radius:8px;padding:6px 10px;margin-left:24px;white-space:pre-wrap}
#ecp .ecp-asst p{margin:4px 0}
#ecp .ecp-asst pre{background:#f4f5f7;padding:6px;border-radius:6px;overflow:auto}
#ecp code{background:#f1f2f4;padding:0 3px;border-radius:3px;font-size:12px}
#ecp .ecp-table{border-collapse:collapse;margin:6px 0;font-size:12px;width:100%}
#ecp .ecp-table th,#ecp .ecp-table td{border:1px solid #e1e4ea;padding:3px 6px;text-align:left;vertical-align:top}
#ecp .ecp-table th{background:#f7f8fb}
#ecp details.ecp-tool{margin:4px 0;font-size:12px;color:#555}
#ecp details.ecp-tool summary{cursor:pointer}
#ecp details.ecp-tool pre{white-space:pre-wrap;max-height:200px;overflow:auto;background:#f7f8fb;padding:4px;margin:4px 0}
#ecp .ecp-card{border:1px solid #5b4bb7;border-radius:8px;padding:8px 10px;margin:8px 0;background:#faf9ff}
#ecp .ecp-card h4{margin:0 0 6px;font-size:13px}
#ecp .ecp-card .ecp-row{display:flex;gap:6px;align-items:center;margin-top:8px}
#ecp .ecp-card .ecp-row input{flex:1}
#ecp .ecp-muted{color:#6b7280;font-size:12px}
#ecp .ecp-warn{color:#b45309;font-size:12px}
#ecp .ecp-err{color:#b91c1c}
#ecp .ecp-notice{color:#6b7280;font-style:italic;font-size:12px;margin:4px 0}
#ecp footer{border-top:1px solid #e5e7eb;padding:8px 10px}
#ecp footer textarea{width:100%;resize:none;min-height:56px;max-height:180px}
#ecp footer .ecp-row{display:flex;gap:6px;align-items:center;margin-top:6px}
#ecp footer .ecp-row .ecp-sp{flex:1}
#ecp .ecp-ex{display:block;width:100%;text-align:left;margin:4px 0;border-radius:8px !important}
#ecp .ecp-help-list a{display:block;padding:3px 0;color:#2f4ea0;text-decoration:none;cursor:pointer}
#ecp .ecp-help-list a:hover{text-decoration:underline}
#ecp .ecp-form label{display:block;margin:8px 0 2px;font-weight:600}
#ecp .ecp-form input,#ecp .ecp-form select{width:100%}
#ecp .ecp-badge{font-size:11px;background:#eef0fb;color:#4a3ba0;border-radius:10px;padding:1px 7px;white-space:nowrap}
`;

const EXAMPLES = {
    ask: ['Check this network for problems before I run a load flow', 'Run a load flow and tell me which line is most loaded',
        'Which study should I use to size a capacitor bank?', 'What does the transformer parameter vk_percent mean?'],
    build: ['Set every load to 80 % of its present power', 'Take the most loaded line out of service and rerun the load flow',
        'Add a 2 MW PV plant with its transformer to the 20 kV bus', 'Tidy the result boxes'],
};

const COPILOT_GLYPH = '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h12a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 14H9l-4 3v-3H4a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4 4z"/><path d="M10 6.3l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z" fill="currentColor" stroke-width="1"/></svg>';

function ensurePanel() {
    if (panel) return panel;
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    panel = document.createElement('aside');
    panel.id = 'ecp';
    panel.style.display = 'none';      // toggle() shows it
    panel.innerHTML = `
      <div class="ecp-split"></div>
      <header>
        <span style="color:#5b4bb7">${COPILOT_GLYPH}</span>
        <span class="ecp-title">Copilot</span>
        <select class="ecp-mode" title="Ask: reads, checks and runs studies. Build: can also change the diagram, each change with Apply / Reject.">
          <option value="ask">Ask</option><option value="build">Build</option></select>
        <span class="ecp-badge ecp-model" title="Model">…</span>
        <button class="ecp-icon ecp-new" title="New chat (Ctrl+Shift+K)">＋</button>
        <button class="ecp-icon ecp-close" title="Close (F1)">✕</button>
      </header>
      <div class="ecp-tabs"><button data-v="chat" class="on">Chat</button><button data-v="chats">History</button><button data-v="help">Help</button><span class="ecp-sp"></span><button data-v="settings" title="Model and key">⚙ Settings</button></div>
      <div class="ecp-body"></div>
      <footer>
        <textarea placeholder="Ask about Electrisim or your diagram…  (Enter sends, Shift+Enter new line)"></textarea>
        <div class="ecp-row"><span class="ecp-muted ecp-usage"></span><span class="ecp-sp"></span>
          <button class="ecp-stop" style="display:none">Stop</button><button class="ecp-primary ecp-send">Send</button></div>
      </footer>`;
    document.body.appendChild(panel);
    place();
    panel.addEventListener('mousedown', () => front(true));
    document.addEventListener('mousedown', (e) => { if (panel.style.display !== 'none' && !panel.contains(e.target)) front(false); }, true);
    window.addEventListener('resize', place);
    const $ = (s) => panel.querySelector(s);
    $('.ecp-close').onclick = () => toggle(false);
    $('.ecp-new').onclick = () => newChat();
    $('.ecp-mode').onchange = (e) => setMode(e.target.value, true);
    $('.ecp-send').onclick = () => send();
    $('.ecp-stop').onclick = () => stop();
    panel.querySelectorAll('.ecp-tabs button').forEach((b) => { b.onclick = () => show(b.dataset.v); });
    const ta = $('textarea');
    ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
        if (e.key === 'K' && e.ctrlKey && e.shiftKey) { e.preventDefault(); newChat(); }
        e.stopPropagation();       // keep the editor's shortcuts out of the text box
    });
    ['keyup', 'keypress'].forEach((t) => ta.addEventListener(t, (e) => e.stopPropagation()));
    // drag the left edge to resize
    $('.ecp-split').addEventListener('mousedown', (e) => {
        e.preventDefault();
        const move = (ev) => { const w = Math.min(Math.max(window.innerWidth - ev.clientX, 300), window.innerWidth - 200); panel.style.width = w + 'px'; localStorage.setItem(WIDTH_KEY, w); };
        const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
    });
    show('chat');
    refreshStatus();
    return panel;
}

function place() {
    if (!panel) return;
    // Below the toolbar row, or below the new SLD editor's bar when it fills the window and the row is hidden.
    const tb = document.querySelector('.geToolbarContainer');
    const bar = document.querySelector('.sldv-pane.full .sldv-bar');
    const top = tb && tb.style.display !== 'none' ? Math.round(tb.getBoundingClientRect().bottom)
        : bar ? Math.round(bar.getBoundingClientRect().bottom) : 90;
    panel.style.top = top + 'px';
    panel.style.width = (parseInt(localStorage.getItem(WIDTH_KEY), 10) || 420) + 'px';
}

function toggle(on) {
    ensurePanel();
    const vis = on === undefined ? panel.style.display === 'none' : on;
    panel.style.display = vis ? 'flex' : 'none';
    if (vis) { place(); front(true); panel.querySelector('textarea').focus(); }
}

// The result windows (the health dashboard, the flow legend, a study's notes) float at z-index 10000 and more. The
// panel comes in front of them when it is opened or used, and goes back behind when the user works elsewhere.
const Z_FRONT = 10030, Z_BACK = 6;
function front(on) { if (panel) panel.style.zIndex = String(on ? Z_FRONT : Z_BACK); }

const body = () => panel.querySelector('.ecp-body');

function show(view) {
    ensurePanel();
    state.view = view;
    panel.querySelectorAll('.ecp-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.v === view));
    panel.querySelector('footer').style.display = view === 'chat' ? '' : 'none';
    if (view === 'chat') renderChat();
    if (view === 'chats') renderChats();
    if (view === 'help') renderHelp();
    if (view === 'settings') renderSettings();
}

function setMode(m, fromUser) {
    state.mode = m;
    if (panel) panel.querySelector('.ecp-mode').value = m;
    if (fromUser && state.session) post('/mode', { session: state.session, mode: m }).catch(() => {});
    if (panel && state.view === 'chat' && !body().querySelector('.ecp-msg')) renderChat();
}

// chat transcript (kept as DOM; a saved chat is redrawn from the service's transcript)
let chatDom = null;
function renderChat() {
    if (!chatDom) { chatDom = document.createElement('div'); emptyState(); }
    body().replaceChildren(chatDom);
    body().scrollTop = body().scrollHeight;
}
function emptyState() {
    chatDom.innerHTML = `<div class="ecp-muted" style="margin-bottom:8px">Ask about Electrisim or the open diagram. In <b>Build</b> mode the Copilot can also change the diagram; each change is shown first with Apply / Reject.</div>`;
    EXAMPLES[state.mode].forEach((ex) => {
        const b = document.createElement('button');
        b.className = 'ecp-ex';
        b.textContent = ex;
        b.onclick = () => { panel.querySelector('textarea').value = ex; send(); };
        chatDom.appendChild(b);
    });
}
function newChat() {
    if (state.busy) stop();
    state.session = null;
    chatDom = null;
    panel.querySelector('.ecp-title').textContent = 'Copilot';
    panel.querySelector('.ecp-usage').textContent = '';
    show('chat');
}
function add(cls, html) {
    if (!chatDom) renderChat();
    if (chatDom.querySelector('.ecp-ex')) chatDom.innerHTML = '';
    const d = document.createElement('div');
    d.className = 'ecp-msg ' + cls;
    d.innerHTML = html;
    chatDom.appendChild(d);
    if (state.view === 'chat') body().scrollTop = body().scrollHeight;
    return d;
}

// a small markdown renderer: headings, bold, italics, code, lists, tables, paragraphs
function md(src) {
    const lines = String(src || '').replace(/\r/g, '').split('\n');
    let out = '', i = 0;
    const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
    while (i < lines.length) {
        const l = lines[i];
        if (/^```/.test(l)) { let code = ''; i++; while (i < lines.length && !/^```/.test(lines[i])) code += lines[i++] + '\n'; i++; out += `<pre><code>${esc(code)}</code></pre>`; continue; }
        if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
            const row = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
            out += '<table class="ecp-table"><tr>' + row(l).map((c) => `<th>${inline(c)}</th>`).join('') + '</tr>';
            i += 2;
            while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) out += '<tr>' + row(lines[i++]).map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>';
            out += '</table>';
            continue;
        }
        const h = /^(#{1,4})\s+(.*)$/.exec(l);
        if (h) { out += `<h${h[1].length + 2} style="margin:8px 0 4px">${inline(h[2])}</h${h[1].length + 2}>`; i++; continue; }
        if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
            const ordered = /^\s*\d+\./.test(l);
            out += ordered ? '<ol>' : '<ul>';
            while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) out += '<li>' + inline(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, '')) + '</li>';
            out += ordered ? '</ol>' : '</ul>';
            continue;
        }
        if (!l.trim()) { i++; continue; }
        let p = l; i++;
        while (i < lines.length && lines[i].trim() && !/^(#|```|\s*[-*]\s|\s*\d+\.\s|\s*\|)/.test(lines[i])) p += '\n' + lines[i++];
        out += `<p>${inline(p).replace(/\n/g, '<br>')}</p>`;
    }
    return out;
}

const post = (p, b) => fetch(api(p), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
const fileTitle = () => { try { const f = editorUi()?.getCurrentFile?.(); return f ? f.getTitle() : ''; } catch (e) { return ''; } };

function pageContext() {
    const g = graphOf();
    const sel = g ? g.getSelectionCells().filter(isElement).slice(0, 10).map((c) => ({ id: c.id, type: typeOf(c), name: nameOf(c) })) : [];
    const view = typeof window.getSldView === 'function' ? window.getSldView() : null;
    const st = activeOperatingState();
    return { file: fileTitle(), selection: sel,
        diagram: view && view.source && view.source.sub ? view.source.name : 'Diagram 1',
        operating_state: st ? `${st.stateId} (Site ${st.site.id || st.fileName})` : 'normal (as drawn)' };
}

async function send(textArg) {
    ensurePanel();
    const ta = panel.querySelector('textarea');
    const text = (textArg ?? ta.value).trim();
    if (!text || state.busy) return;
    ta.value = '';
    if (state.view !== 'chat') show('chat');
    add('ecp-user', esc(text));
    busy(true);
    state.abort = new AbortController();
    window.__ecpStop = false;
    let asst = null, buf = '', tools = {}, pending = 0;
    const flush = () => { if (asst) asst.innerHTML = md(buf); };
    try {
        const resp = await fetch(api('/chat'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: state.abort.signal,
            body: JSON.stringify({ session: state.session, text, mode: state.mode, page: pageContext() }) });
        if (!resp.ok) { const j = await resp.json().catch(() => ({})); throw new Error(j.error || 'HTTP ' + resp.status); }
        const reader = resp.body.getReader();
        const dec = new TextDecoder();
        let rest = '';
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            rest += dec.decode(value, { stream: true });
            let k;
            while ((k = rest.indexOf('\n\n')) >= 0) {
                const chunk = rest.slice(0, k); rest = rest.slice(k + 2);
                if (!chunk.startsWith('data: ')) continue;
                const ev = JSON.parse(chunk.slice(6));
                if (ev.type === 'session') {
                    state.session = ev.session;
                    panel.querySelector('.ecp-model').textContent = ev.model || ev.provider;
                    if (ev.title) panel.querySelector('.ecp-title').textContent = ev.title;
                } else if (ev.type === 'text') {
                    if (!asst) { asst = add('ecp-asst', ''); buf = ''; }
                    buf += ev.text; flush();
                    body().scrollTop = body().scrollHeight;
                } else if (ev.type === 'tool_call') {
                    asst = null;
                    const d = add('', `<details class="ecp-tool"><summary>⋯ ${esc(ev.name)} <span class="ecp-muted">${esc(JSON.stringify(ev.args || {}).slice(0, 90))}</span></summary></details>`);
                    tools[ev.id] = d;
                } else if (ev.type === 'tool_result') {
                    const d = tools[ev.id];
                    if (d) {
                        d.querySelector('summary').innerHTML = `${ev.ok ? '✓' : '✗'} ${esc(ev.name)}`;
                        d.querySelector('details').insertAdjacentHTML('beforeend', `<pre>${esc(ev.preview)}</pre>`);
                    }
                } else if (ev.type === 'client_call') {
                    pending++;
                    runClient(ev).finally(() => { pending--; });
                } else if (ev.type === 'usage') {
                    const u = ev.usage || {};
                    panel.querySelector('.ecp-usage').textContent = `${ev.model || ''} · ${((u.input || 0) / 1000).toFixed(1)}k in / ${((u.output || 0) / 1000).toFixed(1)}k out` + (ev.provider === 'openai_compat' ? ' · free (local)' : '');
                    panel.querySelector('.ecp-model').textContent = ev.model || '';
                } else if (ev.type === 'mode') {
                    setMode(ev.mode);
                    add('ecp-notice', 'Now in Build mode.');
                } else if (ev.type === 'notice') {
                    add('ecp-notice', esc(ev.text));
                } else if (ev.type === 'error') {
                    add('ecp-err', '⚠ ' + esc(ev.text) + (/key|auth|login/i.test(ev.text) ? ' <a href="#" class="ecp-go-settings">Open settings</a>' : ''));
                    const a = chatDom.querySelector('.ecp-go-settings:last-of-type');
                    if (a) a.onclick = (e) => { e.preventDefault(); show('settings'); };
                } else if (ev.type === 'done') {
                    if (ev.mode) setMode(ev.mode);
                }
            }
        }
    } catch (e) {
        if (e.name !== 'AbortError') {
            add('ecp-err', '⚠ ' + esc(/Failed to fetch|NetworkError/i.test(e.message)
                ? `The Copilot service is not running at ${base()}. Start it with start-copilot.cmd in the electrisim folder.` : e.message));
        }
    } finally {
        busy(false);
        state.abort = null;
    }
}

async function runClient(ev) {
    const fn = PAGE_TOOLS[ev.name];
    let result;
    try {
        result = fn ? await fn(ev.args || {}) : { ok: false, content: `The page has no tool ${ev.name}.` };
    } catch (e) {
        result = { ok: false, content: `${ev.name} failed in the page: ${e && e.message || e}` };
    }
    try { await post('/reply', { session: state.session, id: ev.id, result }); } catch (e) { /* the service times the call out */ }
}

function busy(on) {
    state.busy = on;
    panel.querySelector('.ecp-send').style.display = on ? 'none' : '';
    panel.querySelector('.ecp-stop').style.display = on ? '' : 'none';
}

function stop() {
    window.__ecpStop = true;
    if (state.session) post('/stop', { session: state.session }).catch(() => {});
    document.querySelectorAll('#ecp .ecp-card button[data-c="reject"]').forEach((b) => b.click());
    setTimeout(() => { if (state.abort) state.abort.abort(); }, 1500);
}

/** An approval card in the chat: resolves with {choice, note}. */
function card(title, html, choices, onShow) {
    ensurePanel();
    toggle(true);
    if (state.view !== 'chat') show('chat');
    return new Promise((resolve) => {
        const d = add('', `<div class="ecp-card"><h4>${esc(title)}</h4>${html}<div class="ecp-row"><input placeholder="Note (optional)">` +
            choices.map(([k, l], i) => `<button data-c="${k}" class="${i === 0 ? 'ecp-primary' : ''}">${esc(l)}</button>`).join('') + '</div></div>');
        d.querySelectorAll('button[data-c]').forEach((b) => {
            b.onclick = () => {
                const note = d.querySelector('input').value.trim();
                d.querySelector('.ecp-row').innerHTML = `<span class="ecp-muted">${b.dataset.c === choices[0][0] ? '✓ ' : '✗ '}${esc(b.textContent)}${note ? ' · ' + esc(note) : ''}</span>`;
                resolve({ choice: b.dataset.c, note });
            };
        });
        if (onShow) try { onShow(); } catch (e) { /* only a highlight */ }
    });
}

// ------------------------------------------------------------------------------------------------ history, help, settings
async function renderChats() {
    body().innerHTML = '<div class="ecp-muted">Loading…</div>';
    try {
        const j = await (await fetch(api('/chats'))).json();
        if (!j.chats.length) { body().innerHTML = '<div class="ecp-muted">No saved chats yet.</div>'; return; }
        body().innerHTML = '<div class="ecp-help-list">' + j.chats.map((c) => `<div style="display:flex;gap:6px;align-items:center"><a data-id="${esc(c.id)}" style="flex:1">${esc(c.title)}</a><span class="ecp-muted">${new Date(c.updated * 1000).toLocaleString()}</span><button class="ecp-icon" data-del="${esc(c.id)}" title="Delete">🗑</button></div>`).join('') + '</div>';
        body().querySelectorAll('a[data-id]').forEach((a) => { a.onclick = () => openChat(a.dataset.id); });
        body().querySelectorAll('button[data-del]').forEach((b) => { b.onclick = async () => { await fetch(api('/chats/' + b.dataset.del), { method: 'DELETE' }); renderChats(); }; });
    } catch (e) { body().innerHTML = offline(); }
}

async function openChat(id) {
    const j = await (await fetch(api('/chats/' + id))).json();
    state.session = j.id;
    chatDom = document.createElement('div');
    panel.querySelector('.ecp-title').textContent = j.title || 'Copilot';
    setMode(j.mode || 'ask');
    show('chat');
    for (const ev of j.transcript || []) {
        if (ev.type === 'user') add('ecp-user', esc(ev.text));
        else if (ev.type === 'assistant') add('ecp-asst', md(ev.text));
        else if (ev.type === 'tool_result') add('', `<details class="ecp-tool"><summary>${ev.ok ? '✓' : '✗'} ${esc(ev.name)}</summary><pre>${esc(ev.preview)}</pre></details>`);
        else if (ev.type === 'notice' || ev.type === 'mode') add('ecp-notice', esc(ev.text || 'Now in Build mode.'));
        else if (ev.type === 'error') add('ecp-err', '⚠ ' + esc(ev.text));
    }
}

const offline = () => `<p class="ecp-err">The Copilot service is not running at ${esc(base())}.</p><p>Start it with <code>start-copilot.cmd</code> in the electrisim folder, then try again.</p>`;

let helpCache = null;
async function renderHelp(topic) {
    const studies = STUDY_FAMILIES.map((f) => `<h4 style="margin:10px 0 2px">${esc(f.label)}</h4><div class="ecp-muted">${esc(f.when)}</div><ul>` +
        f.items.map(([, label, , when, engine]) => `<li><b>${esc(label)}</b>: ${esc(when)}${engine ? ` <span class="ecp-muted">(${esc(engine)})</span>` : ''}</li>`).join('') + '</ul>').join('');
    if (!helpCache) { try { helpCache = await (await fetch(api('/help'))).json(); } catch (e) { helpCache = null; } }
    const guide = helpCache ? helpCache.guide : [];
    const comps = helpCache ? helpCache.components : [];
    const tuts = (helpCache && helpCache.tutorials) || [];
    const pages = [...guide.map((p) => ({ id: p.id, title: p.title, html: md(p.text.replace(/^[^\n]*\n/, '')) })),
        { id: 'studies', title: 'Study Guide', html: studies },
        ...tuts.map((p) => ({ id: p.id, title: p.title, html: md(p.text.replace(/^# [^\n]*\n/, '')) })),
        ...comps.map((p) => ({ id: p.id, title: p.title, html: md(p.text) }))];
    if (topic) {
        const p = pages.find((x) => x.id === topic || x.title === topic);
        if (p) {
            body().innerHTML = `<a class="ecp-back" style="cursor:pointer;color:#2f4ea0">← Help</a><h3 style="margin:8px 0">${esc(p.title)}</h3>${p.html}`;
            body().querySelector('.ecp-back').onclick = () => renderHelp();
            body().scrollTop = 0;
            return;
        }
    }
    body().innerHTML = `<input class="ecp-hs" placeholder="Search help…" style="width:100%;margin-bottom:8px">
      <div class="ecp-help-list">
        <div class="ecp-muted">Guide</div>${guide.map((p) => `<a data-t="${esc(p.id)}">${esc(p.title)}</a>`).join('') || (helpCache ? '' : offline())}
        <div class="ecp-muted" style="margin-top:8px">Studies</div><a data-t="studies">Study Guide: which study to use</a>
        ${tuts.length ? `<div class="ecp-muted" style="margin-top:8px">Tutorials</div>${tuts.map((p) => `<a data-t="${esc(p.id)}">${esc(p.title.replace(/^Tutorial: /, ''))}</a>`).join('')}` : ''}
        <div class="ecp-muted" style="margin-top:8px">Component Reference</div>${comps.map((p) => `<a data-t="${esc(p.id)}">${esc(p.title.replace(/ parameters$/, ''))}</a>`).join('')}
      </div>`;
    body().querySelectorAll('a[data-t]').forEach((a) => { a.onclick = () => renderHelp(a.dataset.t); });
    const hs = body().querySelector('.ecp-hs');
    hs.oninput = () => {
        const q = hs.value.toLowerCase().trim();
        body().querySelectorAll('.ecp-help-list a').forEach((a) => {
            const p = pages.find((x) => x.id === a.dataset.t);
            a.style.display = !q || (p && (p.title + ' ' + textOf(p.html)).toLowerCase().includes(q)) ? '' : 'none';
        });
    };
    hs.addEventListener('keydown', (e) => e.stopPropagation());
}

async function refreshStatus() {
    try {
        state.status = await (await fetch(api('/status'))).json();
        state.settings = state.status.settings;
        const s = state.settings;
        const badge = panel.querySelector('.ecp-model');
        // Claude needs a key or an `ant auth login` sign-in; without one, say so rather than name a model
        const noKey = s.provider === 'anthropic' && state.status.keys && !state.status.keys.anthropic;
        badge.textContent = noKey ? 'Claude: no key' : s.provider === 'anthropic' ? (s.model || 'Claude') : (s.model || 'local model');
        badge.title = noKey ? 'No Claude key or sign-in: open Settings' : 'Model';
        badge.style.cssText = noKey ? 'background:#fdecea;color:#b71c1c;cursor:pointer' : '';
        badge.onclick = noKey ? () => show('settings') : null;
        return state.status;
    } catch (e) {
        panel.querySelector('.ecp-model').textContent = 'offline';
        return null;
    }
}

async function renderSettings() {
    body().innerHTML = '<div class="ecp-muted">Loading…</div>';
    const st = await refreshStatus();
    if (!st) { body().innerHTML = offline() + serviceUrlField(); wireUrl(); return; }
    const s = st.settings;
    const local = Object.entries(st.local).flatMap(([name, v]) => v.models.map((m) => ({ name, url: v.url, model: m })));
    const key = st.keys.anthropic;
    body().innerHTML = `<div class="ecp-form">
      <label>Model provider</label>
      <select class="ecp-prov"><option value="anthropic">Claude (Anthropic API)</option><option value="openai_compat">Local model (LM Studio, Ollama, llama.cpp)</option></select>
      <label>Model</label><input class="ecp-modelin" placeholder="claude-opus-5-5, or blank for the server's loaded model">
      <div class="ecp-localonly"><label>Server URL</label><input class="ecp-url" placeholder="http://localhost:1234/v1">
        <div class="ecp-muted" style="margin-top:4px">${local.length ? 'Found: ' + local.map((l) => `<a href="#" data-u="${esc(l.url)}" data-m="${esc(l.model)}">${esc(l.name)}: ${esc(l.model)}</a>`).join(', ') : 'No local model server found (LM Studio: start its server; Ollama: run ollama serve).'}</div></div>
      <div class="ecp-claudeonly"><label>Claude key</label>
        <div class="ecp-muted">${key ? `Key found (${esc(key)}).` : 'No key saved. The Claude SDK also uses an <code>ant auth login</code> sign-in or ANTHROPIC_API_KEY set before the service starts.'}</div>
        <div style="display:flex;gap:6px;margin-top:4px"><input type="password" class="ecp-key" placeholder="Paste a key to keep in Windows Credential Manager" autocomplete="off" style="flex:1"><button class="ecp-savekey">Save key</button>${key === 'keyring' ? '<button class="ecp-delkey">Remove</button>' : ''}</div></div>
      <div style="display:flex;gap:6px;margin-top:12px"><button class="ecp-primary ecp-save">Save</button><button class="ecp-test">Test this model</button><span class="ecp-muted ecp-testout"></span></div>
      <p class="ecp-muted" style="margin-top:14px">What leaves this computer: with Claude, your messages, the parts of the diagram the Copilot reads, and help passages go to Anthropic's API. With a local model nothing leaves the computer. Keys stay in Windows Credential Manager and are never sent to this page.</p>
      ${serviceUrlField()}</div>`;
    const $ = (q) => body().querySelector(q);
    $('.ecp-prov').value = s.provider;
    $('.ecp-modelin').value = s.model || '';
    $('.ecp-url').value = s.base_url || '';
    const sync = () => { const loc = $('.ecp-prov').value === 'openai_compat'; $('.ecp-localonly').style.display = loc ? '' : 'none'; $('.ecp-claudeonly').style.display = loc ? 'none' : ''; };
    $('.ecp-prov').onchange = () => {
        sync();
        if ($('.ecp-prov').value === 'anthropic' && !/^claude/.test($('.ecp-modelin').value)) $('.ecp-modelin').value = 'claude-opus-5-5';
        if ($('.ecp-prov').value === 'openai_compat' && /^claude/.test($('.ecp-modelin').value)) $('.ecp-modelin').value = local[0] ? local[0].model : '';
        if ($('.ecp-prov').value === 'openai_compat' && !$('.ecp-url').value) $('.ecp-url').value = local[0] ? local[0].url : 'http://localhost:1234/v1';
    };
    sync();
    body().querySelectorAll('a[data-u]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); $('.ecp-url').value = a.dataset.u; $('.ecp-modelin').value = a.dataset.m; }; });
    body().querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => e.stopPropagation()));
    const save = async () => {
        const r = await (await post('/settings', { provider: $('.ecp-prov').value, model: $('.ecp-modelin').value.trim(), base_url: $('.ecp-url').value.trim() })).json();
        if (r.error) throw new Error(r.error);
        await refreshStatus();
    };
    $('.ecp-save').onclick = async () => { try { await save(); $('.ecp-testout').textContent = 'Saved.'; } catch (e) { $('.ecp-testout').textContent = e.message; } };
    $('.ecp-test').onclick = async () => {
        $('.ecp-testout').textContent = 'Asking the model…';
        try { await save(); const r = await (await post('/test', {})).json(); $('.ecp-testout').textContent = r.ok ? `✓ ${r.model} answered: ${r.reply}` : '✗ ' + r.error; } catch (e) { $('.ecp-testout').textContent = '✗ ' + e.message; }
    };
    $('.ecp-savekey').onclick = async () => {
        const k = $('.ecp-key').value.trim();
        if (!k) return;
        const r = await (await post('/key', { provider: 'anthropic', key: k })).json();
        $('.ecp-key').value = '';
        $('.ecp-testout').textContent = r.error ? r.error : 'Key saved.';
        renderSettings();
    };
    const del = $('.ecp-delkey');
    if (del) del.onclick = async () => { await post('/key', { provider: 'anthropic', key: '' }); renderSettings(); };
    wireUrl();
}

const serviceUrlField = () => `<label style="margin-top:14px">Copilot service</label><input class="ecp-svc" value="${esc(base())}">`;
function wireUrl() {
    const i = body().querySelector('.ecp-svc');
    if (!i) return;
    i.addEventListener('keydown', (e) => e.stopPropagation());
    i.onchange = () => { localStorage.setItem(URL_KEY, i.value.trim()); helpCache = null; renderSettings(); };
}

// ------------------------------------------------------------------------------------------------ menu, toolbar, keys
function openHelp(topic) { toggle(true); show('help'); if (topic) renderHelp(topic); }

window.electrisimBuildHelpMenu = function (menus, menu, parent) {
    const ui = menus.editorUi;
    menu.addItem('Copilot  (F1)', null, () => { toggle(true); show('chat'); }, parent);
    menu.addItem('Ask Copilot about the Selection', null, () => askAboutSelection(), parent, null, !!(graphOf() && graphOf().getSelectionCells().some(isElement)));
    menu.addSeparator(parent);
    menu.addItem('Getting Started', null, () => openHelp('guide:Getting started'), parent);
    menu.addItem('Study Guide', null, () => openHelp('studies'), parent);
    menu.addItem('Component Reference', null, () => openHelp(), parent);
    menu.addItem('Keyboard Shortcuts', null, () => openHelp('guide:Keyboard shortcuts'), parent);
    menu.addSeparator(parent);
    const req = ui.actions.get('simulateOtherFeatureRequest');
    if (req) menu.addItem('Request a Study…', null, () => req.funct(), parent);
    menu.addItem('About Electrisim', null, () => openHelp('guide:intro'), parent);
};

window.electrisimCopilotToolbarButton = function (toolbar) {
    const a = toolbar.addButton('', 'Copilot: ask about Electrisim and your diagram (F1)', () => toggle());
    a.innerHTML = `<span style="display:inline-flex;align-items:center;gap:5px;color:#fff;font-weight:600;font-size:12px;line-height:1">${COPILOT_GLYPH}Copilot</span>`;
    Object.assign(a.style, { backgroundColor: '#5b4bb7', marginLeft: '6px', width: 'auto', padding: '0 10px', borderRadius: '4px', display: 'inline-flex', alignItems: 'center', height: '28px', opacity: '1' });
    a.className = a.className.replace(/geSprite\S*/g, '');
    return a;
};

function askAboutSelection() {
    const g = graphOf();
    const sel = g ? g.getSelectionCells().filter(isElement) : [];
    if (!sel.length) return;
    toggle(true);
    const names = sel.slice(0, 5).map((c) => `${nameOf(c) || c.id} (${typeOf(c)})`).join(', ');
    panel.querySelector('textarea').value = `Tell me about ${names}: what it is, whether its parameters look sensible, and its latest results.`;
    panel.querySelector('textarea').focus();
}

function hookPopupMenu() {
    const M = window.Menus;
    if (!M || M.prototype.__ecpHooked) return;
    const orig = M.prototype.createPopupMenu;
    M.prototype.createPopupMenu = function (menu, cell, evt) {
        orig.apply(this, arguments);
        const g = this.editorUi.editor.graph;
        if (g.getSelectionCells().some(isElement)) {
            menu.addSeparator();
            menu.addItem('Ask Copilot about this', null, () => askAboutSelection());
        }
    };
    M.prototype.__ecpHooked = true;
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'F1') { e.preventDefault(); toggle(); }
}, true);
hookPopupMenu();
window.addEventListener('load', hookPopupMenu);

window.electrisimCopilotToggle = toggle;
window.electrisimCopilotPlace = place;
window.electrisimCopilotAsk = (text) => { toggle(true); show('chat'); send(text); };
window.electrisimCopilotTools = PAGE_TOOLS;   // for tests in the browser console
