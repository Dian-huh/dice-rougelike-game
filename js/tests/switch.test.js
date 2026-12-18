import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';
import { AttackFlowSystem } from '../systems/AttackFlowSystem.js';

const noLog = () => {};
const mkHero = (name, extra = {}) => ({
    name, hp: 50, maxHp: 50, ap: 3, apMax: 3, speedRoll: 0, overrideDice: 1,
    diceSkills: { 1: { scope: 'SELF', execute() {} } },
    assaultMoves: [{ name: '測試斬', scope: 'SINGLE_ENEMY',
        execute: (h, e, cs, log) => cs.applyDamageToTarget(e, 7, log, null, null, { noProc: true }) }],
    ...extra
});
const mkFoe = (extra = {}) => ({
    name: '敵', hp: 100, maxHp: 100, atk: 3, speedDice: 99, executeAction() {},
    currentIntent: { id: 'T', parry: 'red', effects: ['attack'], value: 3, hits: 1 }, ...extra
});

function play(party, foe, answers) {
    CombatSystem.setActiveParty(party);
    CombatSystem.setActiveEnemies([foe]);
    const ctx = { hero: party[0], party, enemies: [foe], log: noLog };
    const seen = [];
    let step = AttackFlowSystem.begin(ctx), guard = 0;
    while (step.type !== 'DONE' && guard++ < 80) {
        seen.push(step.type);
        if (step.type === 'NEED_PARRY') step = AttackFlowSystem.resume(ctx, { parried: answers.parry });
        else if (step.type === 'NEED_SWITCH') step = AttackFlowSystem.resume(ctx, answers.sw(step));
        else if (step.type === 'NEED_FOLLOWUP') step = AttackFlowSystem.resume(ctx, { skip: true });
        else step = AttackFlowSystem.resume(ctx);
    }
    return seen;
}

test('完全彈反 → Switch：被選者扣 1 AP，突襲打被彈反的敵人，彈反者不受傷', () => {
    const a = mkHero('甲'), b = mkHero('乙'), foe = mkFoe();
    const seen = play([a, b], foe, { parry: true, sw: (s) => ({ follower: b, target: s.target }) });
    assert.ok(seen.includes('NEED_SWITCH'));
    assert.equal(a.hp, 50);
    assert.equal(b.ap, 2);
    assert.equal(foe.hp, 93);
});

test('Switch 可以選彈反者本人', () => {
    const a = mkHero('甲'), foe = mkFoe();
    play([a], foe, { parry: true, sw: (s) => ({ follower: a, target: s.target }) });
    assert.equal(a.ap, 2);
    assert.equal(foe.hp, 93);
});

test('放棄 Switch：不扣 AP、不出手', () => {
    const a = mkHero('甲'), foe = mkFoe();
    play([a], foe, { parry: true, sw: () => ({ skip: true }) });
    assert.equal(a.ap, 3);
    assert.equal(foe.hp, 100);
});

test('沒彈到（非完全彈反）：不出現 Switch', () => {
    const a = mkHero('甲'), foe = mkFoe();
    const seen = play([a], foe, { parry: false, sw: () => ({ skip: true }) });
    assert.ok(!seen.includes('NEED_SWITCH'));
    assert.equal(a.hp, 47);
});

test('無人符合資格（全員 AP 0）：不出現 Switch', () => {
    const a = mkHero('甲', { ap: 0 }), foe = mkFoe();
    const seen = play([a], foe, { parry: true, sw: () => ({ skip: true }) });
    assert.ok(!seen.includes('NEED_SWITCH'));
});

test('Switch 突襲打進 Break：突襲者補 1 AP，立刻跳追擊視窗', () => {
    const a = mkHero('甲'), foe = mkFoe({ onTakeHit() { this.isBreak = true; } });
    const seen = play([a], foe, { parry: true, sw: (s) => ({ follower: a, target: s.target }) });
    assert.ok(seen.indexOf('NEED_FOLLOWUP') > seen.indexOf('NEED_SWITCH'));
    assert.equal(a.ap, 3);   // 3 - 1（Switch）+ 1（打進 Break）
});