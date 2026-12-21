/**
 * Layers panel for the new SLD view (SLD plan §4 "Layers"; user's choice 21 Dec 2026: "Layers").
 *
 * The layers are the model's own (draw.io layers: children of the root), so .drawio files keep them and
 * the old canvas's Layers dialog shows the same. Per layer: show or hide, lock (draw.io's locked=1
 * style: drawn, but not selected or moved), make it the active layer (where new elements go),
 * rename (double-click), move the selection to it, delete it when empty. Every change is one undo step.
 * Extra diagrams (sldDiagram= layers) are not layers of this drawing and are left out.
 */

const LOCK_RE = /(?:^|;)\s*locked=1(?:;|$)/;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

const ICONS = {
    eye: '<svg viewBox="0 0 16 16"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>',
    eyeOff: '<svg viewBox="0 0 16 16"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" opacity=".35"/><path d="M2.5 13.5l11-11"/></svg>',
    lock: '<svg viewBox="0 0 16 16"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2"/></svg>',
    unlock: '<svg viewBox="0 0 16 16" opacity=".45"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 014.8-1"/></svg>',
    moveHere: '<svg viewBox="0 0 16 16"><path d="M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13.5h10"/></svg>',
    del: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
};

export const LAYERS_CSS = `
.sldv-layers{position:absolute;top:6px;right:6px;width:min(300px,calc(100% - 12px));max-height:60%;overflow:auto;z-index:16;background:#fff;border:1px solid #d0d7de;border-radius:6px;box-shadow:0 6px 18px rgba(31,35,40,.15);font-size:12px;display:none}
.sldv-layers.show{display:block}
.sldv-layers header{position:sticky;top:0;background:#f6f8fa;border-bottom:1px solid #d0d7de;padding:5px 8px;font-weight:600;display:flex;align-items:center;gap:6px}
.sldv-layers header span{font-weight:400;color:#57606a;margin-right:auto}
.sldv-layers header button{border:0;background:none;cursor:pointer;font-size:14px;color:#57606a;padding:0 2px}
.sldv-layers .row{display:flex;align-items:center;gap:2px;padding:3px 6px;border-bottom:1px solid #eaeef2}
.sldv-layers .row.active{background:#ddf4ff}
.sldv-layers .row.hidden .nm{color:#8c959f}
.sldv-layers .row button{border:0;background:none;cursor:pointer;padding:2px;border-radius:4px;color:#424a53;display:flex}
.sldv-layers .row button:hover{background:#eaeef2}
.sldv-layers .row button:disabled{opacity:.3;cursor:default;background:none}
.sldv-layers svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.sldv-layers .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;padding:2px 4px}
.sldv-layers .nm input{width:100%;font:inherit;border:1px solid #0969da;border-radius:3px;padding:0 3px}
.sldv-layers .n{color:#57606a;font-size:11px;min-width:20px;text-align:right;margin-right:2px}
.sldv-layers footer{display:flex;gap:6px;padding:6px 8px;align-items:center}
.sldv-layers footer button{border:1px solid #d0d7de;background:#f6f8fa;border-radius:5px;padding:2px 9px;cursor:pointer;font:inherit}
.sldv-layers footer .hint{color:#57606a;font-size:11px;margin-left:auto}
`;

