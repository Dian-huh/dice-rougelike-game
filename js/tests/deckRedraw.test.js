import test from 'node:test';
import assert from 'node:assert/strict';
import { DeckSystem } from '../systems/DeckSystem.js';
``

const mk = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `c${i}`, ...extra }));
function setup({ hand = [], draw = [], discard = [] }) {
    const d = new DeckSystem([]);
    d.hand = hand; d.drawPile = draw; d.discardPile = discard;
    return d;
}

test('重抽：棄 N 張、抽 N+1 張', () => {
    const d = setup({ hand: mk(3), draw: mk(10) });
    assert.deepEqual(d.redrawHand(), { discarded: 3, drawn: 4 });
    assert.equal(d.hand.length, 4);
    assert.equal(d.discardPile.length, 3);
    assert.equal(d.drawPile.length, 6);
});

test('空手牌重抽：抽 1 張', () => {
    const d = setup({ draw: mk(5) });
    assert.deepEqual(d.redrawHand(), { discarded: 0, drawn: 1 });
});

test('燃盡牌棄置時直接銷毀', () => {
    const d = setup({ hand: [...mk(2), { id: 'b', name: 'b', burnout: true }], draw: mk(10) });
    d.redrawHand();
    assert.equal(d.discardPile.length, 2);
    assert.ok(!d.discardPile.some(c => c.burnout));
});

test('牌庫不足：洗回棄牌堆，總張數不增不減（燃盡牌除外）', () => {
    const d = setup({ hand: mk(3), draw: [], discard: [] });
    const r = d.redrawHand();
    assert.equal(r.drawn, 3);   // 只有剛棄的 3 張可抽
    assert.equal(d.hand.length + d.drawPile.length + d.discardPile.length, 3);
});

test('discardFromHand 越界回傳 null', () => {
    assert.equal(setup({ hand: mk(1) }).discardFromHand(5), null);
});