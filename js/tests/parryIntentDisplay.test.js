import test from 'node:test';
import assert from 'node:assert/strict';
import { getIntentIcon } from '../systems/IntentIcon.js';
import { CombatSystem } from '../systems/CombatSystem.js';

test('意圖圖標帶出招架種類，但暈眩意圖不帶招架', () => {
    assert.equal(getIntentIcon({ currentIntent: { type: 'ATTACK', parry: 'red' } }).parry, 'red');
    assert.equal(getIntentIcon({ currentIntent: { type: 'ATTACK', parry: 'purple' } }).parry, 'purple');
    assert.equal(getIntentIcon({ currentIntent: { type: 'STUNNED', parry: 'purple' } }).parry, null);
});

test('意圖提示附加 parryHint，傷害預覽不修改原 desc', () => {
    const intent = { desc: '造成 4 點傷害', parryHint: '留意多段攻擊。' };
    const enemy = { currentIntent: intent, dmgMul: 2 };

    assert.equal(CombatSystem.getIntentDisplayDesc(enemy), '造成 8 點傷害\n💡 留意多段攻擊。');
    assert.equal(intent.desc, '造成 4 點傷害');
});
