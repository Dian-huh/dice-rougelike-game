// js/characters/ranger/elementArrows.js
// 精靈遊俠：屬性箭資料與共用 helper。不 import CombatSystem（由呼叫端傳 cs），避免循環依賴。
import { EffectEngine } from '../../systems/EffectEngine.js';

export const ELEMENT_MAX_STACKS = 3;
export const ARROW_PROC_CHANCE = 0.4;   // 滿層追擊時給予效果的機率

// 每種屬性箭的「給予目標的效果」。流血、劇毒用層數，其餘沿用專案現有狀態
export const ELEMENT_ARROWS = {
    bleed: { name: '流血箭', icon: '🩸', apply: (cs, t, log) => {
        t.bleedStacks = (t.bleedStacks || 0) + 2;
        log(`🩸 ${t.name} 附加 2 層【流血】！`);
    } },
    freeze: { name: '冰結箭', icon: '❄️', apply: (cs, t, log) => cs.applyFreeze(t, 2, 2, log) },
    frostbite: { name: '凍傷箭', icon: '🧊', apply: (cs, t, log) => {
        cs.addTimedStatus(t, 'debuff_frostbite', 2, 'REFRESH');
        log(`🧊 ${t.name} 陷入【凍傷】(2 回合)！`);
    } },
    poison: { name: '劇毒箭', icon: '🤢', apply: (cs, t, log) => {
        t.poisonTurns = (t.poisonTurns || 0) + 2;
        log(`🤢 ${t.name} 中了【劇毒】(+2)！`);
    } },
    burn: { name: '灼燒箭', icon: '🔥', apply: (cs, t, log) => {
        EffectEngine.addStacks(t, 'debuff_burn', 2);
        log(`🔥 ${t.name} 獲得 2 層【灼燒】！`);
    } },
    shock: { name: '電擊箭', icon: '⚡', apply: (cs, t, log) => {
        EffectEngine.addStacks(t, 'debuff_shock', 2);
        log(`⚡ ${t.name} 附加 2 層【電擊】！`);
    } },
    assault: { name: '破甲箭', icon: '🎯', apply: (cs, t, log) => {
        cs.addTimedStatus(t, 'debuff_assault', 2, 'REFRESH');
        log(`🎯 ${t.name} 受到【強襲】(2 回合)！`);
    } }
};
export const ELEMENT_KEYS = Object.keys(ELEMENT_ARROWS);

// ---- 箭矢 ----
// 增加箭矢（夾在 0~arrowMax），回傳實際變動量
export function addArrows(member, n) {
    const before = member.arrows || 0;
    member.arrows = Math.max(0, Math.min(member.arrowMax ?? 5, before + n));
    return member.arrows - before;
}

// 消耗箭矢（不會變負），回傳實際消耗量
export function spendArrows(member, n) {
    const spent = Math.max(0, Math.min(member.arrows || 0, n));
    member.arrows = (member.arrows || 0) - spent;
    return spent;
}

// ---- 屬性箭 ----
export function getElementKinds(member) {
    const ea = member.elementArrows || {};
    return ELEMENT_KEYS.filter(k => (ea[k] || 0) > 0);
}

// 所有屬性箭層數總和（EX 的 X 用）
export function getElementLayerTotal(member) {
    const ea = member.elementArrows || {};
    return ELEMENT_KEYS.reduce((s, k) => s + (ea[k] || 0), 0);
}

// 獲得屬性箭；每種上限 3 層，滿了就浪費。回傳實際增加層數
export function addElementArrow(member, key, n = 1) {
    if (!ELEMENT_ARROWS[key]) return 0;
    member.elementArrows = member.elementArrows || {};
    const before = member.elementArrows[key] || 0;
    member.elementArrows[key] = Math.min(ELEMENT_MAX_STACKS, before + n);
    return member.elementArrows[key] - before;
}

// 隨機一種屬性箭（用 Phaser 的 GetRandom，測試種子可固定）
export function pickRandomElementKey() {
    if (globalThis.Phaser?.Utils?.Array?.GetRandom) {
        return globalThis.Phaser.Utils.Array.GetRandom(ELEMENT_KEYS);
    }
    return ELEMENT_KEYS[Math.floor(Math.random() * ELEMENT_KEYS.length)];
}

// 對目標施加某種屬性箭的效果
export function applyElementEffect(cs, key, target, log) {
    const def = ELEMENT_ARROWS[key];
    if (def && target && target.hp > 0) def.apply(cs, target, log);
}

// 暫時施加強襲（打到才給）：回傳 revert()，miss 時呼叫即還原成施加前的狀態
export function provisionalAssault(cs, target, turns = 2) {
    const prev = EffectEngine.getEntry(target, 'debuff_assault');
    const prevStacks = prev ? prev.stacks : 0;
    cs.addTimedStatus(target, 'debuff_assault', turns, 'REFRESH');
    return () => {
        const e = EffectEngine.getEntry(target, 'debuff_assault');
        if (!e) return;
        if (prevStacks > 0) e.stacks = prevStacks;
        else target.activeEffects = target.activeEffects.filter(x => x !== e);
    };
}

// ---- 傷害與追擊 ----
// 遠程射擊一次：回傳是否「有打到」（miss 與被閃避／免疫都算沒打到）；打到的目標記入 hitSet
export function shoot(cs, target, dmg, log, hitSet = null, opts = {}) {
    const res = cs.applyDamageToTarget(target, dmg, log, null, null, { ...opts, ranged: true });
    const hit = !(res && (res.missed || res.avoided));
    if (hit && hitSet) hitSet.add(target);
    return hit;
}

// 屬性箭追擊：每個目標、每種屬性箭各追 1 次 1 點傷害（不擲命中，noProc 避免遞迴）；
// 該種屬性箭已滿層時，每次追擊各有 40% 機率給予對應效果。一個動作結束後呼叫一次
export function procElementArrows(cs, member, targets, log, enemies = null) {
    const kinds = getElementKinds(member);
    if (kinds.length === 0) return;
    [...new Set(targets || [])].forEach(t => {
        for (const key of kinds) {
            if (!t || t.hp <= 0) break;
            log(`🏹 [屬性箭追擊] ${ELEMENT_ARROWS[key].name} 對 ${t.name} 追加 1 點傷害`);
            cs.applyDamageToTarget(t, 1, log, enemies, null, { noProc: true });
            if (t.hp > 0 && (member.elementArrows[key] || 0) >= ELEMENT_MAX_STACKS
                && Math.random() < ARROW_PROC_CHANCE) {
                applyElementEffect(cs, key, t, log);
            }
        }
    });
}