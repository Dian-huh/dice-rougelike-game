import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';
import { EffectEngine } from '../systems/EffectEngine.js';
import { RANGER_DATA } from '../characters/ranger/rangerData.js';
import { provisionalAssault } from '../characters/ranger/elementArrows.js';

const noLog = () => {};
const foe = (extra = {}) => ({ name: '敵', hp: 100, maxHp: 100, ...extra });
function ranger(extra = {}) {
    const h = { ...RANGER_DATA, atk: 4, elementArrows: {}, activeEffects: [], hit: 1, ...extra };
    CombatSystem.setActiveParty([h]);
    return h;
}
const dice = (h, n, enemies, target = null) =>
    h.diceSkills[n].execute(h, target, CombatSystem, noLog, {}, enemies);
const lost = (es) => es.reduce((s, e) => s + (100 - e.hp), 0);

test('普攻與爆擊：不消耗箭矢', () => {
    const h = ranger(), e = foe();
    dice(h, 1, [e], e);
    assert.equal(e.hp, 96);
    dice(h, 3, [e], e);
    assert.equal(e.hp, 89);   // 4 + 3
    assert.equal(h.arrows, 2);
});

test('廣域射擊：箭矢足夠時全體 (攻擊力+X)，扣 X 支', () => {
    const h = ranger({ arrows: 5 }), es = [foe(), foe()];
    dice(h, 2, es);
    assert.deepEqual(es.map(e => e.hp), [94, 94]);
    assert.equal(h.arrows, 3);
});

test('廣域射擊：箭矢不足時能扣多少扣多少，改為 X 次隨機單體', () => {
    const h = ranger({ arrows: 1 }), es = [foe(), foe(), foe()];
    dice(h, 2, es);
    assert.equal(h.arrows, 0);
    assert.equal(lost(es), 21);   // 3 次 × (4+3)
});

test('破甲箭：打中時強襲讓爆擊 +2；箭矢 -1', () => {
    const h = ranger({ arrows: 3 }), e = foe();
    dice(h, 4, [e], e);
    assert.equal(e.hp, 91);   // 4+3+2
    assert.equal(h.arrows, 2);
    assert.equal(EffectEngine.getEntry(e, 'debuff_assault').stacks, 2);
});

test('破甲箭：被閃避時不留下強襲，原有強襲層數保留', () => {
    const h = ranger({ arrows: 3 });
    const a = foe({ dodgeCount: 1 });
    dice(h, 4, [a], a);
    assert.equal(a.hp, 100);
    assert.equal(EffectEngine.getEntry(a, 'debuff_assault'), null);

    const b = foe({ dodgeCount: 1, activeEffects: [{ id: 'debuff_assault', stacks: 1 }] });
    dice(h, 4, [b], b);
    assert.equal(EffectEngine.getEntry(b, 'debuff_assault').stacks, 1);
});

test('破甲箭：箭矢不足時改為閃避+2、箭矢+1', () => {
    const h = ranger({ arrows: 0 }), e = foe();
    dice(h, 4, [e], e);
    assert.equal(h.dodgeCount, 2);
    assert.equal(h.arrows, 1);
    assert.equal(e.hp, 100);
    assert.equal(h.diceSkills[4].scope(h), 'SINGLE_ENEMY');
});

test('虹弓：造成傷害後隨機獲得 2 層屬性箭', () => {
    const h = ranger(), e = foe();
    h.assaultMoves[1].execute(h, e, CombatSystem, noLog, {}, [e]);
    assert.equal(e.hp, 96);
    const total = Object.values(h.elementArrows).reduce((s, n) => s + n, 0);
    assert.equal(total, 2);
});

test('傾瀉火力：X＝屬性箭種類＋箭矢數，扣層，效果依被扣層的屬性給予', () => {
    const h = ranger({ arrows: 3, elementArrows: { bleed: 2, shock: 1 } }), e = foe();
    dice(h, 6, [e]);
    assert.equal(h.arrows, 0);
    assert.equal(h.elementArrows.bleed, 1);
    assert.equal(h.elementArrows.shock, 0);
    assert.equal(e.hp, 79);   // 5 次 ×4 + 剩餘流血箭追擊 1
    assert.equal(e.bleedStacks, 10);
    assert.equal(EffectEngine.getEntry(e, 'debuff_shock').stacks, 10);
});

test('傾瀉火力：什麼都沒有時保底 1 次', () => {
    const h = ranger({ arrows: 0 }), e = foe();
    dice(h, 6, [e]);
    assert.equal(e.hp, 96);
});

test('EX：X 為 0 無法使用；使用時 X 輪全體爆擊並給效果、清空箭矢與屬性箭', () => {
    const h = ranger({ arrows: 0 });
    assert.equal(typeof h.exSkill.canUse(h), 'string');

    const h2 = ranger({ arrows: 2, elementArrows: { bleed: 1 } });
    assert.equal(h2.exSkill.canUse(h2), null);
    const es = [foe(), foe()];
    h2.exSkill.execute(h2, null, CombatSystem, noLog, {}, es);
    assert.deepEqual(es.map(e => e.hp), [79, 79]);   // 3 輪 × 7
    assert.deepEqual(es.map(e => e.bleedStacks), [6, 6]);
    assert.equal(h2.arrows, 0);
    assert.equal(Object.keys(h2.elementArrows).length, 0);
});

test('主動技能：射擊與補充箭矢切換', () => {
    const h = ranger({ arrows: 2 }), e = foe();
    assert.equal(h.getActiveSkillMode(), 'SHOOT');
    assert.equal(h.getActiveSkillScope(), 'SINGLE_ENEMY');
    h.useActiveSkill(CombatSystem, noLog, { target: e, enemies: [e] });
    assert.equal(h.arrows, 1);
    assert.equal(h.cdActiveSkill, 0);
    assert.equal(e.hp, 96);

    h.arrows = 0;
    assert.equal(h.getActiveSkillMode(), 'RESUPPLY');
    assert.equal(h.getActiveSkillScope(), null);
    h.useActiveSkill(CombatSystem, noLog, {});
    assert.equal(h.dodgeCount, 2);
    assert.equal(h.cdActiveSkill, 1);
    assert.ok(EffectEngine.getEntry(h, 'ranger_arrow_resupply'));
    h.arrows = 3;
    assert.equal(h.getActiveSkillMode(), 'RESUPPLY');   // 冷卻中即使有箭也維持補充箭矢
});

test('provisionalAssault：revert 還原到施加前', () => {
    const e = foe();
    provisionalAssault(CombatSystem, e)();
    assert.equal(EffectEngine.getEntry(e, 'debuff_assault'), null);
});