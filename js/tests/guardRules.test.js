import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';
import { AttackFlowSystem } from '../systems/AttackFlowSystem.js';
import { GuardSystem } from '../systems/GuardSystem.js';

const noLog = () => {};
const mkHero = (extra = {}) => ({ name: '勇者', hp: 50, maxHp: 50, ap: 3, apMax: 3, ...extra });
const mkFoe = (extra = {}) => ({ name: '敵', hp: 100, maxHp: 100, atk: 3, ...extra });
const atk = (value, hits = 1, extra = {}) => ({ id: 'T', effects: ['attack'], value, hits, ...extra });

function run(intent, party, attacker = mkFoe()) {
    const enemies = [attacker];
    CombatSystem.setActiveParty(party);
    CombatSystem.setActiveEnemies(enemies);
    CombatSystem.executeEnemyIntent(attacker, intent, party[0], noLog, enemies);
    return attacker;
}
const guarded = (extra = {}) => { const h = mkHero(extra); GuardSystem.toggle(h, noLog); return h; };

test('開啟招架：扣 1 AP 並掛上效果；取消返還 1 AP 並移除', () => {
    const h = mkHero();
    assert.equal(GuardSystem.toggle(h, noLog), true);
    assert.equal(h.ap, 2);
    assert.equal(GuardSystem.isGuarding(h), true);
    assert.equal(GuardSystem.toggle(h, noLog), true);
    assert.equal(h.ap, 3);
    assert.equal(GuardSystem.isGuarding(h), false);
});

test('AP 不足或已倒下：不能開啟招架', () => {
    const a = mkHero({ ap: 0 });
    assert.equal(GuardSystem.toggle(a, noLog), false);
    assert.equal(GuardSystem.isGuarding(a), false);
    assert.equal(GuardSystem.toggle(mkHero({ hp: 0 }), noLog), false);
});

test('招架：傷害減半，無條件進位，至少 1', () => {
    const a = guarded();
    run(atk(7), [a]);
    assert.equal(a.hp, 46);   // ceil(7/2)=4
    const b = guarded();
    run(atk(1), [b]);
    assert.equal(b.hp, 49);
});

test('招架：減半放在 AP 歸零加成之後、格擋之前', () => {
    const a = guarded({ ap: 1 });   // 開啟後 AP 0
    run(atk(3), [a]);
    assert.equal(a.hp, 47);   // (3 + AP歸零2)=5 → 3

    const b = guarded({ block: 3 });
    run(atk(7), [b]);
    assert.equal(b.hp, 49);   // 7 → 4，格擋吸收 3，剩 1
});

test('招架：真實傷害與固定傷害（弒滅劍）也減半', () => {
    const a = guarded();
    run(atk(8, 1, { trueDamage: true, desc: 'x' }), [a]);
    assert.equal(a.hp, 46);   // 8 → 4

    const b = guarded();
    CombatSystem.setActiveParty([b]);
    CombatSystem.applyDamageToTarget(b, 100, noLog, [], null, { noProc: true, noScale: true, fixedDamage: 20 });
    assert.equal(b.hp, 40);   // 20 → 10
});

test('招架：護甲值暫時 +2，取消後還原', () => {
    const h = mkHero({ armorMax: 2 });
    assert.equal(CombatSystem.getEffectiveArmorMax(h), 2);
    GuardSystem.toggle(h, noLog);
    assert.equal(CombatSystem.getEffectiveArmorMax(h), 4);
    GuardSystem.toggle(h, noLog);
    assert.equal(CombatSystem.getEffectiveArmorMax(h), 2);
});

test('結算開始時招架者 +10 格擋；沒招架與倒下的不給', () => {
    const a = mkHero(), b = mkHero(), c = mkHero({ hp: 0 });
    [a, c].forEach(m => { m.activeEffects = [{ id: 'guard_stance', stacks: 1 }]; });
    GuardSystem.grantStartBlock([a, b, c], noLog);
    assert.deepEqual([a.block, b.block || 0, c.block || 0], [10, 0, 0]);
});

test('結算階段：招架者跳過攻擊骰行動、先獲得格擋，結束後招架解除', () => {
    const calls = [];
    const mkMember = (name) => mkHero({
        name, overrideDice: 1, speedRoll: 0,
        diceSkills: { 1: { scope: 'SELF', execute: () => calls.push(name) } }
    });
    const a = mkMember('甲'), b = mkMember('乙');
    GuardSystem.toggle(a, noLog);
    const foe = mkFoe({ speedDice: 0, executeAction() {} });
    const ctx = { hero: a, party: [a, b], enemies: [foe], log: noLog };
    CombatSystem.setActiveParty([a, b]);
    CombatSystem.setActiveEnemies([foe]);

    let step = AttackFlowSystem.begin(ctx);
    let guard = 0;
    while (step.type !== 'DONE' && guard++ < 50) step = AttackFlowSystem.resume(ctx);

    assert.deepEqual(calls, ['乙']);
    assert.equal(a.block, 10);
    assert.equal(GuardSystem.isGuarding(a), false);
});