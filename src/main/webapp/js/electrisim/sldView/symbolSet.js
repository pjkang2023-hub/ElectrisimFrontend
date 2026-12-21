/**
 * IEC or ANSI symbols in the new SLD view (SLD plan §7, phase 4; user's choice 21 Dec 2026: "ANSI symbol set").
 *
 * Drawing only: the set is kept on the diagram's root cell (as the title block is), so it is saved with the
 * .drawio file and a change is one undo step; cells keep their IEC image styles and the studies never see it.
 * The ANSI files (images/electrical/ansi/) keep each IEC file's frame and terminal points, so wires, ports
 * and sizes are the same in both sets. Symbols the two standards draw alike keep the IEC file.
 */

export const SETS = [['iec', 'IEC 60617'], ['ansi', 'ANSI / IEEE 315']];
const KEY = 'sldSymbols';

/** IEC file names that have an ANSI drawing. */
const ANSI = new Set(['transformer', 'transformer-v', '3w-transformer', '3w-transformer-v', 'impedance', 'shunt',
    'capacitor', 'grounding-transformer']);

/** The diagram's symbol set: 'iec' (default) or 'ansi'. */
export function readSymbolSet(model) {
    const root = model && model.getRoot();
    const v = root && root.value;
    const got = v && typeof v === 'object' && v.getAttribute ? v.getAttribute(KEY) : null;
    return got === 'ansi' ? 'ansi' : 'iec';
}

/** Save the set on the root cell, as one undo step; false when unchanged. */
export function writeSymbolSet(model, set) {
    const root = model.getRoot();
    if (!root || readSymbolSet(model) === set) return false;
    const v = root.value;
    let obj;
    if (v && typeof v === 'object' && v.cloneNode) obj = v.cloneNode(true);
    else {
        obj = mxUtils.createXmlDocument().createElement('object');
        if (v != null && v !== '') obj.setAttribute('label', String(v));
    }
    if (set === 'ansi') obj.setAttribute(KEY, 'ansi');
    else obj.removeAttribute(KEY);
    model.setValue(root, obj);
    return true;
}

/**
 * The file to draw for an IEC symbol href in the given set. A switch whose pandapower type is CB is a
 * circuit breaker: ANSI draws it as a box (filled when closed); other switches keep the blade.
 */
export function symbolFile(href, set, item) {
    if (set !== 'ansi' || !href) return href;
    if (item && item.type === 'Switch') {
        const t = item.cell && item.cell.value && item.cell.value.getAttribute ? item.cell.value.getAttribute('type') : null;
        if (/^\s*CB\s*$/i.test(t || '')) return `images/electrical/ansi/sym-breaker${/-closed\.svg$/.test(href) ? '-closed' : ''}.svg`;
        return href;
    }
    const m = /^(.*images\/electrical\/)sym-([\w-]+)\.svg$/.exec(href);
    return m && ANSI.has(m[2]) ? `${m[1]}ansi/sym-${m[2]}.svg` : href;
}
