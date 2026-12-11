// js/characters/ranger/rangerCards.js
// 遊俠起始卡。onPlay(owner, target, combatSys, deckSys, log, scene)：第一個參數是持有者。
// 只有「全神貫注」帶 theme（進共用獎池）；其餘依賴箭矢／屬性箭，只出現在起始牌組。
import {
    ELEMENT_ARROWS, addArrows, spendArrows, addElementArrow,
    pickRandomElementKey, shoot, procElementArrows
} from './elementArrows.js';

const enemiesOf = (scene, cs) => (scene && scene.enemies) || cs._activeEnemies || [];

// 遊俠專屬卡：其他角色打出（例如贗品複製）時效果落空，避免憑空長出箭矢欄位
const onlyRanger = (hero, log, name) => {
    if (hero.id === 'ranger') return true;
    log(`🏹 [${name}] 只有精靈遊俠能發揮這張卡的效果，效果落空`);
    return false;
};

const pickRandomEnemy = (cs, enemies) => {
    const pool = cs.getHittableEnemies(enemies);
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
};

export const RANGER_CARD_DEFS = [
    {
        id: 'YX_01', name: '補充箭矢', cost: 1, desc: '箭矢+3，抽 2 張牌',
        scope: 'SELF', tags: [],
        onPlay: (hero, enemy, cs, deckSys, log) => {
            if (!onlyRanger(hero, log, '補充箭矢')) return;
            const gained = addArrows(hero, 3);
            deckSys.drawCard();
            deckSys.drawCard();
            log(`🏹 效果發動：箭矢+${gained} (現為 ${hero.arrows}/${hero.arrowMax})，抽 2 張牌`);
        }
    },
    {
        id: 'YX_02', name: '隱密射擊', cost: 0,
        desc: '箭矢-1，攻擊力+1 (戰鬥內)，射擊單體造成攻擊力傷害 (箭矢為 0 時無法使用)',
        scope: 'SINGLE_ENEMY', tags: [],
        canPlay: (hero) => ((hero.arrows || 0) < 1 ? '箭矢不足，無法使用 [隱密射擊]' : null),
        onPlay: (hero, enemy, cs, deckSys, log, scene) => {
            if (!onlyRanger(hero, log, '隱密射擊') || !enemy) return;
            spendArrows(hero, 1);
            hero.battleAtkBonus = (hero.battleAtkBonus || 0) + 1;
            const dmg = cs.getEffectiveAtk(hero);
            log(`🏹 效果發動：箭矢-1 (剩 ${hero.arrows})，攻擊力+1，射向 ${enemy.name} 造成 ${dmg} 點傷害`);
            const hits = new Set();
            shoot(cs, enemy, dmg, log, hits);
            procElementArrows(cs, hero, hits, log, enemiesOf(scene, cs));
        }
    },
    {
        id: 'YX_03', name: '屬性附魔', cost: 1, desc: '重複 3 次：隨機獲得 1 種屬性箭；箭矢+1，魔力+2',
        scope: 'SELF', tags: [],
        onPlay: (hero, enemy, cs, deckSys, log) => {
            if (!onlyRanger(hero, log, '屬性附魔')) return;
            const got = [];
            for (let i = 0; i < 3; i++) {
                const key = pickRandomElementKey();
                const n = addElementArrow(hero, key, 1);
                got.push(`${ELEMENT_ARROWS[key].name}${n > 0 ? '' : '(已滿)'}`);
            }
            addArrows(hero, 1);
            const team = cs.getTeam() || hero;
            team.mana = (team.mana || 0) + 2;
            log(`✨ 效果發動：獲得屬性箭 ${got.join('、')}，箭矢+1，魔力+2`);
        }
    },
    {
        id: 'YX_04', name: '牽制射擊', cost: 2,
        desc: '箭矢-2，對隨機單體射擊 2 次攻擊力傷害，閃避+3 (箭矢不足 2 時只獲得閃避)',
        scope: 'SELF', tags: [],
        onPlay: (hero, enemy, cs, deckSys, log, scene) => {
            if (!onlyRanger(hero, log, '牽制射擊')) return;
            hero.dodgeCount = (hero.dodgeCount || 0) + 3;
            if ((hero.arrows || 0) < 2) {
                log(`🌀 效果發動：箭矢不足 2，只獲得 3 次閃避 (現有 ${hero.dodgeCount} 次)`);
                return;
            }
            const enemies = enemiesOf(scene, cs);
            spendArrows(hero, 2);
            const dmg = cs.getEffectiveAtk(hero);
            log(`🏹 效果發動：箭矢-2 (剩 ${hero.arrows})，對隨機單體射擊 2 次 ${dmg} 點傷害，閃避+3`);
            const hits = new Set();
            for (let i = 0; i < 2; i++) {
                const t = pickRandomEnemy(cs, enemies);
                if (!t) break;
                shoot(cs, t, dmg, log, hits);
            }
            procElementArrows(cs, hero, hits, log, enemies);
        }
    },
    {
        id: 'YX_05', name: '全神貫注', cost: 1, desc: '命中+5%，攻擊力+3，爆擊增益+2 (戰鬥內)', theme: '戰技',
        scope: 'SELF', tags: [],
        onPlay: (hero, enemy, cs, deckSys, log) => {
            hero.battleHitBonus = Math.round(((hero.battleHitBonus || 0) + 0.05) * 100) / 100;
            hero.battleAtkBonus = (hero.battleAtkBonus || 0) + 3;
            hero.battleCritBonus = (hero.battleCritBonus || 0) + 2;
            log(`🎯 效果發動：命中+5% (現為 ${Math.round(cs.getEffectiveHit(hero) * 100)}%)，攻擊力+3，爆擊增益+2 (本場戰鬥內)`);
        }
    },
    {
        id: 'YX_06', name: '穿陽箭', cost: 3,
        desc: '單體爆擊傷害；若目標破防 (含強襲)，消耗全部箭矢，傷害×箭矢數 (至少 1 倍)。擊殺時此卡回手牌，魔力+3，箭矢+5',
        scope: 'SINGLE_ENEMY', tags: [],
        onPlay: (hero, enemy, cs, deckSys, log, scene) => {
            if (!onlyRanger(hero, log, '穿陽箭') || !enemy) return;
            const enemies = enemiesOf(scene, cs);
            const base = cs.getEffectiveAtk(hero) + cs.getEffectiveCritBonus(hero);
            let mult = 1;
            if (cs.isBreakLike(enemy)) {   // 破防判定在傷害之前
                const spent = spendArrows(hero, hero.arrows || 0);
                mult = Math.max(1, spent);
                log(`🎯 ${enemy.name} 處於破防狀態：消耗全部箭矢 (${spent})，傷害 ×${mult}`);
            }
            const dmg = base * mult;
            log(`💥 效果發動：射向 ${enemy.name}，造成 ${dmg} 點爆擊傷害`);
            const hits = new Set();
            shoot(cs, enemy, dmg, log, hits, { crit: true });
            procElementArrows(cs, hero, hits, log, enemies);

            // 擊殺判定在整個動作（含追擊）結束後
            if (enemy.hp <= 0) {
                const team = cs.getTeam() || hero;
                team.mana = (team.mana || 0) + 3;
                addArrows(hero, 5);
                // 剛打出的這張卡在棄牌堆最上面；贗品複製時最上面是贗品，不會誤回手
                const last = deckSys.discardPile[deckSys.discardPile.length - 1];
                const returned = !!last && (last.__defId || last.id) === 'YX_06';
                if (returned) {
                    deckSys.discardPile.pop();
                    deckSys.hand.push(last);
                }
                log(`🌟 擊殺！${returned ? '穿陽箭回到手牌，' : ''}魔力+3，箭矢+5 (現為 ${hero.arrows}/${hero.arrowMax})`);
            }
        }
    }
];

const RANGER_CARD_COUNTS = {
    YX_01: 2, YX_02: 3, YX_03: 2, YX_04: 1, YX_05: 1, YX_06: 1
};

export const RANGER_DECK = RANGER_CARD_DEFS.flatMap(def =>
    Array.from({ length: RANGER_CARD_COUNTS[def.id] || 1 }, () => ({ ...def }))
);