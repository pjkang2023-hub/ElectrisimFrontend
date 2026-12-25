// resultWarnings.js - a study's warnings from the backend, shown beside the diagram.
//
// The backend says when it leaves an element out or corrects a value (a VSC with
// no DC bus, a DC network no converter connects); those notes only reached the
// server log. This shows them in a small panel the user can close.

const PANEL_CLASS = 'electrisim-result-warnings';

// The panels that open with the results. The notes sit in the space these leave: at a fixed corner
// the Network Health Dashboard opened over them and hid them.
const DASHBOARD_ID = 'electrisim-health-dashboard';
const LEGEND_IDS = ['electrisim-loadflow-animation-legend', 'electrisim-flow-convention-legend'];
const EDGE = 16;
const GAP = 12;
const MAX_WIDTH = 420;
const MIN_WIDTH = 260;
const MAX_HEIGHT = 0.4; // of the window

// Where a panel is laid out, leaving out its slide-in transform; null when it is closed, or clear of
// the bottom strip the notes use (a collapsed dashboard).
function obstacle(id) {
    const el = document.getElementById(id);
    if (!el || !el.offsetWidth) return null;
    const box = { left: el.offsetLeft, right: el.offsetLeft + el.offsetWidth, top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight };
    return box.bottom + GAP > window.innerHeight * (1 - MAX_HEIGHT) - EDGE ? box : null;
}

// The rightmost stretch of the window clear of the obstacles and wide enough for the notes.
function freeSpan(obstacles) {
    let right = window.innerWidth - EDGE;
    for (const o of [...obstacles].sort((a, b) => b.right - a.right)) {
        if (right - (o.right + GAP) >= MIN_WIDTH) return { left: o.right + GAP, right };
        right = Math.min(right, o.left - GAP);
    }
    return right - EDGE >= MIN_WIDTH ? { left: EDGE, right } : null;
}

function placePanel(panel) {
    const dashboard = [obstacle(DASHBOARD_ID)].filter(Boolean);
    const legends = LEGEND_IDS.map(obstacle).filter(Boolean);
    let bottom = EDGE;
    let span = freeSpan([...dashboard, ...legends]);
    if (!span) {
        // No room beside the legend: sit above it.
        span = freeSpan(dashboard);
        if (span && legends.length) bottom = window.innerHeight - Math.min(...legends.map(l => l.top)) + GAP;
    }
    // A window too narrow for both: the notes go on top, and can be closed.
    panel.style.zIndex = span ? '9000' : '10021';
    const { left, right } = span || { left: EDGE, right: window.innerWidth - EDGE };
    panel.style.right = `${window.innerWidth - right}px`;
    panel.style.bottom = `${bottom}px`;
    panel.style.maxWidth = `${Math.min(MAX_WIDTH, right - left)}px`;
    panel.style.maxHeight = `${Math.min(window.innerHeight * MAX_HEIGHT, window.innerHeight - bottom - EDGE)}px`;
}

// Keep the notes clear as those panels open, close, collapse or are dragged.
function keepClear(panel) {
    let queued = false;
    const update = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            if (!panel.isConnected) {
                observer.disconnect();
                window.removeEventListener('resize', update);
                return;
            }
            watch();
            placePanel(panel);
        });
    };
    const observer = new MutationObserver(update);
    const watch = () => {
        observer.observe(document.body, { childList: true });
        const dashboard = document.getElementById(DASHBOARD_ID);
        if (dashboard) observer.observe(dashboard, { attributes: true, attributeFilter: ['style', 'class'] });
    };
    window.addEventListener('resize', update);
    watch();
    placePanel(panel);
}

export function showResultWarnings(warnings, title = 'Load flow notes') {
    const list = (Array.isArray(warnings) ? warnings : []).filter(w => typeof w === 'string' && w.trim());
    document.querySelectorAll(`.${PANEL_CLASS}`).forEach(el => el.remove());
    if (!list.length) return null;
    const panel = document.createElement('div');
    panel.className = PANEL_CLASS;
    panel.setAttribute('role', 'status');
    panel.style.cssText = `
        position: fixed; box-sizing: border-box; overflow: auto;
        background: #fff8e1; color: #5d4300; border: 1px solid #f0c36d; border-radius: 8px;
        box-shadow: 0 4px 16px rgba(0,0,0,0.18); font: 13px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
        padding: 10px 12px;
    `;
    const head = document.createElement('div');
    head.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px; font-weight:600;';
    head.textContent = `${title} (${list.length})`;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.title = 'Close';
    close.setAttribute('aria-label', 'Close');
    close.style.cssText = 'border:none; background:transparent; font-size:18px; line-height:1; cursor:pointer; color:inherit;';
    close.onclick = () => panel.remove();
    head.appendChild(close);
    panel.appendChild(head);
    const ul = document.createElement('ul');
    ul.style.cssText = 'margin:0; padding-left:18px; display:flex; flex-direction:column; gap:4px;';
    list.forEach((w) => {
        const li = document.createElement('li');
        li.textContent = w;
        ul.appendChild(li);
    });
    panel.appendChild(ul);
    document.body.appendChild(panel);
    keepClear(panel);
    return panel;
}