export function setupLayers(pane, view, ui) {
    const graph = view.graph, model = view.model;
    const box = document.createElement('div');
    box.className = 'sldv-layers';
    pane.host.appendChild(box);
    let open = false;

    const layers = () => (model.getChildren(model.getRoot()) || []).filter((l) => !/(?:^|;)\s*sldDiagram=/.test(String(l.style || '')));
    const nameOf = (l, i) => String(l.value || '').trim() || (i === 0 ? 'Background' : `Layer ${i}`);
    const locked = (l) => LOCK_RE.test(String(l.style || ''));
    const count = (l) => (model.getChildren(l) || []).filter((c) => !/shapeELXXX=Result/.test(String(c.style || ''))).length;
    const say = (t) => { if (pane.status) pane.status.textContent = t; };

    function render() {
        if (!open) return;
        const list = layers();
        const active = graph.getDefaultParent();
        const sel = graph.getSelectionCount();
        // top of the list = drawn on top = last child
        const rows = list.map((l, i) => ({ l, i })).reverse().map(({ l, i }) => {
            const vis = model.isVisible(l), lk = locked(l), n = count(l);
            return `<div class="row${l === active ? ' active' : ''}${vis ? '' : ' hidden'}" data-id="${esc(l.id)}">`
                + `<button data-act="vis" title="${vis ? 'Hide' : 'Show'} this layer">${vis ? ICONS.eye : ICONS.eyeOff}</button>`
                + `<button data-act="lock" title="${lk ? 'Unlock: its elements can be selected and moved again' : 'Lock: drawn, but its elements cannot be selected or moved'}">${lk ? ICONS.lock : ICONS.unlock}</button>`
                + `<span class="nm" title="${l === active ? 'The active layer: new elements go here. ' : 'Click to make it the active layer (new elements go there). '}Double-click to rename.">${esc(nameOf(l, i))}</span>`
                + `<span class="n" title="${n} element${n === 1 ? '' : 's'} and wires">${n}</span>`
                + `<button data-act="move" title="Move the selection to this layer" ${sel ? '' : 'disabled'}>${ICONS.moveHere}</button>`
                + `<button data-act="del" title="${n ? 'Only an empty layer can be deleted: move its elements first' : list.length < 2 ? 'The last layer stays' : 'Delete this empty layer'}" ${!n && list.length > 1 ? '' : 'disabled'}>${ICONS.del}</button>`
                + '</div>';
        }).join('');
        box.innerHTML = `<header>Layers <span>${list.length} layer${list.length === 1 ? '' : 's'}</span><button class="close" title="Close">×</button></header>`
            + rows
            + '<footer><button data-act="add" title="Add a layer above the others and make it active">Add layer</button>'
            + '<span class="hint">Saved with the drawing</span></footer>';
    }

    const one = (fn) => { model.beginUpdate(); try { fn(); } finally { model.endUpdate(); } };

    box.addEventListener('click', (ev) => {
        if (ev.target.closest('.close')) { toggle(false); return; }
        const b = ev.target.closest('button[data-act]');
        const row = ev.target.closest('.row');
        const l = row && model.getCell(row.getAttribute('data-id'));
        const act = b ? b.getAttribute('data-act') : ev.target.closest('.nm') ? 'activate' : null;
        if (!act) return;
        if (act === 'add') {
            const n = layers().length;
            const cell = new mxCell(`Layer ${n}`);
            one(() => model.add(model.getRoot(), cell));
            graph.setDefaultParent(cell);
            say(`Added "Layer ${n}": it is the active layer, new elements go there`);
        } else if (!l) {
            return;
        } else if (act === 'vis') {
            one(() => model.setVisible(l, !model.isVisible(l)));
            if (!model.isVisible(l)) graph.removeSelectionCells(graph.getSelectionCells().filter((c) => view.topLevel(c) && view.topLevel(c).parent === l));
        } else if (act === 'lock') {
            const lk = locked(l);
            graph.setCellStyles('locked', lk ? null : '1', [l]);
            if (!lk) graph.removeSelectionCells(graph.getSelectionCells().filter((c) => view.isLocked(c)));
            say(`${lk ? 'Unlocked' : 'Locked'} "${nameOf(l, layers().indexOf(l))}"`);
        } else if (act === 'activate') {
            if (l === graph.getDefaultParent()) return;
            if (locked(l)) { say('That layer is locked: unlock it first to put new elements on it'); return; }
            graph.setDefaultParent(l);
            say(`"${nameOf(l, layers().indexOf(l))}" is the active layer: new elements go there`);
        } else if (act === 'move') {
            const n = moveSelection(l);
            say(n ? `Moved ${n} element${n === 1 ? '' : 's'} to "${nameOf(l, layers().indexOf(l))}" (Ctrl+Z undoes it)` : 'Nothing to move');
        } else if (act === 'del') {
            if (count(l) || layers().length < 2) return;
            const name = nameOf(l, layers().indexOf(l));
            if (graph.getDefaultParent() === l) graph.setDefaultParent(layers().find((x) => x !== l));
            one(() => model.remove(l));
            say(`Deleted the empty layer "${name}"`);
        }
        render();
    });

    box.addEventListener('dblclick', (ev) => {
        const hit = ev.target.closest('.nm');
        const id = hit && hit.closest('.row') && hit.closest('.row').getAttribute('data-id');
        const l = id && model.getCell(id);
        if (!l) return;
        // the double-click's first click re-rendered the list: edit the row that is on screen now
        const nm = [...box.querySelectorAll('.row')].find((r) => r.getAttribute('data-id') === id)?.querySelector('.nm');
        if (!nm) return;
        const old = nameOf(l, layers().indexOf(l));
        nm.innerHTML = `<input value="${esc(old)}">`;
        const inp = nm.querySelector('input');
        inp.focus(); inp.select();
        let done = false;
        const finish = (keep) => {
            if (done) return;
            done = true;
            const v = inp.value.trim();
            if (keep && v && v !== old) one(() => model.setValue(l, v));
            render();
        };
        inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
        inp.addEventListener('blur', () => finish(true));
    });

    /** The selection's elements, and wires whose two ends both go, to layer l: one undo step. */
    function moveSelection(l) {
        const tops = [...new Set(graph.getSelectionCells().map((c) => view.topLevel(c)).filter((c) => c && c.parent !== l))];
        const going = new Set(tops);
        for (const v of tops) {
            if (!model.isVertex(v)) continue;
            for (const e of model.getEdges(v) || []) {
                const s = model.getTerminal(e, true), t = model.getTerminal(e, false);
                if (going.has(view.topLevel(s)) && going.has(view.topLevel(t)) && e.parent !== l) going.add(e);
            }
        }
        if (!going.size) return 0;
        one(() => { for (const c of going) model.add(l, c); });
        return tops.filter((c) => model.isVertex(c)).length || going.size;
    }

    model.addListener(mxEvent.CHANGE, () => { if (open) requestAnimationFrame(render); });
    graph.getSelectionModel().addListener(mxEvent.CHANGE, () => { if (open) render(); });

    function toggle(show) {
        open = show === undefined ? !open : !!show;
        box.classList.toggle('show', open);
        const btn = pane.el.querySelector('[data-cmd="layers"]');
        if (btn) btn.classList.toggle('on', open);
        render();
    }
    return { toggle, render };
}
