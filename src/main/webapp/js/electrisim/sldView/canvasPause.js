/**
 * Pause the old canvas while the new editor fills the window (SLD plan phase 5; user's choice 21 Dec 2026:
 * "Pause it, keep the way back").
 *
 * The old canvas sits under the new editor and is not seen, but mxGraph still redrew it on every change,
 * which was most of an edit's time (Kerber, 100 elements moved: 44 ms drawn, 7 ms paused). Paused, its view
 * keeps every cell's position and size (cell states), so code that reads positions still works; only the
 * drawn shapes are gone. Code that draws on those shapes (flow animation, highlights, transformer terminal
 * labels) already skips a cell without one, and draws again when the canvas comes back.
 *
 * Side by side, or going back to the old canvas, draws it again (graph.refresh). draw.io's export (File >
 * Export As, Copy as Image) draws from the shapes, so it gets the canvas drawn for the length of the call.
 */

export function isCanvasPaused(graph) {
    return !!(graph && graph._sldvPaused);
}

export function pauseCanvas(graph) {
    if (!graph || graph._sldvPaused) return;
    wrapExport(graph);
    graph._sldvPaused = true;
    const view = graph.view;
    view.setRendering(false);
    view.clear(graph.getModel().getRoot(), true);   // drop the drawn shapes ...
    view.validate();                                 // ... and keep the positions
}

export function resumeCanvas(graph) {
    if (!graph || !graph._sldvPaused) return;
    graph._sldvPaused = false;
    graph.view.setRendering(true);
    graph.refresh();
}

/** Run fn with the canvas drawn, pausing it again afterwards if it was paused. */
export function withCanvasDrawn(graph, fn) {
    if (!isCanvasPaused(graph)) return fn();
    resumeCanvas(graph);
    try {
        return fn();
    } finally {
        pauseCanvas(graph);
    }
}

function wrapExport(graph) {
    if (graph._sldvExportWrapped || typeof graph.getSvg !== 'function') return;
    graph._sldvExportWrapped = true;
    const getSvg = graph.getSvg;
    graph.getSvg = function () {
        const args = arguments;
        return withCanvasDrawn(graph, () => getSvg.apply(graph, args));
    };
}
