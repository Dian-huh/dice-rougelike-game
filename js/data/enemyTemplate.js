// js/data/enemyTemplate.js
import { EffectEngine } from '../systems/EffectEngine.js';
import { CombatSystem } from '../systems/CombatSystem.js';
/**
 * 所有怪物的基礎契約範本 (Enemy Base Interface)
 */
export const ENEMY_TEMPLATE = {
    // === 1. 基礎屬性 ===
    id: '', 
    name: '', 
    hp: 0, 
    maxHp: 0, 
    atk: 0,
    block: 0,
    speedDiceSides: 6,

    // === 2. 核心戰鬥資源槽 ===
    ct: 0,
    maxCt: 3,      // CT 自動充能槽 (滿額可用於解除 Break 或釋放大招)
    od: 0,
    maxOd: 10,     // OD 槽 (滿值進 OD 狂暴，歸零進 Break)

    // === 3. 核心狀態標記 ===
    isOD: false,    // 是否處於 OD 狂暴狀態 (攻擊 100% 暴擊)
    isBreak: false, // 是否處於 Break 癱瘓狀態 (僅能使用一般行動)
    isFlying: false,
    activeEffects: [],
    phase: 1,
    phaseThresholds: [],     // 例: [0.5] 代表 phase1→2 的HP百分比門檻
    selfDamagePerTurn: 0,    // 通用：每回合結束自減血量（預設0，其他敵人不受影響）
    healOnSpecialUse: false, // 通用：發動特殊技(SPECIAL)後，依目標流血+電擊層數回血
    onPhaseTransition(newPhase, log) { /* 各boss自行override，預設無行為 */ },
    bonusCtRegen: 0,
    chargeTurns: 0,   // 🟢 新增：衝鋒效果剩餘回合數（0 = 未生效）
    heroicTurns: 0,   // 🟢 新增：英勇效果剩餘回合數（0 = 未生效）
    rageTurns: 0,      // 🟢 新增：怨靈衝擊用
    rageBonus: 0,      // 🟢 新增：記錄套用時的加成量，到期才能精確歸還

    // === 4. 機制邏輯：受擊觸發 (On Take Damage) ===
    onTakeHit(log) {
        const safeLog = typeof log === 'function' ? log : console.log;

        // 常態受擊：OD +1
        if (!this.isOD && !this.isBreak) {
            this.od = Math.min(this.maxOd, this.od + 1);
            if (this.od >= this.maxOd) {
                this.isOD = true;
                //safeLog(`🔥 ${this.name} 的 OD 槽已滿！進入【OD 狂暴狀態】(所有攻擊必定爆擊)！`);
            }
        } 
        // OD 狀態受擊：OD -1
        else if (this.isOD) {
            this.od = Math.max(0, this.od - 1);
            if (this.od <= 0) {
                this.isOD = false;
                this.isBreak = true;
                //safeLog(`💫 ${this.name} 的 OD 被徹底清空！陷入【Break 癱瘓狀態】！`);
            }
        }
    },

    // === 5. 機制邏輯：回合結束觸發 (On Turn End) ===
    onTurnEnd(log) {
        const safeLog = typeof log === 'function' ? log : console.log;

        // CT 每回合自動 +1
        // 🟢 CT恢復改為可配置：預設+1，賢者加護等效果可透過 onCtRegenQuery 疊加額外值
        const ctx = { bonus: 0 };
        EffectEngine.runHook('onCtRegenQuery', this, ctx);
        this.ct = Math.min(this.maxCt, this.ct + 1 + ctx.bonus + (this.bonusCtRegen || 0));

        // Break 狀態下，若 CT 達到最大值，消耗所有 CT 自動解除 Break
        if (this.isBreak && this.ct >= this.maxCt) {
            this.ct = 0;
            this.isBreak = false;
            safeLog(`✨ ${this.name} 消耗了滿額 CT，成功【解除 Break 狀態】！`);
        }

        if (this.rageTurns > 0) {
            this.rageTurns -= 1;
            if (this.rageTurns <= 0) {
                const b = this.rageBonus || 0;
                this.atk = Math.max(0, this.atk - b);
                this.speedBonus = Math.max(0, (this.speedBonus || 0) - b);
                safeLog(`💢 ${this.name} 的【怨靈衝擊】效果已結束`);
            }
        }

        // 🟢 衝鋒效果倒數：到期時歸還 OD 上限與爆擊增益的加值
        if (this.chargeTurns > 0) {
            this.chargeTurns -= 1;
            if (this.chargeTurns <= 0) {
                this.maxOd = Math.max(1, this.maxOd - 1);
                this.critBonus = Math.max(0, (this.critBonus || 0) - 1);
                this.od = Math.min(this.od, this.maxOd); // 🟢 新增：避免 od 超過新的上限，造成顯示與判定不一致
                safeLog(`⚡ ${this.name} 的【衝鋒】效果已結束`);
            }
        }

        // 🟢 英勇效果：回合結束時持續回復HP與格擋，並倒數
        if (this.heroicTurns > 0) {
            CombatSystem.changeHp(this, 3, 'HEAL');
            this.block = (this.block || 0) + 2;
            safeLog(`🔥 ${this.name} 的【英勇】效果發動：回復 3 點HP、獲得 2 點格擋`);
            this.heroicTurns -= 1;
        }

        // 🟢 新增：通用自減血量（預設0無影響，boss可設定製造時間壓力）
        if (this.selfDamagePerTurn > 0) {
            CombatSystem.changeHp(this, -this.selfDamagePerTurn, 'SELF', { min: 1 });   // 不因自傷致死，避免卡死
            safeLog(`💢 ${this.name} 因【自身異變】流失 ${this.selfDamagePerTurn} 點HP`);
        }
    },

    // === 6. 通用 UI 狀態資訊列 ===
    getStatusLine() {
        const parts = [];
        if (this.maxCt > 0) parts.push(`CT: ${this.ct}/${this.maxCt}`);
        if (this.maxOd > 0) parts.push(`OD: ${this.od}/${this.maxOd}`);
        if (this.bleedStacks > 0) parts.push(`🩸流血x${this.bleedStacks}`);
        const shockEntry = (this.activeEffects || []).find(e => e.id === 'debuff_shock');
        if (shockEntry) parts.push(`⚡電擊x${shockEntry.stacks}`);
        const curseEntry = (this.activeEffects || []).find(e => e.id === 'debuff_curse');
        if (curseEntry) parts.push(`☠️詛咒x${curseEntry.stacks}`);
        
        const tags = [];
        if (this.isOD) tags.push('🔥[OD狂暴]');
        if (this.isBreak) tags.push('💫[Break癱瘓]');
        if (this.isFlying) tags.push('🦅[飛行]');
        if (this.chargeTurns > 0) tags.push(`⚡[衝鋒x${this.chargeTurns}]`); 
        if (this.heroicTurns > 0) tags.push(`🌟[英勇x${this.heroicTurns}]`); 
        if (this.rageTurns > 0) tags.push(`💢[狂怒x${this.rageTurns}]`);
        if (tags.length > 0) parts.push(`狀態: ${tags.join(' ')}`);
        
        const findFx = (id) => (this.activeEffects || []).find(e => e.id === id);
        if (findFx('spirit_form')) tags.push('👻[靈體化]');
        const auraFx = findFx('deadcity_aura');
        if (auraFx) tags.push(`💀[死寂之城x${auraFx.stacks}]`);
        const awakenFx = findFx('death_awakening');
        if (awakenFx) tags.push(`⚔️[覺醒x${awakenFx.stacks}]`);

        return parts.length > 0 ? `\n  ${parts.join(' | ')}` : '';
    },

    // === 7. 契約規範方法 (新增怪物必須 Override，否則會丟出明確錯誤) ===
    getIntent(turnCount, speedDice, self) { 
        throw new Error(`[${this.name || this.id}] 未實作 getIntent() 方法！`); 
    },

    executeAction(self, intent, target, combatSys, log, enemies) { 
        throw new Error(`[${this.name || this.id}] 未實作 executeAction() 方法！`); 
    }
};