import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';

test('致死傷害日誌保留超過剩餘 HP 的傷害，並先套用格擋', () => {
    const target = { name: '敵人', hp: 3, maxHp: 3, block: 4 };
    const logs = [];

    CombatSystem.applyDamageToTarget(
        target,
        100,
        message => logs.push(message),
        [target],
        null,
        { noProc: true }
    );

    assert.equal(target.hp, 0);
    assert.equal(target.block, 0);
    assert.ok(logs.some(message => message.includes('造成 96 點傷害')));
});
