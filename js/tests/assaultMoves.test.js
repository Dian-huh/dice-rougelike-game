import test from 'node:test';
import assert from 'node:assert/strict';
if (typeof globalThis.Phaser === 'undefined') {
    globalThis.Phaser = { Utils: { Array: { GetRandom: (a) => a[0] } } };
}
import { CombatSystem } from '../systems/CombatSystem.js';
import { FollowUpSystem } from '../systems/FollowUpSystem.js';
import { HERO_DATA } from '../characters/hero/heroData.js';
import { SWORDSMAN_DATA } from '../characters/swordsman/swordsmanData.js';
import { RANGER_DATA } from '../characters/ranger/rangerData.js';

const noLog = () => {};
const foe = () => ({ name: '敵', hp: 100, maxHp: 100 });
const mk = (data, extra = {}) => ({ ...data, activeEffects: [], hp: 20, maxHp: 20, ...extra });
function run(hero, stage, enemy, party = [hero], enemies = [enemy]) {
    CombatSystem.setActiveParty(party);
    CombatSystem.setActiveEnemies(enemies);
    CombatSystem.setActingMember(hero);
    FollowUpSystem.assaultMove(hero, stage).execute(hero, enemy, CombatSystem, noLog, { actor: hero }, enemies, { stage, source: 'followup' });
    CombatSystem.setActingMember(null);
}

test('格式：專屬招式必須是物件（陣列在角色複製時會丟失函式）', () => {
    [HERO_DATA, SWORDSMAN_DATA, RANGER_DATA].forEach(d => {
        assert.ok(d.assaultMoves && !Array.isArray(d.assaultMoves));
        [1, 2].forEach(s => assert.equal(typeof d.assaultMoves[s].execute, 'function'));
    });
    assert.equal(FollowUpSystem.assaultMove({ assaultMoves: { 1: { name: 'a' } } }, 2).name, 'a');   // 沒有第 2 段沿用第 1 段
    assert.equal(FollowUpSystem.assaultMove({}, 1), null);
});

test('勇者：追光＝攻擊力傷害＋2 層聖痕；逐闇＝爆擊傷害，全隊回復聖痕層數', () => {
    const h = mk(HERO_DATA, { hp: 5, stigma: 0 });
    const ally = mk(HERO_DATA, { name: '友', hp: 5, stigma: 0 });
    const e = foe();
    run(h, 1, e, [h, ally]);
    assert.equal(e.hp, 97);
    assert.equal(h.stigma, 2);
    run(h, 2, e, [h, ally]);
    assert.equal(e.hp, 92);          // 3 + 2
    assert.equal(h.hp, 7);
    assert.equal(ally.hp, 7);
});

test('劍豪：瓏月消耗舊慧眼、追擊與拔刀連斬照常、劍意+2、再獲得慧眼', () => {
    const s = mk(SWORDSMAN_DATA, { swordIntent: 5, insightStacks: 1, stance: 'DRAWN' });
    const e = foe();
    run(s, 1, e);
    assert.equal(e.hp, 89);          // 5 + 慧眼 3 + 追擊 1 + 拔刀連斬 2
    assert.equal(s.swordIntent, 7);
    assert.equal(s.insightStacks, 1);
    assert.equal(s.stance, 'DRAWN');
});

test('劍豪：泡沫夢幻 3 次傷害，劍意-3 並累積 EX；不足 3 層時有多少扣多少', () => {
    const s = mk(SWORDSMAN_DATA, { swordIntent: 5, stance: 'SHEATHED' });
    const e = foe();
    run(s, 2, e);
    assert.equal(e.hp, 85);
    assert.equal(s.swordIntent, 2);
    assert.equal(s.exGauge, 3);
    const t = mk(SWORDSMAN_DATA, { swordIntent: 1 });
    run(t, 2, foe());
    assert.equal(t.swordIntent, 0);
});

test('遊俠：虹弓先追擊再獲得 2 層屬性箭；穿光＝1.5 倍爆擊傷害並觸發屬性箭追擊', () => {
    const r = mk(RANGER_DATA, { hit: 1, elementArrows: {}, arrows: 2 });
    const e = foe();
    run(r, 1, e);
    assert.equal(e.hp, 98);
    assert.equal(Object.values(r.elementArrows).reduce((a, b) => a + b, 0), 2);
    run(r, 2, e);
    assert.equal(e.hp, 89);          // 8 + 屬性箭追擊 1
    assert.equal(r.arrows, 2);       // 不耗箭矢
});