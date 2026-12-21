// Electrisim: one visual size for every symbol in the palette.
// draw.io fits each palette thumbnail to the symbol's frame, but the IEC drawings use their frames
// differently (a capacitor is a thin sliver, a transformer carries HV/LV text and margins), so some
// symbols showed large and some small. Here each thumbnail's SVG is cropped to the part that is drawn
// (text left out of the measure) and fitted into the same box the round source symbols use.
// Only the palette picture changes; the symbol dropped on the diagram is untouched.
(function () {
    const BOX = { cx: 15.68, cy: 14.7, size: 27.44 };   // the square symbols' box in a 34x32 thumbnail
    const CAPTIONED_H = 17;                              // symbol height when a caption sits below
    const PAD = 1.2;                                     // room for the stroke at the crop edge
    const SYM = /images\/electrical\/sym-|^data:image\/svg/;
    const cache = new Map();                             // href -> Promise<{url, w, h}>

    function hrefOf(img) {
        return img.getAttribute('xlink:href') || img.getAttribute('href') || '';
    }

    async function svgText(href) {
        if (href.startsWith('data:image/svg+xml')) {
            const body = href.slice(href.indexOf(',') + 1);
            return /;base64,/.test(href.slice(0, href.indexOf(',') + 1)) ? atob(body) : decodeURIComponent(body);
        }
        const r = await fetch(href);
        return r.ok ? r.text() : null;
    }

    /** The drawn part of an SVG, text left out, as a cropped data URL with its aspect. */
    function crop(href) {
        if (!cache.has(href)) cache.set(href, (async () => {
            const text = await svgText(href);
            if (!text) return null;
            const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
            const root = doc.documentElement;
            if (!root || root.nodeName.toLowerCase() !== 'svg') return null;
            // measure in a hidden live copy
            const host = document.createElement('div');
            host.style.cssText = 'position:absolute;left:-9999px;top:-9999px;visibility:hidden';
            const live = document.importNode(root, true);
            host.appendChild(live);
            document.body.appendChild(host);
            let box = null;
            try {
                live.querySelectorAll('text').forEach((t) => { t.setAttribute('data-skip', '1'); });
                // a clipped group counts as its clip shape (the grid's hatching is long lines cut to a square)
                const clipShape = (el) => {
                    const g = el.closest('[clip-path]');
                    const m = g && /url\(#([^)]+)\)/.exec(g.getAttribute('clip-path'));
                    const clip = m && live.querySelector('clipPath#' + CSS.escape(m[1]));
                    return clip ? clip.querySelector('path,rect,circle,ellipse,polygon') : null;
                };
                const seen = new Set();
                const shapes = [...live.querySelectorAll('path,line,rect,circle,ellipse,polyline,polygon,use')]
                    .filter((el) => !el.closest('defs,mask,[data-skip]'))
                    .map((el) => (el.closest('clipPath') ? null : (clipShape(el) || el)))
                    .filter((el) => el && !seen.has(el) && seen.add(el));
                for (const el of shapes) {
                    let b;
                    try { b = el.getBBox(); } catch (e) { continue; }
                    if (!b || (b.width === 0 && b.height === 0)) continue;
                    const m = el.getCTM && el.getCTM(), rm = live.getCTM && live.getCTM();
                    // corners into the svg's user space
                    const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) => {
                        if (!m || !rm) return [x, y];
                        const p = live.createSVGPoint(); p.x = x; p.y = y;
                        const q = p.matrixTransform(rm.inverse().multiply(m));
                        return [q.x, q.y];
                    });
                    for (const [x, y] of pts) {
                        box = box ? { x0: Math.min(box.x0, x), y0: Math.min(box.y0, y), x1: Math.max(box.x1, x), y1: Math.max(box.y1, y) } : { x0: x, y0: y, x1: x, y1: y };
                    }
                }
            } finally {
                host.remove();
            }
            if (!box) return null;
            const w = box.x1 - box.x0 + 2 * PAD, h = box.y1 - box.y0 + 2 * PAD;
            root.setAttribute('viewBox', `${box.x0 - PAD} ${box.y0 - PAD} ${w} ${h}`);
            root.setAttribute('width', w);
            root.setAttribute('height', h);
            root.setAttribute('preserveAspectRatio', 'xMidYMid meet');
            const url = 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(root));
            return { url, w, h };
        })().catch(() => null));
        return cache.get(href);
    }

    async function fit(img) {
        if (img.dataset.elFit) return;
        img.dataset.elFit = '1';
        const href = hrefOf(img);
        if (!SYM.test(href)) return;
        const c = await crop(href);
        if (!c) return;
        // a symbol with a caption under it (A.Load, Imped., Ward) keeps to the top of its tile
        const item = img.closest('a.geItem');
        const captioned = item && (item.innerText || '').trim().length > 0;
        const maxH = captioned ? CAPTIONED_H : BOX.size;
        const k = Math.min(BOX.size / c.w, maxH / c.h);
        const w = c.w * k, h = c.h * k;
        img.setAttribute('x', (BOX.cx - w / 2).toFixed(2));
        img.setAttribute('y', (captioned ? 1 + (maxH - h) / 2 : BOX.cy - h / 2).toFixed(2));
        img.setAttribute('width', w.toFixed(2));
        img.setAttribute('height', h.toFixed(2));
        img.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        img.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', c.url);
        img.setAttribute('href', c.url);
    }

    function sweep(root) {
        root.querySelectorAll('.geSidebar a.geItem svg image').forEach(fit);
    }

    (function install() {
        const ui = window.App && App._editorUi;
        const box = ui && ui.sidebarContainer;
        if (!box || !box.querySelector('.geSidebar')) { setTimeout(install, 500); return; }
        sweep(box);
        // palettes drawn later (a section expanded, a search) get the same treatment
        new MutationObserver(() => sweep(box)).observe(box, { childList: true, subtree: true });
    }());
}());
