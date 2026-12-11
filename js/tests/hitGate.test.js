import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';
import { MoveRunner } from '../systems/MoveRunner.js';

const noLog = () => {};
const mkHero = (extra = {}) => ({ name: '勇者', hp: 50, maxHp: 50, ...extra });
const mkFoe = (extra = {}) => ({ name: '敵', hp: 100, maxHp: 100, atk: 3, ...extra });

function run(intent, party, attacker = mkFoe()) {
    const enemies = [attacker];
    CombatSystem.setActiveParty(party);
    CombatSystem.setActiveEnemies(enemies);
    MoveRunner.execute(CombatSystem, attacker, party[0], intent, noLog, enemies);
    return attacker;
}
const bleed = (n) => [{ type: 'bleed', stacks: n }];

test('傷害＋狀態：被閃避不給狀態，沒閃避才給', () => {
    const a = mkHero({ dodgeCount: 1 });
    run({ effects: ['damage', 'status'], damage: 5, status: bleed(2) }, [a]);
    assert.equal(a.hp, 50);
    assert.equal(a.bleedStacks || 0, 0);
    assert.equal(a.dodgeCount, 0);

    const b = mkHero();
    run({ effects: ['damage', 'status'], damage: 5, status: bleed(2) }, [b]);
    assert.equal(b.hp, 45);
    assert.equal(b.bleedStacks, 2);
});

test('攻擊的 statusEffect：多段任一段打中就給一次', () => {
    const h = mkHero({ dodgeCount: 1 });
    run({ effects: ['attack'], value: 3, hits: 2, statusEffect: { type: 'bleed', stacks: 1 } }, [h]);
    assert.equal(h.hp, 47);
    assert.equal(h.bleedStacks, 1);

    const g = mkHero({ dodgeCount: 1 });
    run({ effects: ['attack'], value: 3, statusEffect: { type: 'bleed', stacks: 1 } }, [g]);
    assert.equal(g.bleedStacks || 0, 0);
});

test('視財如命：被閃避不偷錢，打中才偷', () => {
    const foe = () => mkFoe({ stealOnAttackChance: 1, stealOnAttackAmount: 10 });
    const a = mkHero({ dodgeCount: 1, gold: 100 });
    run({ effects: ['attack'], value: 3 }, [a], foe());
    assert.equal(a.gold, 100);
    const b = mkHero({ gold: 100 });
    run({ effects: ['attack'], value: 3 }, [b], foe());
    assert.equal(b.gold, 90);
});

test('真實傷害無視閃避，附帶效果照給', () => {
    const h = mkHero({ dodgeCount: 1 });
    run({ effects: ['attack'], value: 3, trueDamage: true, desc: 'x', statusEffect: { type: 'bleed', stacks: 1 } }, [h]);
    assert.equal(h.hp, 47);
    assert.equal(h.bleedStacks, 1);
    assert.equal(h.dodgeCount, 1);
});

test('全體招式：每位成員各自判定', () => {
    const a = mkHero({ dodgeCount: 1 }), b = mkHero();
    run({ scope: 'ALL', effects: ['damage', 'status'], damage: 4, damageTo: 'party',
          status: bleed(2), statusTo: 'party' }, [a, b]);
    assert.equal(a.hp, 50);
    assert.equal(a.bleedStacks || 0, 0);
    assert.equal(b.hp, 46);
    assert.equal(b.bleedStacks, 2);
});

test('純狀態招式、自身效果、條件傷害都不受影響', () => {
    const a = mkHero({ dodgeCount: 1 });
    run({ effects: ['status'], status: bleed(2) }, [a]);
    assert.equal(a.bleedStacks, 2);

    const b = mkHero({ dodgeCount: 1 });
    const foe = run({ effects: ['damage', 'selfBuff'], damage: 2, selfBuff: { atk: 2 } }, [b]);
    assert.equal(foe.atk, 5);

    const c = mkHero({ dodgeCount: 1 });
    run({ effects: ['status', 'damage'], status: bleed(3), damage: 1, damageWhen: () => false }, [c]);
    assert.equal(c.bleedStacks, 3);
    assert.equal(c.dodgeCount, 1);
});

test('破甲：被閃避不破防', () => {
    const a = mkHero({ dodgeCount: 1, armorMax: 2 });
    run({ effects: ['breakArmor', 'damage'], damage: 2 }, [a]);
    assert.ok(!a.isVulnerable);
    const b = mkHero({ armorMax: 2 });
    run({ effects: ['breakArmor', 'damage'], damage: 2 }, [b]);
    assert.equal(b.isVulnerable, true);
});

test('Boss 回血：依實際打到的目標層數總和', () => {
    const a = mkFoe({ hp: 1, healOnSpecialUse: true });
    CombatSystem.applyBossHealOnSpecial(a, [
        { name: 'x', bleedStacks: 2 },
        { name: 'y', bleedStacks: 1, activeEffects: [{ id: 'debuff_shock', stacks: 2 }] }
    ], noLog);
    assert.equal(a.hp, 21);   // (2+1+2) × 4

    const b = mkFoe({ hp: 1, healOnSpecialUse: true });
    CombatSystem.applyBossHealOnSpecial(b, { name: 'z', bleedStacks: 3 }, noLog);
    assert.equal(b.hp, 13);   // 單一目標算式不變
});

test('全體 Boss 招式的回血不含被閃避的成員', () => {
    const a = mkHero({ dodgeCount: 1, bleedStacks: 5 }), b = mkHero({ bleedStacks: 1 });
    const foe = mkFoe({ hp: 1, healOnSpecialUse: true });
    run({ scope: 'ALL', bossHeal: true, effects: ['damage'], damage: 1, damageTo: 'party' }, [a, b], foe);
    assert.equal(foe.hp, 5);   // 只算 b：1 × 4
});

test('didHit', () => {
    assert.equal(CombatSystem.didHit(undefined), true);
    assert.equal(CombatSystem.didHit({ avoided: true }), false);
    assert.equal(CombatSystem.didHit({ missed: true }), false);
});