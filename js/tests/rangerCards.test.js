import test from 'node:test';
import assert from 'node:assert/strict';
// 屬性附魔用 Phaser 的隨機選取；Node 沒有 Phaser，補一個固定取第一個的替身
if (typeof globalThis.Phaser === 'undefined') {
    globalThis.Phaser = { Utils: { Array: { GetRandom: (a) => a[0] } } };
}
import { CombatSystem } from '../systems/CombatSystem.js';
import { RANGER_CARD_DEFS, RANGER_DECK } from '../characters/ranger/rangerCards.js';

const noLog = () => {};
const card = (id) => RANGER_CARD_DEFS.find(c => c.id === id);
const foe = (extra = {}) => ({ name: '敵', hp: 100, maxHp: 100, ...extra });
function setup({ hero = {}, team = { mana: 0 }, enemies = [foe()] } = {}) {
    const h = { id: 'ranger', name: '遊俠', hp: 5, maxHp: 5, atk: 4, critBonus: 3, hit: 1,
        arrows: 2, arrowMax: 5, elementArrows: {}, activeEffects: [], ...hero };
    CombatSystem.setActiveParty([h]);
    CombatSystem.setActiveTeam(team);   // setActiveParty 會清掉 team，必須在它之後設定
    CombatSystem.setActiveEnemies(enemies);
    const deck = { hand: [], discardPile: [], drawn: 0, drawCard() { deck.drawn += 1; } };
    return { h, team, enemies, deck };
}
const play = (id, s, target = null) =>
    card(id).onPlay(s.h, target, CombatSystem, s.deck, noLog, { enemies: s.enemies });

test('牌組：10 張，張數與 id 正確；只有全神貫注進獎池', () => {
    assert.equal(RANGER_DECK.length, 10);
    const count = (id) => RANGER_DECK.filter(c => c.id === id).length;
    assert.deepEqual(['YX_01', 'YX_02', 'YX_03', 'YX_04', 'YX_05', 'YX_06'].map(count), [2, 3, 2, 1, 1, 1]);
    assert.deepEqual(RANGER_CARD_DEFS.filter(c => c.theme).map(c => c.id), ['YX_05']);
});

test('補充箭矢：箭矢+3（超過上限捨棄），抽 2', () => {
    const s = setup({ hero: { arrows: 4 } });
    play('YX_01', s);
    assert.equal(s.h.arrows, 5);
    assert.equal(s.deck.drawn, 2);
});

test('隱密射擊：箭矢 0 無法打出；打出後箭矢-1、攻擊力+1（累積）、造成傷害', () => {
    const c = card('YX_02');
    assert.equal(typeof c.canPlay({ arrows: 0 }), 'string');
    assert.equal(c.canPlay({ arrows: 1 }), null);
    const s = setup();
    play('YX_02', s, s.enemies[0]);
    assert.equal(s.h.arrows, 1);
    assert.equal(s.h.battleAtkBonus, 1);
    assert.equal(s.enemies[0].hp, 95);   // 4 + 1
});

test('屬性附魔：3 層屬性箭、箭矢+1、魔力+2', () => {
    const s = setup();
    play('YX_03', s);
    const total = Object.values(s.h.elementArrows).reduce((a, b) => a + b, 0);
    assert.equal(total, 2);   // 卡片重複執行 2 次，替身永遠抽到同一種
    assert.equal(s.h.arrows, 3);
    assert.equal(s.team.mana, 2);
});

test('牽制射擊：箭矢足夠時 -2、2 次傷害、閃避+3；不足時只有閃避', () => {
    const s = setup({ hero: { arrows: 3 } });
    play('YX_04', s);
    assert.equal(s.h.arrows, 1);
    assert.equal(s.h.dodgeCount, 3);
    assert.equal(s.enemies[0].hp, 92);

    const t = setup({ hero: { arrows: 1 } });
    play('YX_04', t);
    assert.equal(t.h.arrows, 1);   // 不扣箭矢
    assert.equal(t.h.dodgeCount, 3);
    assert.equal(t.enemies[0].hp, 100);
});

test('全神貫注：命中+5%、攻擊力+3、爆擊增益+2（戰鬥內）', () => {
    const s = setup({ hero: { hit: 0.7 } });
    play('YX_05', s);
    assert.equal(s.h.battleHitBonus, 0.05);
    assert.equal(s.h.battleAtkBonus, 3);
    assert.equal(s.h.battleCritBonus, 2);
    assert.equal(CombatSystem.getEffectiveHit(s.h), 0.75);
});

test('穿陽箭：沒破防不消耗箭矢；破防時消耗全部箭矢、傷害×X', () => {
    const a = setup({ hero: { arrows: 3 } });
    play('YX_06', a, a.enemies[0]);
    assert.equal(a.enemies[0].hp, 93);   // 4+3
    assert.equal(a.h.arrows, 3);

    const b = setup({ hero: { arrows: 3 }, enemies: [foe({ isBreak: true })] });
    play('YX_06', b, b.enemies[0]);
    assert.equal(b.enemies[0].hp, 77);   // 7×3 + Break 2
    assert.equal(b.h.arrows, 0);
});

test('穿陽箭：強襲視為破防；箭矢 0 時至少 1 倍', () => {
    const e = foe({ activeEffects: [{ id: 'debuff_assault', stacks: 2 }] });
    const s = setup({ hero: { arrows: 0 }, enemies: [e] });
    play('YX_06', s, e);
    assert.equal(e.hp, 91);   // 7×1 + 強襲 2
});

test('穿陽箭：擊殺時回手牌、魔力+3、箭矢+5', () => {
    const e = foe({ hp: 5, isBreak: true });
    const s = setup({ enemies: [e] });
    const me = RANGER_DECK.find(c => c.id === 'YX_06');
    s.deck.discardPile.push(me);
    play('YX_06', s, e);
    assert.equal(e.hp, 0);
    assert.equal(s.team.mana, 3);
    assert.equal(s.h.arrows, 5);   // 2 → 全部消耗 → +5
    assert.deepEqual(s.deck.hand, [me]);
    assert.equal(s.deck.discardPile.length, 0);
});

test('穿陽箭：贗品複製時（棄牌堆最上面不是穿陽箭）不回手牌，其餘獎勵照給', () => {
    const e = foe({ hp: 5 });
    const s = setup({ enemies: [e] });
    s.deck.discardPile.push({ id: 'reward_card_counterfeit_1', __defId: 'card_counterfeit' });
    play('YX_06', s, e);
    assert.equal(s.deck.hand.length, 0);
    assert.equal(s.team.mana, 3);
});

test('非遊俠打出遊俠專屬卡：效果落空，不長出箭矢欄位', () => {
    const s = setup({ hero: { id: 'hero', arrows: undefined, elementArrows: undefined } });
    play('YX_01', s);
    play('YX_03', s);
    assert.equal(s.h.arrows, undefined);
    assert.equal(s.deck.drawn, 0);
    assert.equal(s.team.mana, 0);
});