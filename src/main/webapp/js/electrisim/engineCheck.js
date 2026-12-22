/**
 * Engine check before each run (user's request, 21 Dec 2026: "Add the engine check before each run").
 *
 * A study runs on one engine: pandapower or OpenDSS. An element the chosen engine does not know is
 * left out of the request, so the results look complete but are not. This check sits on the app's
 * requests to the backend: when a study request goes out (its parameters' typ names the engine, as
 * "…PandaPower…" or "…OpenDss…"), it compares the elements in the request with the elements in the
 * diagram. If any are missing it asks before sending: "Run without them" or "Cancel".
 *
 * Exact, not a hand-kept list: it reads what each engine's own collector put in the request. Elements
 * are matched by cell id or by mxObjectId (the OpenDSS collector names elements "mxCell#N").
 * The same answer holds for repeated requests of one run (time series, contingencies) for two minutes.
 */

const ENGINES = [[/OpenDss/i, 'OpenDSS'], [/PandaPower/i, 'pandapower']];
// Diagram cells that are never sent as elements of their own: result boxes, the short circuit's
// fault-location markers and the power-flow arrows (as sldView/diagramOps.js counts them).
const NOT_ELEMENTS = /^(Result|NotEditableLine|FaultMarker|FlowArrow)/;
const REMEMBER_MS = 120000;

let remembered = null;   // { key, until }

const typeOf = (cell) => (/(?:^|;)shapeELXXX=([^;]+)/.exec(String((cell && cell.style) || '')) || [])[1] || null;
const nameOf = (cell) => {
    const v = cell && cell.value;
    const get = (k) => (v && v.getAttribute ? v.getAttribute(k) : null);
    return get('name') || get('userFriendlyName') || typeOf(cell);
};

/** The engine of a study request body, or null when it is not one. */
function engineOf(body) {
    if (typeof body !== 'string' || body.length < 50 || !/PandaPower|OpenDss/i.test(body)) return null;
    let data;
    try { data = JSON.parse(body); } catch (e) { return null; }
    const items = Array.isArray(data) ? data : data && typeof data === 'object' ? Object.values(data) : [];
    for (const it of items) {
        const typ = it && typeof it.typ === 'string' ? it.typ : '';
        if (!/Parameters|PandaPower|OpenDss/i.test(typ)) continue;
        for (const [re, name] of ENGINES) if (re.test(typ)) return { engine: name, data };
    }
    return null;
}

/** Every id and name string in the request. */
function requestKeys(data) {
    const keys = new Set();
    const walk = (x, depth) => {
        if (!x || typeof x !== 'object' || depth > 6) return;
        for (const k of ['id', 'name']) if (typeof x[k] === 'string') keys.add(x[k]);
        for (const v of Object.values(x)) walk(v, depth + 1);
    };
    walk(data, 0);
    return keys;
}

