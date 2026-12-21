// operatingState.js - studies run in an operating state of the network's mgtwin Site.
//
// The drawn diagram is the network's normal state. A Site (mgtwin's record of the network) declares its other
// operating states - a board lost, a black-start step, a transfer - each by its switches, its sources and its load
// transfers. Loaded here (Insert > Operating State..., above the studies), a state chosen is sent with every study
// as `mgtwin_state`; the backend reads it onto the drawn network (mgtwin_site_io.apply_state) and the study runs in
// it. A banner over the drawing names the state while one is chosen. Insert > Export as mgtwin Site... writes the
// drawn network as a Site, the loaded Site lending its states and relays. Insert > Check Design... runs mgtwin's gates
// on the drawn network (with the Site's states and relays), and a study run in a state comes back labelled with the
// twin's verdict on it - inside, provisional or outside, and why - shown in the banner. Insert > Apply Site
// Protection... puts the Site's relay settings on the drawn breakers (their Protection tab), for a settings group.

import ENV, { getBackendUrlCandidates } from './config/environment.js';
import { prepareNetworkData } from './utils/networkDataPreparation.js';

const STORE_KEY = 'electrisim.mgtwinState';
const current = { site: null, fileName: '', stateId: null };
let lastLabel = null;      // the envelope's verdict on the last study run in a state: {verdict, why, study}

function stripSlash(u) {
    return String(u || '').replace(/\/+$/, '');
}

function backendRoots() {
    const list = [];
    try { list.push(...(getBackendUrlCandidates() || [])); } catch (e) { /* candidates are optional */ }
    if (ENV && ENV.backendUrl) list.push(ENV.backendUrl);
    return new Set(list.map(stripSlash));
}

function backendUrl(path) {
    return stripSlash((ENV && ENV.backendUrl) || 'http://localhost:5000') + path;
}

function save() {
    try {
        if (current.site && current.stateId) {
            localStorage.setItem(STORE_KEY, JSON.stringify(current));
        } else {
            localStorage.removeItem(STORE_KEY);
        }
    } catch (e) { /* storage may be unavailable: the choice then lasts the session */ }
}

function restore() {
    try {
        const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
        if (saved && saved.site && Array.isArray(saved.site.islands) && saved.stateId
                && saved.site.islands.some(i => i.id === saved.stateId)) {
            Object.assign(current, saved);
        }
    } catch (e) { /* nothing saved, or unreadable */ }
}

/** The state chosen ({site, fileName, stateId}), or null for the drawn (normal) state. */
export function activeOperatingState() {
    return current.site && current.stateId ? { ...current } : null;
}

export function setOperatingState(site, stateId, fileName = '') {
    current.site = site || null;
    current.fileName = fileName || current.fileName;
    current.stateId = site ? stateId : null;
    lastLabel = null;
    save();
    renderBanner();
}

// --- every study request to the backend carries the state chosen --------------------------------------------------
function installFetchHook() {
    if (typeof window === 'undefined' || window.fetch._elOperatingState) return;
    const original = window.fetch.bind(window);
    const hooked = function (input, init) {
        let study = null;
        try {
            const state = activeOperatingState();
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = String((init && init.method) || 'GET').toUpperCase();
            if (state && method === 'POST' && init && typeof init.body === 'string' && backendRoots().has(stripSlash(url))) {
                const body = JSON.parse(init.body);
                // a study: the diagram's elements with the study's parameters in cell '0'
                if (body && typeof body === 'object' && body['0'] && typeof body['0'].typ === 'string'
                        && !body.mgtwin_state) {
                    body.mgtwin_state = { site: state.site, state_id: state.stateId };
                    init = { ...init, body: JSON.stringify(body) };
                    study = String(body['0'].typ).replace(/ Parameters$/, '');
                }
            }
        } catch (e) {
            // not a JSON study body: sent as it was
        }
        const pending = original(input, init);
        if (!study) return pending;
        return pending.then(res => {
            // the twin's verdict on this study in this state (X-Electrisim-Envelope), for the banner
            const verdict = res.headers && res.headers.get('X-Electrisim-Envelope');
            const missing = (res.headers && res.headers.get('X-Electrisim-State-Missing')) || '';
            lastLabel = verdict || missing ? { verdict, why: res.headers.get('X-Electrisim-Envelope-Why') || '', study,
                                               missing: missing ? missing.split(', ') : [] } : null;
            renderBanner();
            return res;
        });
    };
    hooked._elOperatingState = true;
    window.fetch = hooked;
}

