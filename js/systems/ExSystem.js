// js/systems/ExSystem.js
// EX 條：充能（受 exGain 加成）、直接增減、可用判定、發動。不 import CombatSystem（避免循環依賴），由呼叫端傳入 cs。
import { EffectEngine } from './EffectEngine.js';

const EPS = 1e-6;

export const ExSystem = {
    _set(member, v) {
        const before = member.exGauge || 0;
        member.exGauge = Math.max(0, Math.min(member.exMax, v));
        return member.exGauge - before;
    },

    // 獲取類充能：受 exGain（百分比）加成。倒下、沒有 EX 條、EX 技能發動中的成員不累積
    gain(member, base) {
        if (!member || !(member.exMax > 0) || member.hp <= 0 || member._exActive) return 0;
        if (!(base > 0)) return 0;
        const pct = EffectEngine.getLiveStatBonus(member, 'exGain');
        return this._set(member, (member.exGauge || 0) + base * Math.max(0, 1 + pct / 100));
    },

    // 直接增減（效果用）：不受 exGain 影響
    add(member, delta) {
        if (!member || !(member.exMax > 0) || member.hp <= 0) return 0;
        return this._set(member, (member.exGauge || 0) + delta);
    },

    isReady(member) {
        return !!member && member.exMax > 0 && !!member.exSkill && member.hp > 0
            && (member.exGauge || 0) >= member.exMax - EPS;
    },

    // 回傳不能使用的原因字串；可以使用則回傳 null
    canUse(member, enemies) {
        if (!member || member.hp <= 0) return '⚠️ 該成員已倒下，無法使用 EX 技能';
        if (!member.exSkill || !(member.exMax > 0)) return `⚠️ ${member.name} 沒有 EX 技能`;
        if (!this.isReady(member)) return `⚠️ ${member.name} 的 EX 尚未充滿`;
        const fx = EffectEngine.getEntry(member, 'debuff_pressure');
        if (member.isPressured || (fx && fx.stacks > 0)) return `⚠️ 受到【威壓】封印，無法使用 EX 技能`;
        if (typeof member.exSkill.canUse === 'function') {
            const reason = member.exSkill.canUse(member, enemies);
            if (reason) return `⚠️ ${reason}`;
        }
        return null;
    },

    // 發動：EX 先歸零，發動期間不充能（_exActive），結束後再歸零一次
    // skill.execute(hero, null, cs, log, flowCtx, enemies, scene)
    use(cs, member, ctx, scene = null) {
        const reason = this.canUse(member, ctx.enemies);
        if (reason) { ctx.log(reason, 'system'); return false; }
        const skill = member.exSkill;
        const say = (m) => ctx.log(m, 'player');
        member.exGauge = 0;
        member._exActive = true;
        cs.setActingMember(member);
        cs.beginFx(member, skill.hitFx);
        try {
            say(`✨ ${member.name} 發動 EX 技能【${skill.name}】！`);
            skill.execute(member, null, cs, say, ctx, ctx.enemies, scene);
        } finally {
            cs.endFx();
            member._exActive = false;
            member.exGauge = 0;
            cs.closeFirstStrikeWindow(member);
            cs.setActingMember(null);
        }
        return true;
    }
};