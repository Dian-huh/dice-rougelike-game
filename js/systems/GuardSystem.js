// js/systems/GuardSystem.js
// 主動招架：準備階段切換。開啟耗 1 AP；結算開始時獲得格擋；本回合跳過攻擊骰行動；受到傷害減半（由 CombatSystem.guardReduce 套用）。
// 不 import CombatSystem（避免循環依賴）。
import { EffectEngine } from './EffectEngine.js';

export const GUARD_ID = 'guard_stance';
export const GUARD_BLOCK = 10;
export const GUARD_AP_COST = 1;

export const GuardSystem = {
    isGuarding(member) {
        const e = EffectEngine.getEntry(member, GUARD_ID);
        return !!e && e.stacks > 0;
    },

    // 回傳不能切換的原因字串；可以操作則回傳 null（取消招架永遠允許）
    canToggle(member) {
        if (!member || member.hp <= 0) return '⚠️ 該成員已倒下，無法招架';
        if (this.isGuarding(member)) return null;
        if ((member.ap ?? 0) < GUARD_AP_COST) return `⚠️ ${member.name} 的 AP 不足，無法招架`;
        return null;
    },

    // 開啟↔取消。成功回傳 true
    toggle(member, log) {
        const reason = this.canToggle(member);
        if (reason) { log(reason, 'system'); return false; }
        const max = member.apMax ?? 3;
        if (this.isGuarding(member)) {
            member.activeEffects = (member.activeEffects || []).filter(e => e.id !== GUARD_ID);
            member.ap = Math.min(max, (member.ap || 0) + GUARD_AP_COST);
            log(`🛡️ ${member.name} 取消招架，返還 ${GUARD_AP_COST} 點 AP (現為 ${member.ap}/${max})`, 'player');
        } else {
            member.ap -= GUARD_AP_COST;
            EffectEngine.addStacks(member, GUARD_ID, 1);
            log(`🛡️ ${member.name} 進入招架姿態 (AP -${GUARD_AP_COST}，現為 ${member.ap}/${max})：本回合跳過攻擊骰行動，結算開始時獲得 ${GUARD_BLOCK} 點格擋，受到的傷害減半`, 'player');
        }
        return true;
    },

    // 結算開始時：存活的招架者獲得格擋
    grantStartBlock(party, log) {
        (party || []).forEach(m => {
            if (m.hp <= 0 || !this.isGuarding(m)) return;
            m.block = (m.block || 0) + GUARD_BLOCK;
            if (typeof log === 'function') log(`🛡️ ${m.name} 的招架生效，獲得 ${GUARD_BLOCK} 點格擋 (現為 ${m.block})`, 'player');
        });
    },

    // 結算階段結束：解除所有招架
    clearAll(party) {
        (party || []).forEach(m => {
            if (m.activeEffects) m.activeEffects = m.activeEffects.filter(e => e.id !== GUARD_ID);
        });
    }
};