/**
 * CardPlaySystem.js
 * 
 * 职责：处理卡牌使用的所有业务逻辑
 * - 验证卡牌是否可以使用（魔力、剑意、冷却等）
 * - 处理卡牌范围判断，决定是否需要目标选择
 * - 最终结算卡牌效果、消耗资源、更新数据
 * 
 * 不处理：UI 显示、用户交互（交给 UIInteractionSystem）
 */
import { EffectEngine } from './EffectEngine.js';
import { CombatSystem } from './CombatSystem.js';
import { ExSystem } from './ExSystem.js';

export class CardPlaySystem {
    /**
     * 验证卡牌是否可以使用
     * @returns { valid: boolean, reason?: string }
     */
    static canPlayCard(card, hero, battleCtx) {
        if (!card) return { valid: false, reason: '卡牌不存在' };
        if (hero.hp <= 0) {
            return { valid: false, reason: `⚠️ 持有者 ${hero.name} 已倒下，無法使用 [${card.name}]` };
        }

        if (EffectEngine.getEntry(hero, 'debuff_stun')) {   // 🟢 新增
            return { valid: false, reason: `⚠️ 處於【暈眩】狀態，無法使用卡牌` };
        }

        const { cost: effCost } = CombatSystem.getDisplayCost(card, hero, battleCtx);
        const pool = battleCtx.team || hero;

        if (pool.mana < effCost) {
            return { valid: false, reason: `⚠️ 魔力不足，無法使用 [${card.name}]` };
        }

        // 卡片自帶的出牌條件：canPlay(owner) 回傳原因字串＝不能打出，null／undefined＝可以
        if (typeof card.canPlay === 'function') {
            const reason = card.canPlay(hero);
            if (reason) return { valid: false, reason: `⚠️ ${reason}` };
        }

        return { valid: true };
    }

    /**
     * 判断卡牌是否需要目标选择
     * @returns { needsTarget: boolean, aliveEnemies: array }
     */
    // 改成：
    static analyzeCardScope(card, enemies, party = []) {
        const scope = card.scope || 'SELF';
        const aliveEnemies = enemies.filter(e => e.hp > 0);

        // 🟢 S8：友方指定。存活 >1 才需要選；只剩 1 名時自動選定（候選就是他）
        if (scope === 'ALLY_SINGLE') {
            const allyCandidates = party.filter(m => m.hp > 0);
            return { needsTarget: false, needsAlly: allyCandidates.length > 1, aliveEnemies, allyCandidates };
        }

        if (scope === 'SINGLE_ENEMY') {
            const targetable = CombatSystem.getTargetableEnemies(enemies);
            const tauntTarget = CombatSystem.getTauntTarget(targetable);
            if (tauntTarget) {
                return { needsTarget: false, aliveEnemies: [tauntTarget] };
            }
            if (targetable.length > 1) {
                return { needsTarget: true, aliveEnemies: targetable };
            }
            return { needsTarget: false, aliveEnemies: targetable };
        }

        return { needsTarget: false, aliveEnemies };
    }

    /**
     * 最终结算卡牌使用
     * 调用流程：
     * 1. 先通过 canPlayCard() 验证
     * 2. 通过 analyzeCardScope() 判断是否需要目标
     * 3. 最后调用此方法做最终结算
     * 
     * @param scene - 可选的 Phaser Scene，某些卡牌需要通过它调用 UI 方法
     */
    static finalizeCardPlay(deckSys, hero, card, index, target, battleCtx, appendLogFn, scene = null) {
        CombatSystem.setActingMember(hero);   // hero ＝ 持有者：擊殺歸屬、凍傷來源都算在他身上
        const pool = battleCtx.team || hero;
        const { cost: effCost, isFreeFirstCard } = CombatSystem.getDisplayCost(card, hero, battleCtx);

        // 标记已使用第一张卡（用于收集被动检查）
        battleCtx.firstCardPlayedThisBattle = true;

        // 消耗资源
        pool.mana -= effCost;
        deckSys.playCard(index);
        // 🟢 E2：EX 充能（依持有者累計）：每實際花 1 費 +1；每使用 2 次卡片 +1（計數跨回合累積）
        ExSystem.gain(hero, effCost);
        hero.exCardUses = (hero.exCardUses || 0) + 1;
        if (hero.exCardUses % 2 === 0) ExSystem.gain(hero, 1);

        // 🟢 利滾利效果生效中：每使用一張金幣詞條卡額外獲得20金幣
        if (hero.freeGoldCardsThisTurn && card.tags && card.tags.includes('金幣')) {
            pool.gold = (pool.gold || 0) + 20;
            appendLogFn(`💰 [利滾利] 使用金幣卡，額外獲得 20 金幣！`, 'player');
        }

        // 🟢 借用神力：折扣是一次性的，用在一張聖痕卡後即消耗
        if (card.tags && card.tags.includes('聖痕') && hero.nextStigmaCardDiscount > 0) {
           hero.nextStigmaCardDiscount = 0;
        }

        // 处理中毒效果
        CombatSystem.tickActionDOT(hero, (m) => appendLogFn(m, 'player'));

        // 记录日志
        if (isFreeFirstCard) {
            appendLogFn(
                `🎴 使用卡牌 [${card.name}] (🏅收集被動：本場首張卡片0費！)`,
                'player'
            );
        } else {
            appendLogFn(
                `🃏 使用卡牌 [${card.name}] (-${effCost}費)`,
                'player'
            );
        }

        // 执行卡牌的 onPlay hook，传递 scene 参数以便卡片调用 UI 方法
        if (card.onPlay) {
            CombatSystem.beginFx(hero, card.hitFx);
            try {
                card.onPlay(hero, target, CombatSystem, deckSys, (m) => appendLogFn(m, 'player'), scene);
            } finally {
                CombatSystem.endFx();
            }
        }

        CombatSystem.closeFirstStrikeWindow(hero);   // 🟢 這次出牌結束，關閉先發制人視窗

        // 记录最后使用的卡牌（某些效果可能需要）
        pool.lastPlayedCard = card;
        CombatSystem.setActingMember(null);
    }

    // 取得卡片持有者；找不到時退回 fallback（過渡期為 party[0]）
    static getOwner(card, party, fallback = null) {
        return (party || []).find(m => m.id === card.ownerId) || fallback;
    }

}
