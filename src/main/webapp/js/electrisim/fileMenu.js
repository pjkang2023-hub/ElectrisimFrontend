/**
 * File menu for Electrisim. Diagrams live on this computer, so the menu keeps to what that needs:
 *
 *   New...                      template picker
 *   Open...           Ctrl+O    the system Open window
 *   Open Recent  >              the last ten diagrams opened or saved here (a real list, kept in IndexedDB)
 *   Save              Ctrl+S
 *   Save As...        Ctrl+Shift+S
 *   Import Network...           a pandapower (.py) or OpenDSS (.dss) network, or another diagram
 *   Export As    >              PNG, JPEG, SVG, PDF
 *   Page Setup...
 *   Print...          Ctrl+P
 *
 * Gone: cloud storage, Share, Rename and Make a Copy (Save As does both), Embed, Publish, shape libraries,
 * Properties and Close. The title above the menus still renames the diagram.
 */

const DB = 'electrisim-recent', STORE = 'files', MAX = 10;
let recent = [];            // [{ name, time, handle }], newest first

function db() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}
async function loadRecent() {
    try {
        const d = await db();
        recent = await new Promise((resolve, reject) => {
            const r = d.transaction(STORE).objectStore(STORE).getAll();
            r.onsuccess = () => resolve(r.result.sort((a, b) => b.time - a.time).slice(0, MAX));
            r.onerror = () => reject(r.error);
        });
    } catch (e) { console.warn('Recent diagrams not read', e); recent = []; }
}
async function writeRecent(list) {
    const d = await db();
    await new Promise((resolve, reject) => {
        const tx = d.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE);
        st.clear();
        list.forEach((e) => st.put({ name: e.name, time: e.time, handle: e.handle }));
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    await loadRecent();
}
async function remember(file) {
    const handle = file && file.fileHandle;
    if (!handle || typeof handle.isSameEntry !== 'function') return;
    try {
        const rest = [];
        for (const e of recent) { if (!(await handle.isSameEntry(e.handle).catch(() => false))) rest.push(e); }
        await writeRecent([{ name: file.getTitle ? file.getTitle() : handle.name, time: Date.now(), handle }, ...rest].slice(0, MAX));
    } catch (e) { console.warn('Recent diagram not stored', e); }
}
async function forget(entry) {
    await writeRecent(recent.filter((e) => e !== entry));
}

async function openRecent(ui, entry) {
    try {
        const h = entry.handle;
        let perm = h.queryPermission ? await h.queryPermission({ mode: 'readwrite' }) : 'granted';
        if (perm !== 'granted' && h.requestPermission) perm = await h.requestPermission({ mode: 'readwrite' });
        if (perm !== 'granted') return;
        await h.getFile();                                   // still there?
        if (ui.spinner.spin(document.body, mxResources.get('loading'))) ui.loadFileSystemEntry(h);
    } catch (e) {
        await forget(entry);
        ui.alert(`${entry.name} could not be opened (moved, renamed or deleted), so it is off the list.`);
    }
}

/** Drop draw.io's file-name row: hide it, lift the menus into its place and shrink the header to one row. */
function hideTitleRow(ui) {
    if (!document.getElementById('electrisim-no-title')) {
        const css = document.createElement('style');
        css.id = 'electrisim-no-title';
        css.textContent = '.elFileTitle { display: none !important; }';
        document.head.appendChild(css);
    }
    const apply = () => {
        if (ui.fnameWrapper) ui.fnameWrapper.classList.add('elFileTitle');
        if (ui.menubar && ui.menubar.container && ui.menubar.container.style.top !== '4px') {
            ui.menubar.container.style.top = '4px';
            ui.menubarHeight = 34;
            ui.refresh();
        }
    };
    apply();
    setTimeout(apply, 1500);   // after draw.io's own startup toggle of the header
}

function install(ui) {
    // No file name row above the menus: the name is in the browser tab, and Save As renames.
    hideTitleRow(ui);
    if (!ui || ui._elFileMenu || !ui.menus || !ui.actions) return;
    const fileMenu = ui.menus.get('file');
    if (!fileMenu) return;
    ui._elFileMenu = true;
    loadRecent();

    // remember a diagram when it is opened, and when it is first saved to a file
    ui.editor.addListener('fileLoaded', () => remember(ui.getCurrentFile()));
    if (window.LocalFile && !LocalFile.prototype._elRecent) {
        const saveFile = LocalFile.prototype.saveFile;
        LocalFile.prototype.saveFile = function (title, revision, success, error, unloading) {
            const file = this;
            return saveFile.call(this, title, revision, function () {
                remember(file);
                if (success) success.apply(this, arguments);
            }, error, unloading);
        };
        LocalFile.prototype._elRecent = true;
    }

    if (typeof mxResources !== 'undefined') mxResources.parse('importNetwork=Import Network (.py, .dss)');
    ui.actions.addAction('importNetwork...', () => ui.importLocalFile(true));
    ui.menus.put('electrisimRecent', new Menu((menu, parent) => {
        if (!recent.length) {
            menu.addItem('No recent diagrams yet', null, () => {}, parent, null, false);
            return;
        }
        recent.forEach((e) => {
            const when = new Date(e.time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
            const item = menu.addItem(e.name, null, () => openRecent(ui, e), parent);
            if (item) item.setAttribute('title', `Last opened or saved ${when}`);
        });
        menu.addSeparator(parent);
        menu.addItem('Clear List', null, () => writeRecent([]), parent);
    }));
    // Export As: the picture and document formats only
    ui.menus.put('electrisimExportAs', new Menu((menu, parent) => {
        ui.menus.addMenuItems(menu, ['exportPng', 'exportJpg', 'exportSvg', '-', 'exportPdf'].filter((n) => n === '-' || ui.actions.get(n)), parent);
    }));

    fileMenu.funct = function (menu, parent) {
        const m = ui.menus;
        m.addMenuItems(menu, ['new', 'open'], parent);
        m.addSubmenu('electrisimRecent', menu, parent, 'Open Recent');
        m.addMenuItems(menu, ['-', 'save', 'saveAs', '-', 'importNetwork'], parent);
        m.addSubmenu('electrisimExportAs', menu, parent, mxResources.get('exportAs'));
        m.addMenuItems(menu, ['-', 'pageSetup', 'print'], parent);
    };
}

(function watchEditor() {
    if (typeof window === 'undefined') return;
    const app = window.App;
    const ui = app && (app._editorUi || app._instance);
    if (ui && ui.editor && ui.editor.graph && ui.menus && ui.menus.get('file')) install(ui);
    else setTimeout(watchEditor, 500);
}());

export { remember, loadRecent };
