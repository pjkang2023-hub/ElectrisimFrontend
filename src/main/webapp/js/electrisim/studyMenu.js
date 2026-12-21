/**
 * The Simulate and Site menus of the toolbar.
 *
 * Simulate lists the studies only, in families, each with an icon and a line
 * on when to use it (also its tooltip). Site holds what works on an mgtwin
 * Site rather than running a study: the operating state, the Site's relay
 * settings, the design check and the export.
 *
 * The menu items run the existing actions (app.min.js and operatingState.js)
 * by name, so nothing a study does changes. An action not registered yet -
 * operatingState.js installs its own a moment after start-up - is left out.
 */

// 20 x 20 line icons. Each is drawn in its family's colour.
const GLYPHS = {
    // families
    steady: '<path d="M2 15h16"/><path d="M6 15V6l4 3 4-3v9"/>',
    fault: '<path d="M11 2 5 11h5l-1 7 6-9h-5z"/>',
    dynamic: '<path d="M2 10c2-6 4-6 6 0s4 6 6 0 3-4 4-2"/>',
    quality: '<path d="M2 10c1.5-4 3-4 4.5 0S9.5 14 11 10s3-4 4.5 0 2 2 2.5 1"/><path d="M2 17h16"/>',
    planning: '<rect x="3" y="4" width="14" height="13" rx="1"/><path d="M3 8h14M7 2v4M13 2v4"/>',
    bess: '<rect x="3" y="6" width="13" height="9" rx="1"/><path d="M16 9h2v3h-2M6 9v3M9 9v3M12 9v3"/>',
    // steady state
    loadFlow: '<path d="M2 5h16M2 15h16"/><path d="M10 6v8M7 11l3 3 3-3"/>',
    opf: '<path d="M3 4c2 10 4 12 7 12s5-2 7-12"/><circle cx="10" cy="16" r="1.6" fill="CLR"/>',
    acdcOpf: '<path d="M3 4c2 10 4 12 7 12s5-2 7-12"/><path d="M13 4h4M15 2v4"/>',
    stateEst: '<path d="M3 14a7 7 0 0 1 14 0"/><path d="M10 14l4-5"/><circle cx="10" cy="14" r="1.2"/>',
    timeSeries: '<path d="M2 16h16M2 16V3"/><path d="M4 13l3-4 3 2 3-6 3 3"/>',
    contingency: '<path d="M2 6h6M12 6h6M2 14h16"/><path d="M8 4l4 4M12 4l-4 4"/>',
    voltageStab: '<path d="M3 4c6 0 10 2 12 6-2 4-6 6-12 6"/><path d="M2 17h16"/>',
    // faults and protection
    shortCircuit: '<path d="M2 5h16"/><path d="M11 6 7 12h4l-2 6 5-8h-4z"/>',
    dcFault: '<path d="M2 5h16M2 8h16" stroke-dasharray="3 2"/><path d="M11 9 8 13h3l-1 5 4-6h-3z"/>',
    arcFlash: '<path d="M10 2 2 17h16z"/><path d="M10 7v5M10 14v1"/>',
    protection: '<path d="M3 3v14h14"/><path d="M5 5c1 6 3 9 11 10M7 4c1 5 3 7 9 8"/>',
    // dynamics
    motor: '<circle cx="10" cy="10" r="7"/><path d="M7 13V7l3 4 3-4v6"/>',
    transient: '<path d="M2 10h2c1-6 3-6 4 0s3 5 4 0 2-3 3 0 2 1 3 0"/>',
    eigen: '<path d="M10 2v16M2 10h16"/><circle cx="6" cy="6" r="1.3"/><circle cx="6" cy="14" r="1.3"/><circle cx="13" cy="8" r="1.3"/><circle cx="13" cy="12" r="1.3"/>',
    cct: '<circle cx="10" cy="11" r="7"/><path d="M10 11V7M8 2h4"/>',
    batch: '<rect x="5" y="2" width="12" height="13" rx="1"/><path d="M3 5v12h11"/><path d="M8 7h6M8 10h6"/>',
    emt: '<path d="M2 10c1.5-5 3-5 4.5 0s3 5 4.5 0"/><path d="M11 10l2-7 1 14 2-7h2"/>',
    // quality and grid code
    harmonic: '<path d="M3 17V9M7 17V4M11 17v-6M15 17v-3"/>',
    gridPq: '<path d="M3 17V3"/><path d="M3 4a13 13 0 0 1 0 12"/><path d="M3 10h14"/>',
    gridVq: '<path d="M3 17h14M3 17V3"/><path d="M5 5l3 4h4l3 4"/>',
    dgInter: '<circle cx="7" cy="7" r="3"/><path d="M7 1v2M7 11v2M1 7h2M11 7h2"/><path d="M12 14h6M15 11v6"/>',
    // planning
    reliability: '<path d="M10 2 3 5v5c0 4 3 7 7 8 4-1 7-4 7-8V5z"/><path d="M7 10l2 2 4-4"/>',
    economic: '<circle cx="10" cy="10" r="7"/><path d="M12.5 7.5c-.5-1-1.5-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1 0-2-.5-2.5-1.5M10 4.5v11"/>',
    sweep: '<path d="M3 6h14M3 14h14"/><circle cx="7" cy="6" r="2"/><circle cx="13" cy="14" r="2"/>',
    dataCenter: '<rect x="4" y="2" width="12" height="16" rx="1"/><path d="M4 7h12M4 12h12"/><circle cx="7" cy="4.5" r=".6"/><circle cx="7" cy="9.5" r=".6"/><circle cx="7" cy="14.5" r=".6"/>',
    loadProfiles: '<path d="M2 16h16"/><path d="M2 12c2 0 3-6 5-6s3 4 5 4 3-5 6-5"/>',
    // BESS
    bessDesign: '<rect x="2" y="7" width="11" height="8" rx="1"/><path d="M13 10h1.5v2H13"/><path d="M15 5l3-3M16 2h2v2"/>',
    bessSize: '<rect x="2" y="6" width="12" height="9" rx="1"/><path d="M14 9h2v3h-2M5 15v2M11 15v2M5 18h6"/>',
    bessReverse: '<path d="M3 7h11l-3-3M17 13H6l3 3"/>',
    // site
    site: '<path d="M2 17h16M4 17V8l6-4 6 4v9"/><path d="M8 17v-5h4v5"/>',
    operatingState: '<rect x="2" y="7" width="16" height="6" rx="3"/><circle cx="13" cy="10" r="2" fill="CLR"/>',
    siteProtection: '<path d="M10 2 3 5v5c0 4 3 7 7 8 4-1 7-4 7-8V5z"/><path d="M11 6l-3 5h3l-1 4"/>',
    checkDesign: '<rect x="3" y="2" width="14" height="16" rx="1"/><path d="M6 7l1.5 1.5L10 6M6 12l1.5 1.5L10 11M12 7h3M12 12h3"/>',
    exportSite: '<path d="M10 13V2M6 6l4-4 4 4"/><path d="M3 11v6h14v-6"/>',
    other: '<circle cx="10" cy="10" r="7"/><path d="M10 6v8M6 10h8"/>',
};

