/**
 * BattleFlowSystem.js
 * 
 * 职责：处理战斗的流程控制
 * - 回合初始化（速度骰、手牌、效果触发）
 * - 战斗结束判定
 * - 主动技能状态检查
 * 
 * 不处理：UI 显示、用户交互、具体数值计算
 */

import { TurnSystem } from './TurnSystem.js';
import { EffectEngine } from './EffectEngine.js';
import { CombatSystem } from './CombatSystem.js';

export class BattleFlowSystem {
    /**
     * 初始化新回合
     * 返回是否成功初始化（有可能所有敌人已死或英雄已死）
     * 
     * @param turnCount 当前回合数（由调用方维护）
     */
    static initializeTurn(party, enemies, turnCount, deckSys, battleCtx, appendLogFn) {
        if (enemies.every(e => e.hp <= 0) || party.every(m => m.hp <= 0)) {
            return false;
        }

        const { playerSpeedDice } = TurnSystem.startTurn(
            party, enemies, turnCount,
            (m, sender) => appendLogFn(m, sender)
        );
        battleCtx.playerSpeedDice = playerSpeedDice;

        // 補充手牌：手牌上限 ＝ 團隊魔力上限
        deckSys.fillHandToMax(CombatSystem.getTeamMaxMana());

        if (turnCount === 1) {
            party.forEach(m => { m.ap = m.apMax ?? 3; });
            const logFn = (msg, sender) => appendLogFn(msg, sender);
            // 成員各自的加護（守護、渾身…）
            party.filter(m => m.hp > 0).forEach(m => {
                EffectEngine.runHook('onBattleStart', m, { log: logFn, deckSys: deckSys, team: battleCtx.team });
            });
            // 全隊效果（戰鬥爆發）只觸發一次
            if (battleCtx.team) {
                EffectEngine.runHook('onBattleStart', battleCtx.team, { log: logFn, deckSys: deckSys, team: battleCtx.team });
            }
        }

        appendLogFn(`--- 第 ${turnCount} 回合開始 ---`, 'system');
        return true;
    }

    /**
     * 检查战斗是否已结束
     * @returns { status: 'ongoing' | 'victory' | 'defeat', allDead?: boolean }
     */
    static checkBattleStatus(party, enemies) {
        const allDead = enemies.every(e => e.hp <= 0);
        if (allDead) {
            return { status: 'victory', allDead: true };
        }

        if (party.every(m => m.hp <= 0)) {   // 全員倒下才算失敗
            return { status: 'defeat', allDead: false };
        }

        return { status: 'ongoing', allDead: false };
    }

    /**
     * 检查英雄是否可以使用主动技能
     * @returns { canUse: boolean, reason?: string }
     */
    static canUseActiveSkill(hero) {
        const pressureFx = EffectEngine.getEntry(hero, 'debuff_pressure');
        if (hero.isPressured || (pressureFx && pressureFx.stacks > 0)) {
            return { canUse: false, reason: `⚠️ 受到【威壓】封印，本回合無法使用主動技能` };
        }

        if (hero.cdActiveSkill > 0) {
            return { canUse: false, reason: `⚠️ 主動技能冷卻中！還需等待 ${hero.cdActiveSkill} 回合` };
        }

        return { canUse: true };
    }

    /**
     * 获取全队剩余重骰次数（速度骰重骰）
     */
    static getSpeedRerollsRemaining(team) {
        return EffectEngine.getCounterRemaining(team, 'reroll_speed_dice');
    }

    /**
     * 消耗一次重骰计数（速度骰）
     */
    static consumeSpeedReroll(team) {
        EffectEngine.consumeCounter(team, 'reroll_speed_dice');
    }

    /**
     * 处理战斗结束后的清理
     * 返回结算数据，UI 负责显示
     */
    static resolveBattleEnd(status, party, team) {
        if (status.status === 'victory') {
            party.forEach(m => CombatSystem.resetBattleScopedStats(m));
            CombatSystem.resetTeamBattleStats(team);
            return { victory: true, isFinalBoss: false };
        }

        if (status.status === 'defeat') {
            return { victory: false, heroDead: true };
        }

        return { victory: false };
    }
}
