/**
 * Map Editor initializer - adds Map Editor to the View menu
 */

import { MapEditorDialog } from '../dialogs/MapEditorDialog.js';

// Define early so it's always available (e.g. from console)
window.showMapEditorDialog = function (retryCount) {
    retryCount = retryCount || 0;
    let editorUi = null;
    if (window.App) {
        editorUi = window.App._editorUi ||
            window.App._instance ||
            (window.App._instance && window.App._instance.editor && window.App._instance.editor.editorUi) ||
            (window.App.main && typeof window.App.main === 'object' && window.App.main.editor && (window.App.main.editor.editorUi || window.App.main)) ||
            (window.App.main && window.App.main.editor && window.App.main.editor.editorUi);
    }
    if (!editorUi && window.EditorUi) {
        const el = document.querySelector('.geEditor, [class*="geEditor"]');
        if (el && el._editorUi) editorUi = el._editorUi;
    }
    if (!editorUi) {
        if (retryCount < 3) {
            setTimeout(() => window.showMapEditorDialog(retryCount + 1), 500);
            return;
        }
        console.warn('Map Editor: App not ready. Try: 1) Wait for diagram to fully load 2) Click on the canvas first 3) Refresh the page');
        alert('Map Editor: Application not ready yet.\n\nPlease:\n1. Wait for the diagram to fully load\n2. Click once on the drawing canvas\n3. Try again, or refresh the page');
        return;
    }
    // Load Leaflet on demand (deferred for faster initial page load)
    const loadLeaflet = window.loadLeafletForMapEditor || (() => Promise.resolve());
    loadLeaflet().then(() => {
        const dialog = new MapEditorDialog(editorUi);
        dialog.show();
    }).catch((e) => {
        console.error('Map Editor load error:', e);
        alert('Map Editor failed to load. Check the browser console for details.');
    });
};

function waitForApp(callback) {
    const ready = typeof EditorUi !== 'undefined' && (
        (window.App && window.App._editorUi) ||
        (window.App && window.App._instance && window.App._instance.editor) ||
        (window.App && window.App.main && window.App.main.editor)
    );
    if (!ready) {
        setTimeout(() => waitForApp(callback), 100);
        return;
    }
    setTimeout(callback, 200);
}

function initializeMapEditor() {
    try {
        const editorUi = window.App._editorUi ||
            (window.App._instance && window.App._instance.editor && window.App._instance.editor.editorUi) ||
            (window.App.main && window.App.main.editor && window.App.main.editor.editorUi);
        if (!editorUi) {
            return;
        }

        // View > Map Editor..., in place of a floating button over the palette
        if (editorUi.actions.get('mapEditor')) return;
        const act = editorUi.actions.addAction('mapEditor', () => window.showMapEditorDialog());
        act.label = 'Map Editor (geographic layout)...';
        const view = editorUi.menus.get('view');
        if (view) {
            const base = view.funct;
            view.funct = function (menu, parent) {
                base.apply(this, arguments);
                menu.addSeparator(parent);
                const item = editorUi.menus.addMenuItem(menu, 'mapEditor', parent);
                if (item) item.setAttribute('title', 'Place nodes and draw cables on a real map; generates the electrical model with geographic cable lengths');
            };
        }
        console.log('Map Editor initialized');
    } catch (err) {
        console.error('Map Editor init error:', err);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => waitForApp(initializeMapEditor));
} else {
    waitForApp(initializeMapEditor);
}

window.addEventListener('load', () => {
    setTimeout(() => {
        if (!document.getElementById('electrisim-map-editor-btn')) {
            waitForApp(initializeMapEditor);
        }
    }, 1500);
});

export { initializeMapEditor };