/** A study's payload type as words: 'PowerFlowPandaPower' -> 'Power Flow'. */
function studyName(typ) {
    return String(typ || 'study').replace(/(PandaPower|OpenDss|OpenDSS|Andes|Electrisim)$/, '')
        .replace(/([a-z])([A-Z])/g, '$1 $2').trim() || 'study';
}

// --- the banner ------------------------------------------------------------------------------------------------
let banner = null;
let openDialog = () => {};

function renderBanner() {
    if (typeof document === 'undefined') return;
    const state = activeOperatingState();
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'el-operating-state-banner';
        Object.assign(banner.style, {
            // at the foot of the drawing, clear of the toolbar (its Simulate button) and the page tabs
            position: 'fixed', bottom: '44px', left: '50%', transform: 'translateX(-50%)', zIndex: 9,
            background: '#FFF4E0', border: '1px solid #E0A040', borderRadius: '14px', padding: '4px 12px',
            font: '12px Arial, sans-serif', color: '#5A3A00', boxShadow: '0 1px 4px rgba(0,0,0,0.15)',
            display: 'none', alignItems: 'center', gap: '8px', cursor: 'pointer'
        });
        banner.title = 'Studies run in this operating state of the Site. Click to change it.';
        banner.addEventListener('click', ev => {
            if (ev.target && ev.target.dataset && ev.target.dataset.clear) {
                setOperatingState(current.site, null);
            } else {
                openDialog();
            }
        });
        document.body.appendChild(banner);
    }
    if (!state) {
        banner.style.display = 'none';
        return;
    }
    const island = state.site.islands.find(i => i.id === state.stateId) || {};
    banner.innerHTML = '';
    const text = document.createElement('span');
    text.textContent = `Operating state: ${state.stateId}` + (island.description ? ` - ${island.description}` : '')
        + ` (${state.site.id || state.fileName})`;
    if (lastLabel && lastLabel.missing && lastLabel.missing.length) {
        // the state names elements the drawing does not have: those parts of it were not applied
        const warn = document.createElement('span');
        const n = lastLabel.missing.length;
        warn.textContent = `${n} name${n === 1 ? '' : 's'} not on this diagram`;
        warn.title = `The last ${studyName(lastLabel.study)} ran without these parts of the state, which this diagram `
            + `does not have:\n- ${lastLabel.missing.join('\n- ')}\nIs this the Site of another network?`;
        Object.assign(warn.style, { background: '#FBE0E0', color: '#B71C1C', border: '1px solid #B71C1C',
                                    borderRadius: '10px', padding: '0 8px', fontWeight: 'bold', fontSize: '11px' });
        text.append(' ', warn);
    }
    if (lastLabel && lastLabel.verdict) {
        const colours = { inside: ['#E3F4E3', '#2E7D32'], provisional: ['#FFF0C2', '#8A6100'], outside: ['#FBE0E0', '#B71C1C'] };
        const [bg, fg] = colours[lastLabel.verdict] || ['#eee', '#333'];
        const chip = document.createElement('span');
        chip.textContent = `last result: ${lastLabel.verdict.toUpperCase()}`;
        chip.title = `The twin's verdict on the last ${studyName(lastLabel.study)} in this state`
            + (lastLabel.why ? `:\n- ${lastLabel.why.split('; ').join('\n- ')}` : ': nothing in the Site qualifies it.');
        Object.assign(chip.style, { background: bg, color: fg, border: `1px solid ${fg}`, borderRadius: '10px',
                                    padding: '0 8px', fontWeight: 'bold', fontSize: '11px' });
        text.append(' ', chip);
    }
    const clear = document.createElement('span');
    clear.textContent = '×';
    clear.dataset.clear = '1';
    clear.title = 'Back to the drawn (normal) state';
    Object.assign(clear.style, { fontWeight: 'bold', fontSize: '14px', marginLeft: '6px' });
    banner.append(text, clear);
    banner.style.display = 'flex';
}

