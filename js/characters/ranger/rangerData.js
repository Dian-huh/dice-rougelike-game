// js/characters/ranger/rangerData.js
import { BASE_CHARACTER_FIELDS } from '../characterBaseFields.js';
import { EffectEngine } from '../../systems/EffectEngine.js';
import {
    ELEMENT_ARROWS, ELEMENT_MAX_STACKS, ELEMENT_KEYS,
    getElementKinds, getElementLayerTotal, spendArrows, addArrows,
    addElementArrow, pickRandomElementKey, applyElementEffect,
    provisionalAssault, shoot, procElementArrows
} from './elementArrows.js';

export const RANGER_START_ARROWS = 2;

const pickRandomTarget = (cs, enemies) => {
    const pool = cs.getHittableEnemies(enemies);
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
};

// EX 的 X：所有屬性箭層數 + 全部箭矢
const exX = (hero) => getElementLayerTotal(hero) + (hero.arrows || 0);

export const RANGER_DATA = {
    id: 'ranger',
    name: '精靈遊俠',
    description: '遠程射手，以箭矢為資源，累積各種屬性箭後以追擊與爆發輸出。命中並非百分之百，血量偏低，須靠閃避與先手保護自己。',
    ...BASE_CHARACTER_FIELDS,
    hp: 5, maxHp: 5,
    atk: 2,
    critBonus: 3,
    maxMana: 2,
    healRatio: 1,
    speedBonus: 3,
    atkCount: 1,
    armorMax: 2,
    hit: 0.6,
    exMax: 50,

    arrows: RANGER_START_ARROWS,
    arrowMax: 5,
    elementArrows: {},

    getPanelTags() {
        const tags = [`箭矢 ${this.arrows}/${this.arrowMax}`];
        const kinds = getElementKinds(this);
        if (kinds.length > 0) tags.push(`屬性箭 ${kinds.length}`);
        return tags;
    },

    getStatusItems() {
        const list = [{
            icon: '🏹', name: '箭矢', count: this.arrows,
            detail: `${this.arrows}/${this.arrowMax}；箭矢為 0 時主動技能變為【補充箭矢】`
        }];
        ELEMENT_KEYS.forEach(k => {
            const n = (this.elementArrows || {})[k] || 0;
            if (n <= 0) return;
            const def = ELEMENT_ARROWS[k];
            list.push({
                icon: def.icon, name: def.name, count: n,
                detail: `${n}/${ELEMENT_MAX_STACKS} 層；造成傷害時追擊 1 點${n >= ELEMENT_MAX_STACKS ? '，並有 40% 機率給予對應效果' : ''}`
            });
        });
        return list;
    },

    resetBattleState() {
        this.arrows = RANGER_START_ARROWS;
        this.elementArrows = {};
    },

    // ---- 主動技能：箭矢為 0 或冷卻中＝補充箭矢，否則＝射擊 ----
    getActiveSkillMode() {
        return ((this.arrows || 0) <= 0 || (this.cdActiveSkill || 0) > 0) ? 'RESUPPLY' : 'SHOOT';
    },

    getActiveSkillInfo() {
        return this.getActiveSkillMode() === 'RESUPPLY'
            ? { name: '補充箭矢', desc: '閃避+2，下回合開始時箭矢+3 (超過上限捨棄)。冷卻 1 回合' }
            : { name: '射擊', desc: '箭矢-1，對單一敵人造成攻擊力傷害 (遠程)。射擊不進入冷卻，同回合可連續射擊直到箭矢用完' };
    },

    // BattleScene.useMemberSkill 用：回傳 'SINGLE_ENEMY' 代表使用前要先選敵人
    getActiveSkillScope() {
        return this.getActiveSkillMode() === 'SHOOT' ? 'SINGLE_ENEMY' : null;
    },

    useActiveSkill(cs, log, ctx = {}) {
        if (this.getActiveSkillMode() === 'RESUPPLY') {
            this.dodgeCount = (this.dodgeCount || 0) + 2;
            EffectEngine.addStacks(this, 'ranger_arrow_resupply', 1);
            this.cdActiveSkill = 1;
            log(`✨ [主動技能:補充箭矢] 閃避+2 (現有 ${this.dodgeCount} 次)，下回合開始時箭矢+3`);
            return;
        }

        const target = ctx.target;
        if (!target || target.hp <= 0) { log(`⚠️ 沒有可射擊的目標`); return; }

        cs.setActingMember(this);
        cs.beginFx(this, null);
        try {
            spendArrows(this, 1);
            this.cdActiveSkill = 0;   // 冷卻 1T，射擊冷卻 -1：刻意設計，同回合可連續射擊到箭矢用完
            const dmg = cs.getEffectiveAtk(this);
            log(`✨ [主動技能:射擊] 箭矢-1 (剩 ${this.arrows})，射向 ${target.name}，造成 ${dmg} 點傷害`);
            const hits = new Set();
            shoot(cs, target, dmg, log, hits);
            procElementArrows(cs, this, hits, log, ctx.enemies || null);
        } finally {
            cs.endFx();
            cs.closeFirstStrikeWindow();
            cs.setActingMember(null);
        }
    },

    diceSkills: {
        1: {
            name: '普通攻擊',
            scope: 'SINGLE_ENEMY',
            attack: true,
            ranged: true,
            execute: (hero, enemy, cs, log, flowCtx, enemies) => {
                const dmg = cs.getEffectiveAtk(hero);
                log(`🏹 觸發 [1:普通攻擊] 射出一箭，造成 ${dmg} 點傷害`);
                const hits = new Set();
                shoot(cs, enemy, dmg, log, hits);
                procElementArrows(cs, hero, hits, log, enemies);
            }
        },
        2: {
            name: '廣域射擊',
            scope: 'ALL_ENEMIES',
            attack: true,
            ranged: true,
            execute: (hero, enemy, cs, log, flowCtx, enemies) => {
                const targets = cs.getHittableEnemies(enemies);
                if (targets.length === 0) return;
                const x = targets.length;
                const dmg = cs.getEffectiveAtk(hero) + x;
                const hits = new Set();
                if ((hero.arrows || 0) >= x) {
                    spendArrows(hero, x);
                    log(`🏹 觸發 [2:廣域射擊] 箭矢-${x}，對全體造成 ${dmg} 點傷害`);
                    targets.forEach(t => { if (t.hp > 0) shoot(cs, t, dmg, log, hits); });
                } else {
                    const spent = spendArrows(hero, x);   // 能扣多少扣多少
                    log(`🏹 觸發 [2:廣域射擊] 箭矢不足 (需要 ${x})，消耗 ${spent} 支，改為 ${x} 次隨機單體 ${dmg} 點傷害`);
                    for (let i = 0; i < x; i++) {
                        const t = pickRandomTarget(cs, enemies);
                        if (!t) break;
                        shoot(cs, t, dmg, log, hits);
                    }
                }
                procElementArrows(cs, hero, hits, log, enemies);
            }
        },
        3: {
            name: '爆擊攻擊',
            scope: 'SINGLE_ENEMY',
            attack: true,
            ranged: true,
            execute: (hero, enemy, cs, log, flowCtx, enemies) => {
                const dmg = cs.getEffectiveAtk(hero) + cs.getEffectiveCritBonus(hero);
                log(`💥 觸發 [3:爆擊攻擊] 造成 ${dmg} 點傷害！`);
                const hits = new Set();
                shoot(cs, enemy, dmg, log, hits, { crit: true });
                procElementArrows(cs, hero, hits, log, enemies);
            }
        },
        4: {
            name: '破甲箭',
            scope: (hero) => ((hero.arrows || 0) >= 1 ? 'SINGLE_ENEMY' : 'SELF'),
            attack: (hero) => (hero.arrows || 0) >= 1,
            ranged: true,
            execute: (hero, enemy, cs, log, flowCtx, enemies) => {
                if ((hero.arrows || 0) < 1 || !enemy) {
                    hero.dodgeCount = (hero.dodgeCount || 0) + 2;
                    addArrows(hero, 1);
                    log(`🌀 觸發 [4:破甲箭] 箭矢不足，改為閃避+2 (現有 ${hero.dodgeCount} 次)，箭矢+1`);
                    return;
                }
                spendArrows(hero, 1);
                const dmg = cs.getEffectiveAtk(hero) + cs.getEffectiveCritBonus(hero);
                log(`🎯 觸發 [4:破甲箭] 箭矢-1，射向 ${enemy.name}，造成 ${dmg} 點爆擊傷害`);
                // 先暫時給強襲，打中時爆擊吃得到 +2；miss 就還原
                const revert = provisionalAssault(cs, enemy, 2);
                const hits = new Set();
                if (shoot(cs, enemy, dmg, log, hits, { crit: true })) {
                    if (enemy.hp > 0) log(`🎯 ${enemy.name} 受到【強襲】(2 回合)！`);
                } else {
                    revert();
                }
                procElementArrows(cs, hero, hits, log, enemies);
            }
        },
        5: {
            name: '閃避',
            scope: 'SELF',
            execute: (hero, enemy, cs, log) => {
                hero.dodgeCount = (hero.dodgeCount || 0) + 1;
                log(`🌀 觸發 [5:閃避] 獲得 1 次閃避狀態！(現有閃避: ${hero.dodgeCount} 次)`);
            }
        },
        6: {
            name: '傾瀉火力',
            scope: 'ALL_ENEMIES',   // 目標是隨機單體，不需要玩家指定
            attack: true,
            ranged: true,
            execute: (hero, enemy, cs, log, flowCtx, enemies) => {
                if (cs.getHittableEnemies(enemies).length === 0) return;
                const kinds = getElementKinds(hero);            // 發動前的屬性箭種類＝要給的效果
                const spent = spendArrows(hero, hero.arrows || 0);
                const x = Math.max(1, kinds.length + spent);
                kinds.forEach(k => { hero.elementArrows[k] -= 1; });
                const dmg = cs.getEffectiveAtk(hero);
                log(`🔥 觸發 [6:傾瀉火力] 消耗全部箭矢 (${spent})，屬性箭各-1 層，射出 ${x} 次隨機單體 ${dmg} 點傷害`);
                const hits = new Set();
                for (let i = 0; i < x; i++) {
                    const t = pickRandomTarget(cs, enemies);
                    if (!t) break;
                    if (shoot(cs, t, dmg, log, hits)) {
                        kinds.forEach(k => applyElementEffect(cs, k, t, log));
                    }
                }
                procElementArrows(cs, hero, hits, log, enemies);
            }
        }
    },

    exSkill: {
        name: '萬象箭雨',   // 暫名
        desc: '造成 X 次全體爆擊傷害，並消耗全部箭矢與屬性箭；\n每次都對每個敵人給予所有已有屬性箭的效果 (X＝屬性箭總層數＋箭矢數，X 為 0 時無法使用)',
        scope: 'ALL_ENEMIES',
        canUse: (hero) => (exX(hero) <= 0 ? '沒有箭矢與屬性箭，無法使用 EX 技能' : null),
        execute: (hero, enemy, cs, log, flowCtx, enemies) => {
            const x = exX(hero);
            const kinds = getElementKinds(hero);
            hero.arrows = 0;
            hero.elementArrows = {};   // 先消耗再造成傷害，所以不觸發追擊
            const targets = (enemies || []).filter(e => e.hp > 0);   // 不排除飛翔；先取快照
            const dmg = cs.getEffectiveAtk(hero) + cs.getEffectiveCritBonus(hero);
            log(`🏹 [EX:萬象箭雨] 消耗全部箭矢與屬性箭，X=${x}，對全體射出 ${x} 輪 ${dmg} 點爆擊傷害！`);
            for (let i = 0; i < x; i++) {
                if (i > 0) cs.emitHold(200);
                targets.forEach(t => {
                    if (t.hp <= 0) return;
                    cs.applyDamageToTarget(t, dmg, log, null, null, { crit: true });
                    kinds.forEach(k => applyElementEffect(cs, k, t, log));   // 必定給予，不受閃避影響
                });
            }
        }
    },

    assaultMoves: {
        1: {
            name: '虹弓',
            scope: 'SINGLE_ENEMY',
            ranged: true,
            execute: (hero, enemy, cs, log, flowCtx, enemies) => {
                const dmg = cs.getEffectiveAtk(hero);
                log(`🌈 [虹弓] 射向 ${enemy.name}，造成 ${dmg} 點傷害`);
                const hits = new Set();
                shoot(cs, enemy, dmg, log, hits);
                procElementArrows(cs, hero, hits, log, enemies);   // 先追擊，再獲得新的屬性箭
                const key = pickRandomElementKey();
                const n = addElementArrow(hero, key, 2);
                log(`🌈 隨機獲得 ${ELEMENT_ARROWS[key].name} +${n}${n < 2 ? '（已達上限）' : ''}`);
            }
        },
        2: {
            name: '穿光',
            scope: 'SINGLE_ENEMY',
            ranged: true,
            execute: (hero, enemy, cs, log, flowCtx, enemies) => {
                const dmg = Math.round((cs.getEffectiveAtk(hero) + cs.getEffectiveCritBonus(hero)) * 1.5);
                log(`✨ [穿光] 射向 ${enemy.name}，造成 ${dmg} 點爆擊傷害 (1.5 倍)`);
                const hits = new Set();
                shoot(cs, enemy, dmg, log, hits, { crit: true });
                procElementArrows(cs, hero, hits, log, enemies);
            }
        }
    },
};