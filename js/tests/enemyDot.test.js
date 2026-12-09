import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';

test('敵人行動後結算流血與劇毒', () => {
    const e = { name: '敵人', hp: 10, maxHp: 10, bleedStacks: 2, poisonTurns: 1 };
    CombatSystem.tickEnemyDOT(e, () => {});
    assert.equal(e.hp, 5);          // 劇毒 3 + 流血 2
    assert.equal(e.bleedStacks, 1);
    assert.equal(e.poisonTurns, 0);
});

test('持續傷害致死：血量歸零並走死亡結算', () => {
    const e = { name: '敵人', hp: 2, maxHp: 10, bleedStacks: 3 };
    CombatSystem.setActiveEnemies([e]);
    CombatSystem.tickEnemyDOT(e, () => {});
    assert.equal(e.hp, 0);
});

test('一階段血量下限：持續傷害不會壓過下限', () => {
    const e = { name: '騎士', hp: 12, maxHp: 20, hpFloorRatio: 0.5, phase: 1, poisonTurns: 1 };
    CombatSystem.setActiveEnemies([e]);
    CombatSystem.tickEnemyDOT(e, () => {});
    assert.equal(e.hp, 10);         // 下限 10，不是 9
});