import { CombatSystem } from './CombatSystem.js';
import { EffectEngine } from './EffectEngine.js';
import { ExSystem } from './ExSystem.js';

export class TurnSystem {
    static startTurn(party, enemies, turnCount, log) {
        const members = party.filter(m => m.hp > 0);
        CombatSystem.refillTeamMana();   // 魔力全隊共用

        members.forEach(hero => {
            if (hero.cdActiveSkill > 0) hero.cdActiveSkill--;
            if (hero.isVulnerable) { hero.isVulnerable = false; hero.armorHits = 0; }
            hero.turnSpeedBonus = 0;
            hero.freeGoldCardsThisTurn = false;
            if (turnCount === 1 && hero.startBlock > 0) {
                hero.block += hero.startBlock;
                const who = members.length > 1 ? `${hero.name} ` : '';
                log(`🛡️ [開局被動發動] ${who}獲得 ${hero.startBlock} 點格擋！`, 'system');
            }
            EffectEngine.runHook('onTurnStart', hero, {combatSys: CombatSystem, log, team: CombatSystem.getTeam() });
            ExSystem.gain(hero, 2);   // E2：每個回合開始 EX +2（第 1 回合也有）
        });

        enemies.forEach(enemy => {
            if (enemy.hp <= 0) return;
            if (enemy.isVulnerable) { enemy.isVulnerable = false; enemy.armorHits = 0; }
            if (turnCount > 1 && typeof enemy.onTurnEnd === 'function') {
                enemy.onTurnEnd((m) => log(m, 'system'));
            }
            EffectEngine.runHook('onTurnStart', enemy, {combatSys: CombatSystem, log: (m) => log(m, 'system') });
            enemy.speedDice = Phaser.Math.Between(1, enemy.speedDiceSides || 6) + CombatSystem.getEffectiveEnemySpeedBonus(enemy);
            enemy.currentIntent = enemy.getIntent(turnCount, enemy.speedDice, enemy);
            enemy.currentIntent = CombatSystem.applyStunOverride(enemy, enemy.currentIntent);
            CombatSystem.lockIntentTarget(enemy);
            enemy._intentLockedInBreak = enemy.isBreak;
        });
        const fused = CombatSystem.tryFusion(enemies, (m) => log(m, 'system'));
        if (fused) {
            fused.speedDice = Phaser.Math.Between(1, fused.speedDiceSides || 6) + CombatSystem.getEffectiveEnemySpeedBonus(fused);
            fused.currentIntent = fused.getIntent(turnCount, fused.speedDice, fused);
            fused.currentIntent = CombatSystem.applyStunOverride(fused, fused.currentIntent);
            CombatSystem.lockIntentTarget(fused);
            fused._intentLockedInBreak = fused.isBreak;
        }
        members.forEach(m => { m.speedRoll = Phaser.Math.Between(1, 6); });
        const lead = members[0];
        return { playerSpeedDice: lead ? CombatSystem.getMemberSpeed(lead) : 0 };
    }
}