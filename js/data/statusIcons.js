// js/data/statusIcons.js
// 狀態效果 id → 圖標。目前是 emoji，之後換成圖檔只改這裡。沒列到的退回 STATUS_ICON_DEFAULT
export const STATUS_ICON_DEFAULT = '✨';

export const STATUS_ICONS = {
    // 傷害、控制
    debuff_shock: '⚡', debuff_burn: '🔥', debuff_frostbite: '🧊', debuff_curse: '☠️',
    debuff_vulnerability: '💔', debuff_pressure: '😱', debuff_stun: '💫', debuff_freeze: '❄️',
    debuff_assault: '🎯',
    taunt: '📣',
    // 防禦、反擊
    shield_counter: '🛡️', guardian_counter: '🛡️', counter_stack: '🔁', guard_stance: '🛡️',
    // 敵方機制
    spirit_form: '👻', deadcity_aura: '💀', death_awakening: '⚔️', desperation_ratio: '💢',
    sage_blessing: '🔮',
    // 劍豪
    swordsman_petal_shadow: '🌸', swordsman_lonely_inaction: '🌀', stance_stack: '🗡️',
    ranger_arrow_resupply: '🏹'
};