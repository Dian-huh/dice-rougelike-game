// js/characters/characterRegistry.js
//
// 🟢 角色登記表：統一管理「有哪些角色」以及「各角色的資料/起始牌組在哪裡」
// 之後新增角色時，只需要在對應資料夾建立 xxxData.js / xxxCards.js，
// 並在這裡註冊一行，不需要動 gameState.js 或 SaveSystem.js 的邏輯

import { HERO_DATA } from './hero/heroData.js';
import { HERO_DECK } from './hero/heroCards.js';
import { SWORDSMAN_DATA } from './swordsman/swordsmanData.js';
import { SWORDSMAN_DECK } from './swordsman/swordsmanCards.js';
import { RANGER_DATA } from './ranger/rangerData.js';
import { RANGER_DECK } from './ranger/rangerCards.js';

// 起始牌組的每張卡都記在該角色名下（ownerId ＝ 角色 id）
const withOwner = (deck, ownerId) => deck.map(card => ({ ...card, ownerId }));

export const CHARACTER_REGISTRY = {
    hero: { data: HERO_DATA, deck: withOwner(HERO_DECK, HERO_DATA.id) },
    swordsman: { data: SWORDSMAN_DATA, deck: withOwner(SWORDSMAN_DECK, SWORDSMAN_DATA.id) },
    ranger: { data: RANGER_DATA, deck: withOwner(RANGER_DECK, RANGER_DATA.id) },
};

export function getCharacterData(characterId) {
    const entry = CHARACTER_REGISTRY[characterId];
    return entry ? entry.data : null;
}

export function getCharacterDeck(characterId) {
    const entry = CHARACTER_REGISTRY[characterId];
    return entry ? entry.deck : null;
}

export function getAllCharacterIds() {
    return Object.keys(CHARACTER_REGISTRY);
}