import test from 'node:test';
import assert from 'node:assert/strict';
import { AttackFlowSystem } from '../systems/AttackFlowSystem.js';
import { CombatSystem } from '../systems/CombatSystem.js';

test('飛翔目標的攻擊骰技能仍執行，但傷害判定為未命中', () => {
    const target = { hp: 12, isFlying: true, name: '飛行敵人' };
    const logs = [];
    let executed = false;
    const hero = {
        hp: 10,
        diceSkills: {
            1: {
                execute: (_hero, enemy, combatSys, log) => {
                    executed = true;
                    combatSys.applyDamageToTarget(enemy, 5, log);
                }
            }
        }
    };

    try {
        AttackFlowSystem._executePlayerDiceActionCore(
            { enemies: [target], log: message => logs.push(message) },
            1,
            target,
            { actor: hero },
            true
        );

        assert.equal(executed, true);
        assert.equal(target.hp, 12);
        assert.ok(logs.some(message => message.includes('【飛翔】狀態')));
    } finally {
        CombatSystem.setActingMember(null);
    }
});

test('全體技能會對飛翔目標執行傷害判定並回報未命中', () => {
    const flyingEnemy = { hp: 12, isFlying: true };
    const deadEnemy = { hp: 0, isFlying: true };
    const logs = [];
    let executed = false;
    const hero = {
        hp: 10,
        diceSkills: {
            1: {
                execute: (_hero, _enemy, combatSys, log, _flow, enemies) => {
                    executed = true;
                    combatSys.getHittableEnemies(enemies).forEach(target => {
                        combatSys.applyDamageToTarget(target, 5, log);
                    });
                }
            }
        }
    };

    try {
        AttackFlowSystem._executePlayerDiceActionCore(
            { enemies: [flyingEnemy, deadEnemy], log: message => logs.push(message) },
            1,
            null,
            { actor: hero }
        );

        assert.equal(executed, true);
        assert.equal(flyingEnemy.hp, 12);
        assert.equal(deadEnemy.hp, 0);
        assert.ok(logs.some(message => message.includes('【飛翔】狀態')));
    } finally {
        CombatSystem.setActingMember(null);
    }
});
