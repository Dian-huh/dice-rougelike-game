// js/characters/characterBaseFields.js
//
// 🟢 角色共用欄位：純粹是戰鬥/存檔系統管線用的預設值，跟角色數值特色無關。
// 新增角色時在該角色的 xxxData.js 用 ...BASE_CHARACTER_FIELDS 展開即可。
// 要調整「所有角色共用」的初始值，只需要改這裡一處。

export const BASE_CHARACTER_FIELDS = {
    battleCritBonus: 0,
    battleHealBonus: 0,
    armorHits: 0,
    isVulnerable: false,
    block: 0,
    dodgeCount: 0,
    doubleNextAction: false,
    poisonTurns: 0,
    isPressured: false,
    stigma: 0,
    cdActiveSkill: 0,
    overrideDice: null,
    battleAtkBonus: 0,
    battleManaBonus: 0,
    battleMaxManaBonus: 0,
    activeEffects: [],
    startBlock: 0,
    firstCardFreeEachBattle: false,
    turnSpeedBonus: 0,
    freeGoldCardsThisTurn: false,
    nextStigmaCardDiscount: 0,
    exGauge: 0,    // EX 條目前值（跨戰鬥保留）
    exMax: 0,      // EX 條上限；0＝此角色尚未啟用 EX
    exCardUses: 0,
    hit: 1,
    battleHitBonus: 0,
    stigmaGained: 0,
    ap: 3,         // QTE 反應行動點：每場戰鬥開始補滿，不存檔
    apMax: 3,
};