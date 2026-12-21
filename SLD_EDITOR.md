# Electrisim SLD editor

Electrisim draws and edits single-line diagrams in its own SVG editor, `src/main/webapp/js/electrisim/sldView/`.
It replaced draw.io's canvas as the default in December 2026 (pull requests up to #26).

## How it fits together

- **One model.** The editor draws from the same `mxGraphModel` that draw.io used. That model is what the files
  store (`.drawio`), what the component data windows edit and what the studies read. So files, data windows and
  study payloads are unchanged. Every change goes through `model.beginUpdate()`/`endUpdate()`, and each
  `beginUpdate`/`endUpdate` block is one undo step.
- **Diagram sources** (`diagramSource.js`, `subDiagrams.js`) turn the model into items (elements, wires, result
  tags) for the view (`sldView.js`) to draw. Diagram 1 is the network as drawn.
- **Sub-diagrams** are hidden layers (`sldDiagram=<name>`) of graphics-only cells, which the studies never see:
  - references (`sldRef=<network cell id>`), each with its own place, rotation and flips;
  - kept wire routes (`sldWire=<network edge id>`).

  Data, wires and deletions always act on the one network. Wires that leave a sub-diagram are drawn as off-page
  connectors; double-click one to open the diagram that shows the far end.
- **Authoring** (`authoring.js`, `ports.js`, `router.js`, `editTools.js`) creates elements with the same
  `configure…Attributes` functions the old sidebar used. It connects them through named ports with
  connection rules, and routes wires square.
- **Professional features:**
  - layers (`layers.js`);
  - ANSI/IEC symbol sets (`symbolSet.js`);
  - topology colouring (`topology.js`);
  - live connectivity checks (`checks.js`);
  - bay templates (`bays.js`);
  - macros (`macros.js`);
  - flow arrows and result tags (`flowResults.js`, `wireDecor.js`);
  - the Edit, View and Arrange menus (`editorMenus.js`).
- **MCP:** `diagramOps.js` serves the backend's `read_diagram` and `edit_diagram` tools, including
  `diagram="<sub-diagram name>"` and the ops `show`, `hide` and `new_diagram`.

## The old canvas: kept as a paused fallback

draw.io's canvas still exists behind the full-window editor. It is paused (`canvasPause.js`): its cell states,
the positions, stay current, but nothing is painted. View › Old Canvas brings it back.

It stays because these still read its cell states:
- the component data windows (`ComponentsDataDialog`), which are not to change;
- result colouring, flow animation, result boxes, the health dashboard and scenario compare;
- the arrange and auto layouts (`sldArrange.js`, `sldAutoLayout.js`);
- a few helpers.

The new palette also reads its entries from the old sidebar's own definition
(`Sidebar.prototype.addElectricalPalette`). Retiring the old canvas means porting those first; it is not
a cleanup.

## app.min.js

The draw.io bundle went from 8.1 MB to 3.9 MB (PRs #22, #23, #26). The parts Electrisim never uses are
replaced by empty functions or constructors, each marked `ELXXX`:
- 381 shape-library builders;
- rough.js (sketch style);
- the cloud storage clients (Google Drive, Dropbox, OneDrive, GitHub, GitLab, Trello);
- real-time file sync.

`index.html` loads it as `app.min.js?v=<tag>`: change the tag whenever the file changes.

## Checking a change

- **Golden payloads:** `js/electrisim/dev/goldenPayloads.js` opens each reference diagram and captures the
  JSON every study would send. With `tools/golden/golden_receiver.py 5599` running, run
  `captureGolden({set: '<name>'})` in the page, then `python tools/golden/compare_golden.py baseline <name>`.
  All 75 payloads must be identical for any change that is not meant to alter a study.
- **Syntax:** `node --check` on any changed module (copy it to a `.mjs` file first).
