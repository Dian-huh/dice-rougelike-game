import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';
import { EFFECT_REGISTRY } from '../data/effectRegistry.js';
import {
    addArrows, spendArrows, addElementArrow, getElementLayerTotal,
    procElementArrows, shoot
} from '../characters/ranger/elementArrows.js';

const noLog = () => {};
const mkEnemy = (extra = {}) => ({ name: '敵', hp: 30, maxHp: 30, ...extra });

test('強襲視為破防：受到傷害 +2，且與 Break 不重複疊加', () => {
    const a = mkEnemy({ activeEffects: [{ id: 'debuff_assault', stacks: 2 }] });
    CombatSystem.applyDamageToTarget(a, 3, noLog, [a], null, { noProc: true });
    assert.equal(a.hp, 25);   // 3 + 2

    const b = mkEnemy({ isBreak: true, activeEffects: [{ id: 'debuff_assault', stacks: 2 }] });
    CombatSystem.applyDamageToTarget(b, 3, noLog, [b], null, { noProc: true });
    assert.equal(b.hp, 25);   // 仍是 +2，不是 +4

    assert.equal(CombatSystem.isBreakLike(mkEnemy()), false);
    assert.equal(CombatSystem.isBreakLike(a), true);
});

test('閃避回傳 avoided，shoot 不算打到', () => {
    const t = mkEnemy({ dodgeCount: 1 });
    const hit = new Set();
    assert.equal(shoot(CombatSystem, t, 5, noLog, hit), false);
    assert.equal(hit.size, 0);
    assert.equal(t.hp, 30);
});

test('箭矢增減夾在 0~上限', () => {
    const m = { arrows: 4, arrowMax: 5 };
    assert.equal(addArrows(m, 3), 1);
    assert.equal(m.arrows, 5);
    assert.equal(spendArrows(m, 9), 5);
    assert.equal(m.arrows, 0);
});

test('屬性箭每種上限 3 層，滿了浪費', () => {
    const m = {};
    assert.equal(addElementArrow(m, 'bleed', 2), 2);
    assert.equal(addElementArrow(m, 'bleed', 2), 1);
    assert.equal(addElementArrow(m, 'shock', 1), 1);
    assert.equal(getElementLayerTotal(m), 4);
});

test('追擊：每種屬性箭追 1 點；未滿層不給效果', () => {
    const m = { elementArrows: { bleed: 1, shock: 2 } };
    const t = mkEnemy();
    procElementArrows(CombatSystem, m, [t], noLog, [t]);
    assert.equal(t.hp, 28);
    assert.equal(t.bleedStacks || 0, 0);
});

test('追擊：滿層且 40% 判定成功時給予效果', () => {
    const m = { elementArrows: { bleed: 3 } };
    const t = mkEnemy();
    const orig = Math.random;
    Math.random = () => 0.1;
    try { procElementArrows(CombatSystem, m, [t], noLog, [t]); }
    finally { Math.random = orig; }
    assert.equal(t.hp, 29);
    assert.equal(t.bleedStacks, 2);
});

test('追擊：目標已死亡就不追', () => {
    const m = { elementArrows: { bleed: 1 } };
    const t = mkEnemy({ hp: 0 });
    procElementArrows(CombatSystem, m, [t], noLog, [t]);
    assert.equal(t.hp, 0);
});

test('補充箭矢：下回合開始 +3，超過上限捨棄，效果移除', () => {
    const entry = { id: 'ranger_arrow_resupply', stacks: 1 };
    const hero = { arrows: 4, arrowMax: 5, activeEffects: [entry] };
    EFFECT_REGISTRY.ranger_arrow_resupply.onTurnStart(hero, entry, { log: noLog });
    assert.equal(hero.arrows, 5);
    assert.equal(hero.activeEffects.length, 0);
});