// --- the dialogs -------------------------------------------------------------------------------------------------
function modal(title, build) {
    const shade = document.createElement('div');
    // above the result windows (dashboards, the flow legend: 10000 - 10030) and the Copilot panel
    Object.assign(shade.style, { position: 'fixed', inset: '0', background: 'rgba(0,0,0,0.3)', zIndex: 10050,
                                 display: 'flex', alignItems: 'center', justifyContent: 'center' });
    const box = document.createElement('div');
    Object.assign(box.style, { background: '#fff', borderRadius: '6px', padding: '16px 18px', width: 'min(640px, 92vw)',
                               maxHeight: '82vh', overflow: 'auto', font: '13px Arial, sans-serif', color: '#222',
                               boxShadow: '0 4px 18px rgba(0,0,0,0.25)' });
    const h = document.createElement('div');
    h.textContent = title;
    Object.assign(h.style, { fontWeight: 'bold', fontSize: '15px', marginBottom: '10px' });
    box.appendChild(h);
    const close = () => shade.remove();
    build(box, close);
    shade.appendChild(box);
    shade.addEventListener('click', ev => { if (ev.target === shade) close(); });
    document.body.appendChild(shade);
}

function button(text, onClick, primary = false) {
    const b = document.createElement('button');
    b.textContent = text;
    Object.assign(b.style, { marginLeft: '8px', padding: '5px 14px', borderRadius: '4px', cursor: 'pointer',
                             border: primary ? '1px solid #2E5597' : '1px solid #bbb',
                             background: primary ? '#2E5597' : '#f4f4f4', color: primary ? '#fff' : '#222' });
    b.addEventListener('click', onClick);
    return b;
}

function readSiteFile(onSite) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.addEventListener('change', () => {
        const f = input.files && input.files[0];
        if (!f) return;
        f.text().then(txt => {
            const site = JSON.parse(txt);
            if (!site || !Array.isArray(site.islands)) throw new Error('no operating states (islands) in it');
            onSite(site, f.name);
        }).catch(err => alert(`Not an mgtwin Site: ${err.message}`));
    });
    input.click();
}

