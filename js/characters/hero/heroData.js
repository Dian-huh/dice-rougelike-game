import { BASE_CHARACTER_FIELDS } from '../characterBaseFields.js';
import { ExSystem } from '../../systems/ExSystem.js';

export const HERO_DATA = {
    id: 'hero',
    name: '勇者',
    description: '均衡型角色，技能組完整涵蓋攻擊、防禦與聖痕流派，適合新手熟悉戰鬥系統。',
    ...BASE_CHARACTER_FIELDS,
    hp: 20, maxHp: 20,
    atk: 3,
    critBonus: 2,
    maxMana: 3,
    healRatio: 1,
    speedBonus: 0,
    atkCount: 1,
    armorMax: 3,
    hit: 0.5,
    exMax: 50,
    // 戰鬥面板用：回傳角色專屬的短標籤（面板最多顯示 3 個）
    getPanelTags() {
        return this.stigma > 0 ? [`聖痕 ${this.stigma}`] : [];
    },

    // 主動技能的名稱與說明（按鈕、hover 提示、狀態詳情共用）
    getActiveSkillInfo() {
        return { name: '指定骰點', desc: '指定下一次攻擊骰的點數 (1~6)。冷卻 3 回合' };
    },

    // 被動：每累計獲得 5 層聖痕 EX +2（累計獲得層數，聖痕被歸零也不影響；由 CombatSystem.addStigma 呼叫）
    onStigmaGained(n) {
        const after = Math.floor((this.stigmaGained || 0) / 5);
        const before = Math.floor(((this.stigmaGained || 0) - n) / 5);
        if (after > before) ExSystem.gain(this, (after - before) * 2);
    },

    // 🟢 新增：scope 標籤，供 BattleScene 判斷是否需要跳出目標選擇 UI
    //   SINGLE_ENEMY -> 需要指定敵方目標（若場上僅剩1隻敵人則自動選定，不用多點一次）
    //   ALL_ENEMIES  -> 對所有存活敵人各自結算（維持原本全體攻擊行為）
    //   SELF         -> 純自身效果，不需要任何目標選擇

    diceSkills: {
        // 技能1（原本用 hero.atk）
        1: {
            name: '普通攻擊',
            scope: 'SINGLE_ENEMY',
            attack: true,
            execute: (hero, enemy, combatSys, log) => {
                const atkVal = combatSys.getEffectiveAtk(hero);
                log(`⚔️ 觸發 [1:普通攻擊] 造成 ${atkVal} 基礎傷害並給予1層聖痕(現有聖痕: ${hero.stigma})`);
                combatSys.addStigma(hero, 1);
                combatSys.applyDamageToTarget(enemy, atkVal, log, null, null, { tags: ['聖痕'] });
            }
        },
        2: {
            name: '技能1',
            scope: 'SELF',
            execute: (hero, enemy, combatSys, log) => {
                hero.battleCritBonus += 1;   // 🟢 改為累加到戰鬥內臨時欄位
                hero.battleHealBonus += 1;   // 🟢 改為累加到戰鬥內臨時欄位
                hero.battleMaxManaBonus += 1;
                hero.battleManaBonus += 1;
                log(`✨ 觸發 [2:技能1] 爆擊增益+1 (現為${hero.critBonus + hero.battleCritBonus})，回復量比值+1 (現為${hero.healRatio + hero.battleHealBonus})，戰鬥內魔力上限+1 (現為${combatSys.getEffectiveMaxMana(hero)})`);
            }
        },
        3: {
            name: '爆擊攻擊',
            scope: 'SINGLE_ENEMY',
            attack: true,
            execute: (hero, enemy, combatSys, log) => {
                let critDmg = combatSys.getEffectiveAtk(hero) + combatSys.getEffectiveCritBonus(hero);
                let holyDmg = hero.stigma/2;
                combatSys.addStigma(hero, 1);
                log(`💥 觸發 [3:爆擊攻擊] 造成 ${critDmg} 點傷害並給予1層聖痕(現有聖痕: ${hero.stigma})`);
                combatSys.applyDamageToTarget(enemy, critDmg, log, null, null, { tags: ['聖痕'], crit: true });
            }
        },
        // 技能4（其餘 log 文字沿用 hero.critBonus+hero.battleCritBonus 的地方也建議一併換成 getEffectiveCritBonus，避免顯示與實際傷害對不上）
        4: {
            name: '技能2',
            scope: 'ALL_ENEMIES',
            attack: true,
            execute: (hero, enemy, combatSys, log, flowCtx, enemies) => {
                // ALL_ENEMIES 只呼叫一次：傷害先算一次，增益與聖痕整招只加一次
                const targets = combatSys.getHittableEnemies(enemies);
                if (targets.length === 0) return;
                const s2Dmg = combatSys.getEffectiveAtk(hero) + combatSys.getEffectiveCritBonus(hero);
                let anyVulnerable = false;
                log(`💥 觸發 [4:技能2] 對全體造成 ${s2Dmg} 點爆擊傷害！`);
                targets.forEach(en => {
                    if (en.hp <= 0) return;
                    const wasVulnerable = en.isVulnerable;
                    combatSys.applyDamageToTarget(en, s2Dmg, log, null, null, { tags: ['聖痕'], crit: true });
                    if (wasVulnerable || en.isVulnerable) anyVulnerable = true;
                });
                hero.battleCritBonus += 3;
                if (anyVulnerable) hero.battleCritBonus += 6;
                combatSys.addStigma(hero, 2);
                log(`賦予2層聖痕(現有聖痕: ${hero.stigma})`);
            }
                
        },
        5: {
            name: '閃避',
            scope: 'SELF',
            execute: (hero, enemy, combatSys, log) => {
                hero.dodgeCount += 1;
                log(`🌀 觸發 [5:閃避] 獲得 1 次閃避狀態！將完全免疫下 1 次攻擊傷害 (現有閃避: ${hero.dodgeCount} 次)`);
            }
        },
        // 技能6
        6: {
            name: '技能3',
            scope: 'SINGLE_ENEMY',
            attack: true,
            execute: (hero, enemy, combatSys, log) => {
                let s3Dmg = 3 + combatSys.getEffectiveCritBonus(hero) + hero.stigma;
                log(`🗡️ 觸發 [6:技能3] 造成 ${s3Dmg} 點傷害！聖光護體!!`);
                combatSys.applyDamageToTarget(enemy, s3Dmg, log, null, null, { tags: ['聖痕'], crit: true });
                combatSys.applyHealToHero(hero, 1 + hero.stigma, log);
                log(`聖光護體!獲得 ${hero.stigma} 點格擋`);
                hero.block += hero.stigma;
                if (hero.stigma >= 50) {
                    log(`信仰之力爆發!消耗一半聖痕(${Math.floor(hero.stigma/2)})，對敵人造成額外 ${Math.floor(hero.stigma/2)} 點傷害!`);
                    combatSys.applyDamageToTarget(enemy, Math.floor(hero.stigma/2), log, null, null, { tags: ['聖痕'] });
                }
            }
        }
    },
    exSkill: {
        name: '為女神獻上勝利的至高一擊',   // 暫名，可自行改
        desc: '對敵方全體造成 1.5 倍 (攻擊力+爆擊增益+聖痕層數) 點傷害 (AP 加成待 QTE 實作)',
        scope: 'ALL_ENEMIES',
        execute: (hero, enemy, combatSys, log, flowCtx, enemies) => {
            const extraAp = 0;   // TODO(QTE)：額外消耗全部 AP，每 1 點倍率 +0.5
            const mult = 1.5 + 0.5 * extraAp;
            const base = combatSys.getEffectiveAtk(hero) + combatSys.getEffectiveCritBonus(hero) + (hero.stigma || 0);
            const dmg = Math.round(base * mult);
            const targets = (enemies || []).filter(e => e.hp > 0);   // 不排除飛翔；先取快照，戰鬥中新召喚的不受影響
            log(`為女神獻上勝利的至高一擊!!! \n對全體造成 ${dmg} 點爆擊傷害！`);
            targets.forEach(en => {
                if (en.hp > 0) combatSys.applyDamageToTarget(en, dmg, log, null, null, { tags: ['聖痕'], crit: true });
            });
        }
    },
    
    // 破防追擊與 Switch 突襲專用招式：1＝一段追擊與 Switch，2＝二段追擊。聖痕被動（累計獲得層數給 EX）照常
    assaultMoves: {
        1: {
            name: '追光',
            scope: 'SINGLE_ENEMY',
            execute: (hero, enemy, combatSys, log) => {
                const dmg = combatSys.getEffectiveAtk(hero);
                log(`✨ [追光] 造成 ${dmg} 點傷害，給予2層聖痕`);
                combatSys.addStigma(hero, 2);
                combatSys.applyDamageToTarget(enemy, dmg, log, null, null, { tags: ['聖痕'] });
            }
        },
        2: {
            name: '逐闇',
            scope: 'SINGLE_ENEMY',
            execute: (hero, enemy, combatSys, log) => {
                const dmg = combatSys.getEffectiveAtk(hero) + combatSys.getEffectiveCritBonus(hero);
                const heal = hero.stigma || 0;
                log(`🌑 [逐闇] 造成 ${dmg} 點爆擊傷害${heal > 0 ? `，以 ${heal} 層聖痕為基礎回復我方全體` : ''}`);
                combatSys.applyDamageToTarget(enemy, dmg, log, null, null, { tags: ['聖痕'], crit: true });
                if (heal > 0) combatSys.getAliveParty().forEach(m => combatSys.applyHealTo(m, heal, log, hero));
            }
        }
    },
};