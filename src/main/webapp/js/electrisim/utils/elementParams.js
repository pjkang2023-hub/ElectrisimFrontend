/**
 * An element's main parameters, for an assistant reading the diagram (the Copilot's diagram_read, the MCP
 * read_diagram): the ones that say what the element is, before the solver details.
 *
 * Taking the first attributes as written put a load's harmonic spectrum ahead of whether it is in service. Here each
 * type's defining parameters come first, then any others, with the OpenDSS, harmonic, dynamic and cost details last.
 */

const FIRST = {
    'Bus': ['vn_kv', 'in_service', 'min_vm_pu', 'max_vm_pu', 'zone'],
    'Line': ['length_km', 'r_ohm_per_km', 'x_ohm_per_km', 'c_nf_per_km', 'max_i_ka', 'parallel', 'in_service', 'std_type'],
    'Transformer': ['sn_mva', 'vn_hv_kv', 'vn_lv_kv', 'vk_percent', 'vkr_percent', 'vector_group', 'tap_pos', 'in_service'],
    'Three Winding Transformer': ['sn_hv_mva', 'sn_mv_mva', 'sn_lv_mva', 'vn_hv_kv', 'vn_mv_kv', 'vn_lv_kv', 'in_service'],
    'Load': ['p_mw', 'q_mvar', 'sn_mva', 'scaling', 'in_service', 'const_z_percent', 'const_i_percent', 'type'],
    'Asymmetric Load': ['p_a_mw', 'p_b_mw', 'p_c_mw', 'q_a_mvar', 'q_b_mvar', 'q_c_mvar', 'in_service'],
    'Motor': ['pn_mech_mw', 'cos_phi', 'efficiency_percent', 'loading_percent', 'vn_kv', 'in_service'],
    'Generator': ['p_mw', 'vm_pu', 'sn_mva', 'vn_kv', 'min_q_mvar', 'max_q_mvar', 'slack', 'in_service'],
    'Static Generator': ['p_mw', 'q_mvar', 'sn_mva', 'type', 'in_service'],
    'External Grid': ['vm_pu', 'va_degree', 's_sc_max_mva', 's_sc_min_mva', 'rx_max', 'in_service'],
    'Shunt Reactor': ['p_mw', 'q_mvar', 'vn_kv', 'step', 'in_service'],
    'Capacitor': ['q_mvar', 'p_mw', 'vn_kv', 'step', 'in_service'],
    'Storage': ['p_mw', 'max_e_mwh', 'soc_percent', 'sn_mva', 'in_service'],
    'Battery': ['p_mw', 'capacity_kwh', 'soc_percent', 'in_service'],
    'Switch': ['closed', 'et', 'type', 'in_ka', 'protection_type'],
    'Impedance': ['rft_pu', 'xft_pu', 'sn_mva', 'in_service'],
};
const COMMON = ['in_service', 'p_mw', 'q_mvar', 'sn_mva', 'vn_kv', 'vm_pu'];
// solver and modelling details an assistant rarely needs first
const LATE = /(harm|spectrum|^pct|^puX|^XR|opendss|dss_|^conn$|^dyn_|^emt_|^dc_|cost|_curve|_csv$|^profile|^controllable$|^min_|^max_(p|q)_|placeholder|^term_label|0_percent$)/i;

/** The `limit` main parameters of `params` ({name: value}, document order) for an element of `type`. */
export function mainParams(type, params, limit = 14) {
    const keys = Object.keys(params).filter((k) => k !== 'name');
    const order = [...(FIRST[type] || []), ...COMMON];
    const ranked = [
        ...order.filter((k, i) => keys.includes(k) && order.indexOf(k) === i),
        ...keys.filter((k) => !order.includes(k) && !LATE.test(k)),
        ...keys.filter((k) => !order.includes(k) && LATE.test(k)),
    ];
    const out = {};
    ranked.slice(0, limit).forEach((k) => { out[k] = params[k]; });
    return out;
}