function stateDialog(ui) {
    modal('Operating state', (box, close) => {
        const intro = document.createElement('p');
        intro.textContent = 'Studies run in the state chosen: its switches, its sources and its load transfers, as the '
            + "Site declares them - the drawn diagram stays as it is. The Site's names must be the diagram's. "
            + 'No Site file? Start one from the drawing and add the states here.';
        Object.assign(intro.style, { margin: '0 0 10px', color: '#555' });
        box.appendChild(intro);
        const siteLine = document.createElement('div');
        siteLine.style.marginBottom = '8px';
        box.appendChild(siteLine);
        const list = document.createElement('div');
        Object.assign(list.style, { border: '1px solid #ddd', borderRadius: '4px', maxHeight: '46vh', overflow: 'auto' });
        box.appendChild(list);
        const editor = document.createElement('div');
        box.appendChild(editor);
        let site = current.site ? JSON.parse(JSON.stringify(current.site)) : null;     // edited here, kept on Apply
        let fileName = current.fileName;
        let chosen = current.stateId;
        let edited = false;

        function row(id, label, detail) {
            const r = document.createElement('label');
            Object.assign(r.style, { display: 'flex', gap: '6px', padding: '6px 10px', borderBottom: '1px solid #eee', cursor: 'pointer' });
            const radio = document.createElement('input');
            radio.type = 'radio';
            radio.name = 'el-op-state';
            radio.checked = (chosen || null) === id;
            radio.addEventListener('change', () => { chosen = id; });
            const body = document.createElement('div');
            body.style.flex = '1';
            const t = document.createElement('b');
            t.textContent = label;
            const d = document.createElement('div');
            d.textContent = detail;
            Object.assign(d.style, { color: '#666', fontSize: '11px' });
            body.append(t, d);
            r.append(radio, body);
            if (id !== null) {
                const del = document.createElement('span');
                del.textContent = '×';
                del.title = `Remove the state ${id} from this Site`;
                Object.assign(del.style, { fontWeight: 'bold', fontSize: '15px', color: '#999', padding: '0 4px' });
                del.addEventListener('click', ev => {
                    ev.preventDefault();
                    site.islands = site.islands.filter(i => i.id !== id);
                    if (chosen === id) chosen = null;
                    edited = true;
                    render();
                });
                r.appendChild(del);
            }
            return r;
        }

        function render() {
            siteLine.textContent = site ? `Site: ${site.id || ''} ${site.name ? '- ' + site.name : ''} (${fileName || 'not saved'})`
                + (edited ? ' - changed: Save Site... to keep a file of it' : '') : 'No Site loaded.';
            list.innerHTML = '';
            list.appendChild(row(null, 'Normal (as drawn)', 'The diagram exactly as it is drawn.'));
            for (const i of (site && site.islands) || []) list.appendChild(row(i.id, i.id, describeState(i)));
            newBtn.disabled = saveBtn.disabled = !site;
        }

        // A state written here: the switches it opens or closes (against how each is drawn), the sources it runs,
        // whether the grid is there, a factor on every load and the relays' settings group.
        function stateForm() {
            editor.innerHTML = '';
            const form = document.createElement('div');
            Object.assign(form.style, { border: '1px solid #c9d3e6', borderRadius: '4px', padding: '8px 10px', marginTop: '8px', background: '#f7f9fd' });
            const line = (label, input, hint) => {
                const l = document.createElement('label');
                Object.assign(l.style, { display: 'flex', alignItems: 'center', gap: '8px', margin: '4px 0' });
                const s = document.createElement('span');
                s.textContent = label;
                s.style.minWidth = '120px';
                l.append(s, input);
                if (hint) { const h = document.createElement('span'); h.textContent = hint; Object.assign(h.style, { color: '#777', fontSize: '11px' }); l.appendChild(h); }
                form.appendChild(l);
                return input;
            };
            const text = (v, w = '180px') => { const i = document.createElement('input'); i.value = v; i.style.width = w; i.addEventListener('keydown', e => e.stopPropagation()); return i; };
            const ids = new Set((site.islands || []).map(i => i.id));
            let n = 1;
            while (ids.has(`STATE_${n}`)) n++;
            const idIn = line('State id', text(`STATE_${n}`));
            const descIn = line('Description', text('', '300px'));
            const base = (site.islands || [])[0] || {};
            const gridIn = document.createElement('input');
            gridIn.type = 'checkbox';
            gridIn.checked = base.grid_connected !== false;
            line('Grid connected', gridIn, 'the external grid feeds this state');
            const scaleIn = line('All loads x', text('1', '60px'), 'a factor on every load (1 = as drawn)');
            const groupIn = line('Settings group', text(base.settings_group || 'A', '40px'), 'the relays\' group in this state');
            const pick = (title, items, hint) => {
                const h = document.createElement('div');
                h.textContent = title;
                Object.assign(h.style, { fontWeight: 'bold', margin: '8px 0 2px' });
                const note = document.createElement('div');
                note.textContent = hint;
                Object.assign(note.style, { color: '#777', fontSize: '11px' });
                const grid = document.createElement('div');
                Object.assign(grid.style, { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', maxHeight: '22vh', overflow: 'auto' });
                const boxes = items.map(([id, label, on]) => {
                    const l = document.createElement('label');
                    l.style.fontSize = '12px';
                    const c = document.createElement('input');
                    c.type = 'checkbox';
                    c.checked = on;
                    c.dataset.id = id;
                    l.append(c, ' ' + label);
                    grid.appendChild(l);
                    return c;
                });
                form.append(h, note, grid);
                return boxes;
            };
            const swBoxes = pick('Switches', (site.switches || []).map(sw => [sw.id, `${sw.id} (${sw.normally_closed ? 'closed' : 'open'})`, false]),
                'Tick a switch to change it from how it is drawn: a closed one opens, an open one (a tie) closes.');
            const sources = [...(site.converters || []), ...(site.machines || [])];
            const srcBoxes = sources.length ? pick('Sources running', sources.map(x => [x.id, x.id, (base.energized_source_ids || []).includes(x.id) || !base.id]),
                'The generators and converters that run in this state.') : [];
            const err = document.createElement('div');
            Object.assign(err.style, { color: '#B71C1C', fontSize: '12px', minHeight: '16px' });
            const row2 = document.createElement('div');
            Object.assign(row2.style, { textAlign: 'right', marginTop: '6px' });
            row2.append(button('Cancel', () => { editor.innerHTML = ''; }), button('Add state', () => {
                const id = idIn.value.trim().replace(/\s+/g, '_');
                const k = Number(scaleIn.value);
                if (!id || ids.has(id)) { err.textContent = id ? `There is already a state ${id}.` : 'Give the state an id.'; return; }
                if (!(k > 0)) { err.textContent = 'The load factor must be a number above 0.'; return; }
                const flip = swBoxes.filter(c => c.checked).map(c => site.switches.find(sw => sw.id === c.dataset.id));
                const state = {
                    id, description: descIn.value.trim(), grid_connected: gridIn.checked,
                    energized_source_ids: srcBoxes.filter(c => c.checked).map(c => c.dataset.id),
                    open_switches: flip.filter(sw => sw.normally_closed).map(sw => sw.id),
                    closed_switches: flip.filter(sw => !sw.normally_closed).map(sw => sw.id),
                    load_factors: k === 1 ? {} : Object.fromEntries((site.loads || []).map(ld => [ld.id, k])),
                    settings_group: groupIn.value.trim() || 'A'
                };
                site.islands = [...(site.islands || []), state];
                chosen = id;
                edited = true;
                editor.innerHTML = '';
                render();
            }, true));
            form.append(err, row2);
            editor.appendChild(form);
            idIn.focus();
        }

        async function fromDrawing() {
            try {
                siteLine.textContent = 'Reading the drawing...';
                const response = await fetch(backendUrl('/mgtwin/site'), {
                    method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ diagram: drawnNetwork(ui.editor.graph), site_id: siteIdOf(ui), template: site || undefined })
                });
                const out = await response.json();
                if (!response.ok || out.error) throw new Error(out.message || response.status);
                site = out;
                fileName = '';
                chosen = null;
                edited = true;
                render();
            } catch (err) {
                render();
                alert(`The drawing could not be read as a Site: ${err.message}`);
            }
        }

        const actions = document.createElement('div');
        Object.assign(actions.style, { marginTop: '12px', textAlign: 'right' });
        const newBtn = button('New state...', () => stateForm());
        const saveBtn = button('Save Site...', () => { downloadSite(site); fileName = `${site.id || 'site'}.mgtwin.json`; edited = false; render(); });
        const fromBtn = button('From the drawing', () => fromDrawing());
        fromBtn.title = 'Make a Site from the drawn network (with a Site loaded, it keeps the states and relays that still fit)';
        actions.append(
            button('Help', () => window.open('templates/tutorials/operating_states_mgtwin.md', '_blank', 'noopener')),
            button('Load Site...', () => readSiteFile((s, name) => { site = s; fileName = name; chosen = null; edited = false; render(); })),
            fromBtn, newBtn, saveBtn,
            button('Cancel', close),
            button('Apply', () => { setOperatingState(site, chosen, fileName); close(); }, true));
        actions.querySelectorAll('button').forEach(b => { b.style.marginTop = '6px'; });
        box.appendChild(actions);
        render();
    });
}

