import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';
import { AttackFlowSystem } from '../systems/AttackFlowSystem.js';
import { FollowUpSystem } from '../systems/FollowUpSystem.js';

const noLog = () => {};
const hit = (dmg = 5) => ({
    name: '普攻', scope: 'SINGLE_ENEMY', attack: true,
    execute: (hero, enemy, cs, log) => cs.applyDamageToTarget(enemy, dmg, log, null, null, { noProc: true })
});
const mkHero = (extra = {}) => ({ name: '勇者', hp: 50, maxHp: 50, ap: 3, apMax: 3, diceSkills: { 1: hit() }, ...extra });
const mkFoe = (extra = {}) => ({ name: '敵', hp: 30, maxHp: 30, atk: 3, ...extra });
const mkBreaker = (extra = {}) => mkFoe({ onTakeHit() { this.isBreak = true; }, ...extra });
function setup(party, enemies) {
    CombatSystem.setActiveParty(party);
    CombatSystem.setActiveEnemies(enemies);
    return { hero: party[0], party, enemies, log: noLog };
}

test('攻擊型骰面：布林或函式標記；沒標記的不算', () => {
    const m = { stance: 'SHEATHED', diceSkills: {
        1: { attack: true }, 2: {}, 3: { attack: true }, 4: { attack: (h) => h.stance === 'DRAWN' }, 5: {} } };
    assert.deepEqual(FollowUpSystem.attackFaces(m), [1, 3]);
    m.stance = 'DRAWN';
    assert.deepEqual(FollowUpSystem.attackFaces(m), [1, 3, 4]);
    assert.equal(FollowUpSystem.rollFace({ diceSkills: {} }), null);
});

test('追擊資格：存活、AP 足夠、未招架', () => {
    assert.equal(FollowUpSystem.isEligible(mkHero(), 1), true);
    assert.equal(FollowUpSystem.isEligible(mkHero({ ap: 1 }), 2), false);
    assert.equal(FollowUpSystem.isEligible(mkHero({ hp: 0 }), 1), false);
    assert.equal(FollowUpSystem.isEligible(mkHero({ activeEffects: [{ id: 'guard_stance', stacks: 1 }] }), 1), false);
});

test('玩家行動使敵人進 Break：記入清單並補 AP；敵方行動中不記', () => {
    const hero = mkHero({ ap: 1 });
    const ctx = setup([hero], [mkBreaker()]);
    CombatSystem.setActingMember(hero);
    CombatSystem.applyDamageToTarget(ctx.enemies[0], 1, noLog, [], null, { noProc: true });
    assert.equal(hero.ap, 2);
    assert.equal(CombatSystem.drainBreakLog().length, 1);

    CombatSystem.setActingMember(null);
    CombatSystem.applyDamageToTarget(mkBreaker(), 1, noLog, [], null, { noProc: true });
    assert.equal(CombatSystem.drainBreakLog().length, 0);
});

test('beginFollowUp：有候選人才提示；放棄不扣 AP', () => {
    const hero = mkHero();
    const foe = mkBreaker({ isBreak: true });
    const ctx = setup([hero], [foe]);
    CombatSystem._breakLog = [foe];
    const step = AttackFlowSystem.beginFollowUp(ctx);
    assert.equal(step.type, 'NEED_FOLLOWUP');
    assert.equal(step.cost, 1);
    assert.deepEqual(step.candidates, [hero]);
    assert.equal(AttackFlowSystem.resumeFollowUp(ctx, { skip: true }).type, 'DONE');
    assert.equal(hero.ap, 3);
});

test('沒有候選人（AP 全為 0）：不提示', () => {
    const hero = mkHero({ ap: 0 });
    const foe = mkBreaker({ isBreak: true });
    const ctx = setup([hero], [foe]);
    CombatSystem._breakLog = [foe];
    assert.equal(AttackFlowSystem.beginFollowUp(ctx).type, 'DONE');
});

test('兩段追擊：第一段 1 AP、第二段 2 AP，之後結束', () => {
    const hero = mkHero();
    const foe = mkBreaker({ isBreak: true });
    const ctx = setup([hero], [foe]);
    CombatSystem._breakLog = [foe];
    AttackFlowSystem.beginFollowUp(ctx);
    let step = AttackFlowSystem.resumeFollowUp(ctx, { follower: hero, target: foe });
    assert.equal(hero.ap, 2);
    assert.equal(foe.hp, 23);   // 5 + Break 2
    assert.equal(step.type, 'NEED_FOLLOWUP');
    assert.equal(step.cost, 2);
    step = AttackFlowSystem.resumeFollowUp(ctx, { follower: hero, target: foe });
    assert.equal(hero.ap, 0);
    assert.equal(foe.hp, 16);
    assert.equal(step.type, 'DONE');
});

test('第一段追擊打死目標：不再提示第二段', () => {
    const hero = mkHero();
    const foe = mkBreaker({ isBreak: true, hp: 5 });
    const ctx = setup([hero], [foe]);
    CombatSystem._breakLog = [foe];
    AttackFlowSystem.beginFollowUp(ctx);
    const step = AttackFlowSystem.resumeFollowUp(ctx, { follower: hero, target: foe });
    assert.equal(foe.hp, 0);
    assert.equal(step.type, 'DONE');
});

test('追擊造成的新 Break：不記入清單，但追擊者仍補 AP', () => {
    const hero = mkHero({ ap: 2 });
    hero.diceSkills = { 1: { name: '全體', scope: 'ALL_ENEMIES', attack: true,
        execute: (h, e, cs, log, f, enemies) => cs.applyDamageToTarget(enemies[1], 1, log, null, null, { noProc: true }) } };
    const a = mkBreaker({ isBreak: true });
    const b = mkBreaker();
    const ctx = setup([hero], [a, b]);
    CombatSystem._breakLog = [a];
    AttackFlowSystem.beginFollowUp(ctx);
    AttackFlowSystem.resumeFollowUp(ctx, { follower: hero, target: a });
    assert.equal(b.isBreak, true);
    assert.equal(hero.ap, 2);   // 2 - 1 + Break 補 1
    assert.equal(CombatSystem.drainBreakLog().length, 0);
});

test('結算階段：行動使敵人進 Break → 行動結束後提示追擊；放棄後流程照常結束', () => {
    const hero = mkHero({ ap: 1, overrideDice: 1, speedRoll: 0 });
    const foe = mkBreaker({ speedDice: 0, executeAction() {} });
    const ctx = setup([hero], [foe]);
    let step = AttackFlowSystem.begin(ctx);
    const seen = [];
    let guard = 0;
    while (step.type !== 'DONE' && guard++ < 50) {
        seen.push(step.type);
        step = step.type === 'NEED_FOLLOWUP'
            ? AttackFlowSystem.resume(ctx, { skip: true })
            : AttackFlowSystem.resume(ctx);
    }
    assert.deepEqual(seen, ['NEED_FOLLOWUP', 'ACTION_UPDATE']);
    assert.equal(hero.ap, 2);   // Break 補 1，放棄不扣
});