/** Diagram elements (current page) that the request leaves out. */
export function missingElements(graph, data) {
    const model = graph && graph.getModel ? graph.getModel() : null;
    if (!model) return [];
    const keys = requestKeys(data);
    const out = [];
    for (const c of Object.values(model.cells || {})) {
        const t = typeOf(c);
        if (!t || NOT_ELEMENTS.test(t)) continue;
        const mx = String(c.mxObjectId || '');
        if (keys.has(c.id) || keys.has(mx) || keys.has(mx.replace('#', '_'))) continue;
        out.push({ cell: c, type: t, name: nameOf(c) });
    }
    return out;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

const CSS = `
.elx-engchk-back{position:fixed;inset:0;background:rgba(31,35,40,.35);z-index:2147483000;display:flex;align-items:center;justify-content:center;font:13px/1.45 system-ui,-apple-system,'Segoe UI',Arial,sans-serif}
.elx-engchk{background:#fff;border-radius:8px;box-shadow:0 12px 32px rgba(31,35,40,.25);width:min(480px,92vw);max-height:80vh;display:flex;flex-direction:column;color:#1f2328}
.elx-engchk h3{margin:0;padding:14px 18px 6px;font-size:15px}
.elx-engchk .msg{padding:0 18px 8px;color:#424a53}
.elx-engchk ul{margin:0;padding:6px 18px 6px 34px;overflow:auto;flex:1;border-top:1px solid #eaeef2;border-bottom:1px solid #eaeef2}
.elx-engchk li{margin:2px 0}
.elx-engchk li .n{color:#57606a}
.elx-engchk .btns{display:flex;justify-content:flex-end;gap:8px;padding:12px 18px}
.elx-engchk button{border:1px solid #d0d7de;background:#f6f8fa;border-radius:6px;padding:5px 14px;font:inherit;cursor:pointer}
.elx-engchk button.go{background:#0969da;border-color:#0969da;color:#fff}
`;

/** Ask the user; resolves true to run without the elements. */
function ask(engine, missing) {
    if (!document.getElementById('elx-engchk-css')) {
        const st = document.createElement('style');
        st.id = 'elx-engchk-css';
        st.textContent = CSS;
        document.head.appendChild(st);
    }
    const byType = new Map();
    for (const m of missing) {
        if (!byType.has(m.type)) byType.set(m.type, []);
        byType.get(m.type).push(m.name);
    }
    const rows = [...byType.entries()].map(([t, names]) => {
        const shown = names.slice(0, 6).map(esc).join(', ') + (names.length > 6 ? `, and ${names.length - 6} more` : '');
        return `<li><b>${esc(t)}</b> (${names.length}) <span class="n">${shown}</span></li>`;
    }).join('');
    const n = missing.length;
    const back = document.createElement('div');
    back.className = 'elx-engchk-back';
    back.innerHTML = `<div class="elx-engchk" role="dialog" aria-modal="true" aria-label="Elements left out of this study">`
        + `<h3>${n} element${n === 1 ? ' is' : 's are'} not in this ${esc(engine)} study</h3>`
        + `<div class="msg">${esc(engine)} does not model ${n === 1 ? 'this element' : 'these elements'}, so the study runs as if ${n === 1 ? 'it were' : 'they were'} not in the diagram. `
        + `To include ${n === 1 ? 'it' : 'them'}, cancel and run the study on the other engine.</div>`
        + `<ul>${rows}</ul>`
        + `<div class="btns"><button class="cancel">Cancel</button><button class="go">Run without them</button></div></div>`;
    document.body.appendChild(back);
    return new Promise((resolve) => {
        const done = (yes) => { document.removeEventListener('keydown', key, true); back.remove(); resolve(yes); };
        const key = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); done(false); } };
        document.addEventListener('keydown', key, true);
        back.querySelector('.cancel').addEventListener('click', () => done(false));
        back.querySelector('.go').addEventListener('click', () => done(true));
        back.querySelector('.go').focus();
    });
}

function currentGraph() {
    const app = window.App;
    const ui = app && (app._editorUi || (app.main && app.main.editor && app.main.editor.editorUi));
    return ui && ui.editor ? ui.editor.graph : null;
}

/** Install once: wraps fetch so every study, old and new, passes through the check. */
export function installEngineCheck() {
    if (window.__elxEngineCheck) return;
    window.__elxEngineCheck = true;
    const base = window.fetch.bind(window);
    window.fetch = async function (input, init) {
        try {
            const method = (init && init.method) || (input && input.method) || 'GET';
            const found = /post/i.test(method) && init ? engineOf(init.body) : null;
            if (found) {
                const missing = missingElements(currentGraph(), found.data);
                if (missing.length) {
                    const key = found.engine + '|' + missing.map((m) => m.cell.id).sort().join(',');
                    const ok = remembered && remembered.key === key && Date.now() < remembered.until;
                    if (!ok) {
                        const yes = await ask(found.engine, missing);
                        if (!yes) {
                            remembered = null;
                            throw new DOMException(`Cancelled: ${missing.length} element(s) are not in ${found.engine} studies`, 'AbortError');
                        }
                        remembered = { key, until: Date.now() + REMEMBER_MS };
                    }
                }
            }
        } catch (e) {
            if (e && e.name === 'AbortError') throw e;
            console.warn('Engine check skipped:', e);
        }
        return base(input, init);
    };
}

installEngineCheck();