/** One line for a state: what it runs, what it switches, what it moves. */
function describeState(i) {
    const n = (i.energized_source_ids || []).length;
    const parts = [i.grid_connected === false ? 'islanded' : 'grid', `${n} source${n === 1 ? '' : 's'}`];
    if ((i.open_switches || []).length) parts.push(`opens ${i.open_switches.join(', ')}`);
    if ((i.closed_switches || []).length) parts.push(`closes ${i.closed_switches.join(', ')}`);
    const lf = Object.entries(i.load_factors || {});
    const same = lf.length > 1 && lf.every(([, v]) => v === lf[0][1]);
    if (same) parts.push(`loads x${lf[0][1]}`);
    else if (lf.length) parts.push('loads ' + lf.map(([k, v]) => `${k} x${v}`).join(', '));
    if (i.settings_group && i.settings_group !== 'A') parts.push(`settings group ${i.settings_group}`);
    return (i.description ? i.description + ' - ' : '') + parts.join('; ');
}

/** A Site id from the file's name: 'cigre_mv.drawio' -> 'CIGRE_MV'. */
function siteIdOf(ui) {
    let t = '';
    try { t = ui.getCurrentFile() ? ui.getCurrentFile().getTitle() : ''; } catch (e) { /* no file */ }
    return (t.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'DRAWN').toUpperCase();
}

