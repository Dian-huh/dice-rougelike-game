import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';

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

test('AP 為 0：同一次行動只有第一次實際受傷 +2', () => {
    const h = mkHero({ ap: 0 });
    run(atk(3, 2), [h]);
    assert.equal(h.hp, 42);   // 5 + 3
});

test('AP 不為 0：沒有加成', () => {
    const h = mkHero({ ap: 1 });
    run(atk(3, 2), [h]);
    assert.equal(h.hp, 44);
});

test('AP 為 0：被閃避的那一擊不消耗加成', () => {
    const h = mkHero({ ap: 0, dodgeCount: 1 });
    run(atk(3, 2), [h]);
    assert.equal(h.hp, 45);   // 第 1 擊閃避；第 2 擊 3+2
});

test('AP 為 0：下一次敵方行動重新計算 +2', () => {
    const h = mkHero({ ap: 0 });
    run(atk(3), [h]);
    run(atk(3), [h]);
    assert.equal(h.hp, 40);   // 5 + 5
});

test('AP 為 0：真實傷害也 +2', () => {
    const h = mkHero({ ap: 0 });
    run(atk(4, 1, { trueDamage: true, desc: 'x' }), [h]);
    assert.equal(h.hp, 44);   // 4 + 2
});

test('護甲崩潰：扣 AP 延後到行動結束，同一招不會因此吃到 AP 歸零 +2', () => {
    const h = mkHero({ ap: 1, armorMax: 1 });
    run(atk(3, 2), [h]);
    assert.equal(h.hp, 42);   // 3 + (破防+2) 5，沒有 AP 歸零加成
    assert.equal(h.isVulnerable, true);
    assert.equal(h.ap, 0);
});

test('已經破防再受擊：不重複扣 AP', () => {
    const h = mkHero({ ap: 3, armorMax: 1, isVulnerable: true });
    run(atk(3), [h]);
    assert.equal(h.ap, 3);
});

test('breakArmor 效果：進入破防並扣 1 AP', () => {
    const h = mkHero({ armorMax: 2 });
    run({ id: 'B', effects: ['breakArmor'] }, [h]);
    assert.equal(h.isVulnerable, true);
    assert.equal(h.ap, 2);
});

test('敵方行動以外的破防（如融合）立刻扣 AP', () => {
    const h = mkHero();
    CombatSystem.setActiveParty([h]);
    CombatSystem.markVulnerable(h);
    assert.equal(h.ap, 2);
    CombatSystem.markVulnerable(h);
    assert.equal(h.ap, 2);
});

test('AP 扣到 0 不會變負', () => {
    const h = mkHero({ ap: 0 });
    CombatSystem.setActiveParty([h]);
    CombatSystem.markVulnerable(h);
    assert.equal(h.ap, 0);
});

test('玩家行動讓敵人進入 Break：行動者 AP +1，上限 3', () => {
    const hero = mkHero({ ap: 1 });
    const mkBreaker = () => ({ name: '敵', hp: 30, maxHp: 30, onTakeHit() { this.isBreak = true; } });
    CombatSystem.setActiveParty([hero]);
    CombatSystem.setActingMember(hero);
    CombatSystem.applyDamageToTarget(mkBreaker(), 1, noLog, [], null, { noProc: true });
    assert.equal(hero.ap, 2);
    hero.ap = 3;
    CombatSystem.applyDamageToTarget(mkBreaker(), 1, noLog, [], null, { noProc: true });
    assert.equal(hero.ap, 3);
    CombatSystem.setActingMember(null);
});

test('沒有玩家行動者（敵方行動中）造成 Break：不補 AP', () => {
    const hero = mkHero({ ap: 1 });
    CombatSystem.setActiveParty([hero]);
    CombatSystem.setActingMember(null);
    const foe = { name: '敵', hp: 30, maxHp: 30, onTakeHit() { this.isBreak = true; } };
    CombatSystem.applyDamageToTarget(foe, 1, noLog, [foe], null, { noProc: true });
    assert.equal(hero.ap, 1);
});