const COLOURS = {
    steady: '#2f6db5', fault: '#c0392b', dynamic: '#7d3c98', quality: '#16808a',
    planning: '#6b7a2a', bess: '#b9770e', site: '#4a5568', other: '#4a5568',
};

const iconCache = new Map();
export function studyIcon(glyph, family) {
    const key = glyph + '|' + family;
    if (!iconCache.has(key)) {
        const clr = COLOURS[family] || '#4a5568';
        const body = (GLYPHS[glyph] || GLYPHS.other).replace(/CLR/g, clr);
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" fill="none" `
            + `stroke="${clr}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
        iconCache.set(key, 'data:image/svg+xml;base64,' + btoa(svg));
    }
    return iconCache.get(key);
}

/**
 * The studies, by family. `when` is the line under the name: what the study
 * answers, so the right one can be picked without opening each. `engine`
 * names the solver it runs on, now that the names are out of the labels.
 */
export const STUDY_FAMILIES = [
    {
        id: 'steady', label: 'Steady State', icon: 'steady',
        when: 'Voltages, flows and losses in one operating point',
        items: [
            ['loadFlowCalculationPandaPower', 'Load Flow', 'loadFlow', 'Bus voltages, line and transformer loading, losses. Start here.', 'pandapower or OpenDSS'],
            ['optimalPowerFlowCalculationPandaPower', 'Optimal Power Flow', 'opf', 'Cheapest dispatch that keeps every voltage and loading within its limits.', ''],
            ['acdcOpfStudy', 'AC/DC Optimal Power Flow', 'acdcOpf', 'AC network with its DC side: the dispatch that sheds the least load.', 'pandapower + Ipopt'],
            ['contingencyAnalysisPandaPower', 'Contingency Analysis (N-1)', 'contingency', 'Take each line, transformer or generator out in turn and list the violations.', ''],
            ['voltageStabilityPandaPower', 'Voltage Stability (PV / QV)', 'voltageStab', 'How far load can grow before voltage collapses; reactive margin at a bus.', ''],
            ['timeSeriesSimulationPanda', 'Time Series', 'timeSeries', 'Load flow at every step of the load and generation profiles (a day, a year).', ''],
            ['stateEstimationPandaPower', 'State Estimation', 'stateEst', 'Best estimate of the network state from measurements placed on the diagram.', ''],
        ],
    },
    {
        id: 'fault', label: 'Faults & Protection', icon: 'fault',
        when: 'Fault currents, equipment duty, relay settings',
        items: [
            ['shortCircuitCalculation', 'Short Circuit', 'shortCircuit', 'Fault currents at the buses (IEC 60909): breaker and busbar ratings, relay pick-ups.', ''],
            ['dcFaultStudy', 'DC Fault', 'dcFault', 'Pole-to-pole fault on a DC bus: peak current and time to peak (IEC 61660-1).', ''],
            ['arcFlashAnalysis', 'Arc Flash (IEEE 1584)', 'arcFlash', 'Incident energy and arc-flash boundary at each bus, for PPE labels.', ''],
            ['protectionCoordinationPandaPower', 'Protection Coordination', 'protection', 'Check relay grading: which breaker trips first, and by what margin.', ''],
        ],
    },
    {
        id: 'dynamic', label: 'Dynamics & Transients', icon: 'dynamic',
        when: 'What happens in time after a disturbance',
        items: [
            ['motorStartingAnalysis', 'Motor Starting', 'motor', 'Voltage dip at the buses while a large motor starts; can it start at all.', ''],
            ['transientStabilityAndes', 'Transient Stability', 'transient', 'Do the generators stay in step after a fault or a trip (seconds).', 'ANDES'],
            ['criticalClearingAndes', 'Critical Clearing Time', 'cct', 'Longest a fault at a bus may last before the generators lose step.', 'ANDES'],
            ['contingencyBatchAndes', 'Dynamic Contingency Batch', 'batch', 'Transient stability for a list of faults and trips in one run.', 'ANDES'],
            ['eigenvalueAnalysisAndes', 'Eigenvalue (Small Signal)', 'eigen', 'Oscillation modes and their damping around the operating point.', 'ANDES'],
            ['emtStudy', 'EMT (Electromagnetic Transients)', 'emt', 'Waveforms in microseconds: switching, energising, inrush, converter faults.', 'Electrisim EMT'],
        ],
    },
    {
        id: 'quality', label: 'Power Quality & Grid Code', icon: 'quality',
        when: 'Harmonics and connection requirements',
        items: [
            ['harmonicAnanalysis', 'Harmonic Analysis', 'harmonic', 'Harmonic voltages and THD from the harmonic sources, against limits.', ''],
            ['gridCodePqCalculation', 'Grid Code P-Q', 'gridPq', "A plant's reactive capability at the connection point as its active power varies.", ''],
            ['gridCodeVqCalculation', 'Grid Code V-Q', 'gridVq', "A plant's reactive capability against voltage at full power, vs the grid-code envelope.", ''],
            ['dgInterconnectionOpenDss', 'DG Interconnection Screening', 'dgInter', 'Can a DER of this size connect here: voltage, loading, reverse power, hosting capacity.', 'OpenDSS'],
        ],
    },
    {
        id: 'planning', label: 'Planning & Economics', icon: 'planning',
        when: 'Reliability, cost and what-if studies',
        items: [
            ['reliabilityStudy', 'Reliability (Energy Not Served)', 'reliability', 'Expected energy not served from faults, breaker failures and outages.', ''],
            ['economicAnalysisPandaPower', 'Economic Analysis', 'economic', 'CAPEX from element costs and the cost of energy losses.', ''],
            ['parameterSweep', 'Parameter Sweep', 'sweep', 'Run a study over every combination of chosen element or study values.', ''],
            ['dataCenterSiteScreeningPandaPower', 'Data Center Site Screening (Beta)', 'dataCenter', 'Headroom MW and N-1 / N-1-1 at candidate buses for a large new load.', ''],
        ],
    },
    {
        id: 'bess', label: 'Battery Storage (BESS)', icon: 'bess',
        when: 'Size and check a battery plant',
        items: [
            ['bessPreliminaryDesign', 'BESS Preliminary Design', 'bessDesign', 'Generate a battery plant SLD for a POC power and power factor, then check its load-flow corners and P/Q envelope.', ''],
            ['bessSizingCalculation', 'BESS Sizing', 'bessSize', 'Battery power needed to hold a target P and Q at the point of coupling.', ''],
            ['bessDispatchReversalStudy', 'BESS Dispatch Reversal', 'bessReverse', 'Voltage overshoot at the POC when the battery swings from charge to discharge.', 'OpenDSS + OpenDER'],
        ],
    },
];

export const SITE_ITEMS = [
    ['operatingState', 'Operating State...', 'operatingState', 'Load an mgtwin Site and choose the state every study runs in: switches, sources, load transfers.'],
    ['checkDesign', 'Check Design...', 'checkDesign', 'Check the drawn network against the Site (or on its own) and list the findings.'],
    ['applySiteProtection', 'Apply Site Protection...', 'siteProtection', "Copy the Site's relay settings onto the drawn breakers, for protection coordination."],
    ['exportMgtwinSite', 'Export as mgtwin Site...', 'exportSite', 'Save the drawn network as an mgtwin Site file.'],
];

/** One menu row: icon, name, and a grey line under it; the line is also the tooltip. */
function addRow(menu, parent, label, icon, when, funct, enabled, tip) {
    const row = menu.addItem(label, icon, funct, parent, null, enabled);
    if (!row) return row;
    row.title = tip || when || '';
    const cell = row.childNodes[1];
    if (cell && when) {
        const sub = document.createElement('div');
        sub.textContent = when;
        Object.assign(sub.style, {
            fontSize: '11px', color: '#6b7280', whiteSpace: 'normal', maxWidth: '330px',
            lineHeight: '1.3', marginTop: '1px', paddingBottom: '2px',
        });
        cell.appendChild(sub);
    }
    const img = row.firstChild && row.firstChild.querySelector('img');
    if (img) Object.assign(img.style, { width: '20px', height: '20px' });
    return row;
}

function actionRow(ui, menu, parent, name, label, glyph, family, when, engine) {
    const action = ui.actions.get(name);
    if (!action) return null;
    const enabled = action.isEnabled();
    const tip = engine ? `${when}\nSolver: ${engine}` : when;
    return addRow(menu, parent, label, studyIcon(glyph, family), when, () => action.funct(), enabled, tip);
}

let lastStudy = null;

/** The Simulate menu: the last study run, then one submenu per family. */
export function buildStudyMenu(ui, menu, parent) {
    if (lastStudy && ui.actions.get(lastStudy.name)) {
        const s = lastStudy;
        actionRow(ui, menu, parent, s.name, `Run Again: ${s.label}`, s.glyph, s.family, 'Repeat the last study with the settings you chose.');
        menu.addSeparator(parent);
    }
    STUDY_FAMILIES.forEach((fam) => {
        const sub = addRow(menu, parent, fam.label, studyIcon(fam.icon, fam.id), fam.when, null, true);
        fam.items.forEach(([name, label, glyph, when, engine]) => {
            const row = actionRow(ui, menu, sub, name, label, glyph, fam.id, when, engine);
            if (row) {
                // Remember it for "Run Again" when it is picked.
                row.addEventListener('mouseup', () => { lastStudy = { name, label, glyph, family: fam.id }; });
            }
        });
    });
    menu.addSeparator(parent);
    const lp = ui.actions.get('loadProfileLibrary');
    if (lp) addRow(menu, parent, 'Load Profiles...', studyIcon('loadProfiles', 'planning'),
        'The daily and yearly profiles that Time Series and the loads use.', () => lp.funct(), lp.isEnabled());
    const other = ui.actions.get('simulateOtherFeatureRequest');
    if (other) addRow(menu, parent, 'Request a Study...', studyIcon('other', 'other'),
        'Ask for a study Electrisim does not have yet.', () => other.funct(), other.isEnabled());
}

/** The Site menu: working with an mgtwin Site. */
export function buildSiteMenu(ui, menu, parent) {
    let any = false;
    SITE_ITEMS.forEach(([name, label, glyph, when], i) => {
        const action = ui.actions.get(name);
        if (!action) return;
        if (i === 1 && any) menu.addSeparator(parent);
        addRow(menu, parent, label, studyIcon(glyph, 'site'), when, () => action.funct(), action.isEnabled());
        any = true;
    });
    if (!any) menu.addItem('Loading...', null, null, parent, null, false);
}

/** Toolbar button face: icon and label (the label stays for the two menus). */
export function toolbarFace(glyph, family, label) {
    return `<img src="${studyIcon(glyph, family)}" style="width:18px;height:18px;vertical-align:middle;margin-right:4px;`
        + 'filter:brightness(0) invert(1);">' + `<span style="vertical-align:middle;">${label}</span>`;
}

window.electrisimBuildStudyMenu = buildStudyMenu;
window.electrisimBuildSiteMenu = buildSiteMenu;
window.electrisimToolbarFace = toolbarFace;