function downloadSite(site) {
    const blob = new Blob([JSON.stringify(site, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${site.id || 'site'}.mgtwin.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// The drawn network as the studies send it (their shared payload builder), a load flow's parameters in cell '0'.
function drawnNetwork(graph) {
    return prepareNetworkData(graph, { typ: 'PowerFlowPandaPower Parameters', frequency: '50' }, { removeResultCells: false });
}

function findingsTable(out) {
    const wrap = document.createElement('div');
    const c = out.counts || {};
    const head = document.createElement('div');
    head.innerHTML = '';
    head.textContent = `mgtwin ${out.mgtwin_version}: ${c.fail || 0} FAIL, ${c.warn || 0} WARN, ${c.pass || 0} PASS`
        + ` across ${(out.states || []).length} operating states. The gates screen from ratings - a PASS is necessary,`
        + ' not sufficient; a study decides.';
    head.style.marginBottom = '8px';
    wrap.appendChild(head);
    const table = document.createElement('table');
    Object.assign(table.style, { borderCollapse: 'collapse', marginBottom: '10px', fontSize: '12px' });
    table.innerHTML = '<tr><th style="text-align:left;padding:2px 10px">Gate</th><th>FAIL</th><th>WARN</th><th>PASS</th></tr>';
    for (const [gate, n] of Object.entries(out.by_gate || {})) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td style="padding:2px 10px">${gate}</td><td style="text-align:center;color:${n.fail ? '#B71C1C' : '#888'}">${n.fail}</td>`
            + `<td style="text-align:center;color:${n.warn ? '#8A6100' : '#888'}">${n.warn}</td><td style="text-align:center;color:#888">${n.pass}</td>`;
        table.appendChild(tr);
    }
    wrap.appendChild(table);
    for (const n of out.notes || []) {
        const d = document.createElement('div');
        d.textContent = n;
        Object.assign(d.style, { color: '#555', fontSize: '12px', margin: '0 0 8px', padding: '4px 8px', background: '#f4f6fa', borderRadius: '4px' });
        wrap.appendChild(d);
    }
    for (const sev of ['fail', 'warn']) {
        const items = (out.findings || []).filter(f => f.severity === sev);
        if (!items.length) continue;
        const det = document.createElement('details');
        det.open = sev === 'fail';
        const sum = document.createElement('summary');
        sum.textContent = `${sev.toUpperCase()} (${items.length})`;
        Object.assign(sum.style, { fontWeight: 'bold', cursor: 'pointer', color: sev === 'fail' ? '#B71C1C' : '#8A6100' });
        det.appendChild(sum);
        for (const f of items.slice(0, 200)) {
            const d = document.createElement('div');
            Object.assign(d.style, { padding: '4px 0 4px 12px', borderBottom: '1px solid #eee', fontSize: '12px' });
            const where = document.createElement('div');
            where.textContent = `${f.gate} - ${f.scope}`;
            Object.assign(where.style, { color: '#555', fontSize: '11px' });
            const msg = document.createElement('div');
            msg.textContent = f.message;
            d.append(where, msg);
            if (f.remedy) {
                const fix = document.createElement('div');
                fix.textContent = `Remedy: ${f.remedy}`;
                Object.assign(fix.style, { color: '#2E5597', fontSize: '11px' });
                d.appendChild(fix);
            }
            det.appendChild(d);
        }
        wrap.appendChild(det);
    }
    return wrap;
}

/** mgtwin's gates on the drawn network, with the loaded Site's states and relays: the backend's answer. */
export async function checkDesignResult(ui) {
    const diagram = drawnNetwork(ui.editor.graph);
    const template = current.site || undefined;
    const response = await fetch(backendUrl('/mgtwin/check'), {
        method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ diagram, site_id: (template && template.id) || siteIdOf(ui), template })
    });
    const out = await response.json();
    if (!response.ok || out.error) throw new Error(out.message || response.status);
    return { ...out, site_loaded: !!template };
}

/** Choose a state of the loaded Site (null: the drawn state). False when no Site is loaded or it has no such state. */
export function chooseOperatingState(stateId) {
    if (!current.site || (stateId && !(current.site.islands || []).some(i => i.id === stateId))) return false;
    setOperatingState(current.site, stateId || null);
    return true;
}

/** The loaded Site and its states, for the Copilot: {site, file, active, states: [{id, summary}]}, or null. */
export function siteStates() {
    if (!current.site) return null;
    return { site: current.site.id || '', file: current.fileName || '', active: current.stateId || null,
             states: (current.site.islands || []).map(i => ({ id: i.id, summary: describeState(i) })) };
}

async function checkDesign(ui) {
    try {
        const out = await checkDesignResult(ui);
        const template = out.site_loaded;
        modal(`Check design - ${out.site_id}` + (template ? '' : ' (no Site loaded: the drawn state only)'), (box, close) => {
            box.appendChild(findingsTable(out));
            const actions = document.createElement('div');
            Object.assign(actions.style, { marginTop: '12px', textAlign: 'right' });
            actions.append(button('Close', close, true));
            box.appendChild(actions);
        });
    } catch (err) {
        alert(`The design could not be checked: ${err.message}`);
    }
}

async function exportSite(ui) {
    try {
        const graph = ui.editor.graph;
        const diagram = drawnNetwork(graph);
        const template = current.site || undefined;
        const response = await fetch(backendUrl('/mgtwin/site'), {
            method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ diagram, site_id: (template && template.id) || siteIdOf(ui), template })
        });
        const out = await response.json();
        if (!response.ok || out.error) throw new Error(out.message || response.status);
        downloadSite(out);
    } catch (err) {
        alert(`The diagram could not be exported as a Site: ${err.message}`);
    }
}

// The Site's relay settings onto the drawn breakers (a switch named by its breaker's id): their Protection tab as the
// Site sets it, for the protection coordination run here. One undoable edit.
function applyProtectionFields(graph, switches, fields) {
    const model = graph.getModel();
    const done = [];
    model.beginUpdate();
    try {
        for (const cell of Object.values(model.cells)) {
            if (!cell.vertex || !cell.value || !cell.value.getAttribute || !/Switch/.test(cell.getStyle() || '')) continue;
            const id = cell.value.getAttribute('name');
            const set = id && switches[id];
            if (!set) continue;
            const value = cell.value.cloneNode(true);
            for (const f of fields) {
                if (set[f] != null) value.setAttribute(f, String(set[f]));
                else value.removeAttribute(f);
            }
            model.setValue(cell, value);
            done.push(id);
        }
    } finally {
        model.endUpdate();
    }
    return done;
}

/** A breaker's fields from a relay with no setting: no protection and nothing else. */
function notSet(fields) {
    return fields.protection_type === 'none' && Object.entries(fields).every(([k, v]) => k === 'protection_type' || v == null || v === '');
}

function siteProtectionDialog(ui) {
    const site = current.site;
    if (!site || !Array.isArray(site.relays) || !site.relays.length) {
        alert('Load a Site with its relays first (Operating State... > Load Site...).');
        return;
    }
    const state = activeOperatingState();
    const island = state ? site.islands.find(i => i.id === state.stateId) : null;
    const groups = [...new Set((site.islands || []).map(i => i.settings_group || 'A'))].sort();
    modal('Apply Site protection', (box, close) => {
        const intro = document.createElement('p');
        intro.textContent = "The Site's relay settings onto the drawn breakers - their Protection tab, for a "
            + 'protection coordination here. 87L / 87T become the differential relay, 87B its bus-differential '
            + 'add-on, otherwise the overcurrent relay (inverse time on an IEC curve, else definite time) or the '
            + 'earth-fault relay: one relay per breaker. A relay with no setting yet leaves its breaker as drawn.';
        Object.assign(intro.style, { margin: '0 0 10px', color: '#555' });
        const g = document.createElement('select');
        for (const name of groups) {
            const o = document.createElement('option');
            o.value = o.textContent = name;
            g.appendChild(o);
        }
        g.value = (island && island.settings_group) || 'A';
        const gl = document.createElement('label');
        gl.append('Settings group ', g);
        gl.title = 'The group the operating state runs (black start: B in the C003 drafts)';
        const earth = document.createElement('input');
        earth.type = 'checkbox';
        const el = document.createElement('label');
        el.append(earth, ' earth elements (for single-phase studies): a relay with both carries its 67N / 51N');
        Object.assign(el.style, { display: 'block', margin: '8px 0' });
        const actions = document.createElement('div');
        Object.assign(actions.style, { marginTop: '12px', textAlign: 'right' });
        actions.append(button('Cancel', close), button('Apply', async () => {
            try {
                const response = await fetch(backendUrl('/mgtwin/protection'), {
                    method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ site, group: g.value, fault_type: earth.checked ? '1ph' : '3ph' })
                });
                const out = await response.json();
                if (!response.ok || out.error) throw new Error(out.message || response.status);
                // a relay the Site has not set yet leaves its breaker as drawn, rather than taking its protection off
                const unset = Object.keys(out.switches).filter(id => notSet(out.switches[id]));
                if (unset.length === Object.keys(out.switches).length) {
                    alert(`None of the relays in ${site.id || current.fileName} has a setting yet, so no breaker was changed.`);
                    return;
                }
                const toSet = Object.fromEntries(Object.entries(out.switches).filter(([id]) => !unset.includes(id)));
                const done = applyProtectionFields(ui.editor.graph, toSet, out.fields);
                const missing = Object.keys(toSet).filter(id => !done.includes(id));
                close();
                modal('Site protection applied', (b2, close2) => {
                    const t = document.createElement('div');
                    t.textContent = `Settings group ${out.group}: ${done.length} breaker(s) set from ${site.id || current.fileName}.`
                        + (unset.length ? ` Left as drawn, their relay not set yet: ${unset.join(', ')}.` : '')
                        + (missing.length ? ` Not in the drawing: ${missing.join(', ')}.` : '')
                        + ' Edit > Undo takes it back.';
                    b2.appendChild(t);
                    if ((out.notes || []).length) {
                        const det = document.createElement('details');
                        const sum = document.createElement('summary');
                        sum.textContent = `Notes (${out.notes.length})`;
                        det.appendChild(sum);
                        for (const n of out.notes) {
                            const d = document.createElement('div');
                            d.textContent = n;
                            Object.assign(d.style, { fontSize: '12px', padding: '2px 0 2px 12px', color: '#555' });
                            det.appendChild(d);
                        }
                        b2.appendChild(det);
                    }
                    const a2 = document.createElement('div');
                    Object.assign(a2.style, { marginTop: '12px', textAlign: 'right' });
                    a2.append(button('Close', close2, true));
                    b2.appendChild(a2);
                });
            } catch (err) {
                alert(`The Site's protection could not be applied: ${err.message}`);
            }
        }, true));
        box.append(intro, gl, el, actions);
    });
}

