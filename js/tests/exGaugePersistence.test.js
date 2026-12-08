import test from 'node:test';
import assert from 'node:assert/strict';
import { getCharacterDeck } from '../characters/characterRegistry.js';
import { CombatSystem } from '../systems/CombatSystem.js';
import { SaveSystem } from '../systems/SaveSystem.js';

test('戰鬥重置會保留 EX 充能，但清除戰鬥內 EX 狀態', () => {
    const hero = { exGauge: 27, exCardUses: 2, _exActive: true };

    CombatSystem.resetBattleScopedStats(hero);

    assert.equal(hero.exGauge, 27);
    assert.equal(hero.exCardUses, 0);
    assert.equal(hero._exActive, false);
});

test('存檔與讀檔會保留 EX 充能', () => {
    const previousStorage = globalThis.localStorage;
    const values = new Map();
    globalThis.localStorage = {
        getItem: key => values.get(key) || null,
        setItem: (key, value) => values.set(key, value),
        removeItem: key => values.delete(key)
    };

    try {
        SaveSystem.save({
            party: [{ id: 'hero', exGauge: 37 }],
            team: {},
            deckSys: { originalDeck: getCharacterDeck('hero') },
            reserve: [],
            regionsCompleted: 0,
            seenEventIds: []
        });

        assert.equal(SaveSystem.load().party[0].exGauge, 37);
    } finally {
        if (previousStorage === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = previousStorage;
    }
});
