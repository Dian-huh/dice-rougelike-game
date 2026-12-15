import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';

const mk = (name, speedRoll, extra = {}) => ({ name, hp: 10, maxHp: 10, speedRoll, speedBonus: 0, ...extra });
const guard = { id: 'guard_stance', stacks: 1 };

test('代表者：速度最快者', () => {
    const a = mk('甲', 2), b = mk('乙', 5), c = mk('丙', 3);
    CombatSystem.setActiveParty([a, b, c]);
    assert.equal(CombatSystem.getParryRepresentative(), b);
});

test('代表者：同速依站位，速度含加成', () => {
    const a = mk('甲', 4), b = mk('乙', 4), c = mk('丙', 3, { speedBonus: 1 });
    CombatSystem.setActiveParty([a, b, c]);
    assert.equal(CombatSystem.getParryRepresentative(), a);
});

test('代表者：跳過倒下與招架中；全部不能則 null', () => {
    const a = mk('甲', 6, { activeEffects: [guard] }), b = mk('乙', 5, { hp: 0 }), c = mk('丙', 1);
    CombatSystem.setActiveParty([a, b, c]);
    assert.equal(CombatSystem.getParryRepresentative(), c);
    c.activeEffects = [guard];
    assert.equal(CombatSystem.getParryRepresentative(), null);
});

test('執行者：單體＝受擊者；招架中或倒下為 null；全體走代表者', () => {
    const a = mk('甲', 2), b = mk('乙', 5);
    CombatSystem.setActiveParty([a, b]);
    assert.equal(CombatSystem.getParryExecutor({ id: 'X' }, a), a);
    a.activeEffects = [guard];
    assert.equal(CombatSystem.getParryExecutor({ id: 'X' }, a), null);
    assert.equal(CombatSystem.getParryExecutor({ id: 'X', scope: 'ALL' }, a), b);
    assert.equal(CombatSystem.getParryExecutor(null, b), null);
});