function install(ui) {
    if (!ui || ui._elOperatingState || !ui.actions || !ui.menus) return;
    ui._elOperatingState = true;
    if (typeof mxResources !== 'undefined') {
        mxResources.parse('operatingState=Operating State...\ncheckDesign=Check Design...\n'
            + 'exportMgtwinSite=Export as mgtwin Site...\napplySiteProtection=Apply Site Protection...');
    }
    openDialog = () => stateDialog(ui);
    ui.actions.addAction('operatingState', () => stateDialog(ui));
    ui.actions.addAction('exportMgtwinSite', () => exportSite(ui));
    ui.actions.addAction('checkDesign', () => checkDesign(ui));
    ui.actions.addAction('applySiteProtection', () => siteProtectionDialog(ui));
    // The studies' menu (the toolbar's Insert button lists Load Flow, Short Circuit, ...): the state first, as
    // every study below it runs in it.
    // With studyMenu.js loaded these four sit in the toolbar's Site menu instead: they are not studies.
    const menu = typeof window.electrisimBuildSiteMenu === 'function' ? null : ui.menus.get('insert');
    if (menu && typeof menu.funct === 'function') {
        const funct = menu.funct;
        menu.funct = function (m, parent) {
            ui.menus.addMenuItems(m, ['operatingState', 'applySiteProtection', 'checkDesign', 'exportMgtwinSite'], parent);
            m.addSeparator(parent);
            funct.apply(this, arguments);
        };
    }
    renderBanner();
}

installFetchHook();
restore();

(function watchEditor() {
    if (typeof window === 'undefined') return;
    const app = window.App;
    const ui = app && (app._editorUi || app._instance);
    if (ui && ui.editor && ui.editor.graph && typeof mxEvent !== 'undefined') install(ui);
    else setTimeout(watchEditor, 1000);
}());
