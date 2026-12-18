import { gameState, createTeam } from '../data/gameState.js';
import { createEnemyInstance, ENEMY_DATABASE } from '../data/enemyData.js';
import { getCharacterData, getCharacterDeck, getAllCharacterIds } from '../characters/characterRegistry.js';
import { DeckSystem } from './DeckSystem.js';
import { REWARD_CARD_POOL } from '../data/rewardPoolData.js';
import { CombatSystem } from './CombatSystem.js';
import { MoveRunner, MOVE_HANDLERS } from './MoveRunner.js';
import { AttackFlowSystem } from './AttackFlowSystem.js';
import { BattleFlowSystem } from './BattleFlowSystem.js';
import { SaveSystem } from './SaveSystem.js';
import { ShopSystem } from './ShopSystem.js';
import { FLAGS } from '../config/flags.js';

// ============================================================
// 🧪 Step 0：招式新舊對照測試工具（固定隨機種子）
// ============================================================
const MOVE_SNAP_PREFIX = 'dice_move_snapshot_';

function mulberry32(a) {
    return function () {
        a |= 0; a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}
function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
}

// 同時固定三種隨機來源，離開時一定還原
function withSeed(seedStr, fn) {
    const rng = mulberry32(hashStr(seedStr));
    const orig = {
        random: Math.random,
        between: Phaser.Math.Between,
        getRandom: Phaser.Utils.Array.GetRandom
    };
    Math.random = rng;
    Phaser.Math.Between = (min, max) => Math.floor(rng() * (max - min + 1)) + min;
    Phaser.Utils.Array.GetRandom = (arr, start = 0, len) => {
        if (!arr || arr.length === 0) return null;
        const l = len === undefined ? arr.length - start : len;
        return arr[start + Math.floor(rng() * l)];
    };
    try { return fn(); }
    finally {
        Math.random = orig.random;
        Phaser.Math.Between = orig.between;
        Phaser.Utils.Array.GetRandom = orig.getRandom;
    }
}

function cloneIntent(it) {
    const c = { ...it };
    if (it.statusEffect) c.statusEffect = { ...it.statusEffect };
    if (Array.isArray(it.summonIds)) c.summonIds = [...it.summonIds];
    return c;
}

// 依「狀態描述」建立攻擊者：探測意圖與實際執行共用，確保兩邊狀態一致
function buildAttacker(enemyId, tier, state) {
    const inst = createEnemyInstance(enemyId, tier);
    CombatSystem.setActiveEnemies([inst]);   // 部分 onPhaseTransition 會讀
    if (state.phase > 1) {
        inst.phase = state.phase;
        if (typeof inst.onPhaseTransition === 'function') inst.onPhaseTransition(state.phase, () => {});
    }
    Object.assign(inst, state.flags);
    inst.isBreak = state.brk;
    if (state.brk) inst._intentLockedInBreak = true;
    inst.ct = state.ct;
    return inst;
}

const VARIANTS = ['base', 'alt'];   // alt：反向分支（玩家沒錢/沒流血/沒護甲受擊；攻擊者受傷）

function caseKey(c, tier, variant = 'base') {
    return `${c.enemyId}|${c.intent.id}|${c.intent.desc}|t${tier}${variant === 'base' ? '' : '|' + variant}`;
}

function makeTestHero() {
    const d = getCharacterData('hero');
    const h = JSON.parse(JSON.stringify(d));
    gameState._restoreFunctionFields(h, d);
    Object.assign(h, { hp: 60, maxHp: 60, gold: 100, bleedStacks: 2, armorHits: 1, stigma: 0 });
    return h;
}

function makeTestParty(n = 1) {
    return Array.from({ length: n }, () => makeTestHero());
}

const SNAP_FIELDS = ['id', 'hp', 'maxHp', 'block', 'ct', 'od', 'maxOd', 'isOD', 'isBreak', 'isFlying',
    'dodgeCount', 'bleedStacks', 'poisonTurns', 'gold', 'stolenGold', 'isVulnerable', 'armorHits',
    'atk', 'critBonus', 'critChance', 'speedBonus', 'phase', 'chargeTurns', 'heroicTurns', 'rageTurns',
    'nextDamageBonus', 'forceSpecialNext', 'forceSacrificeNext', 'pendingDelayedHeal',
    'pendingLightningRecall', 'awakenPending', 'forceSlayerNext', 'escaped', 'stigma', 'ap'];

function snapEntity(e) {
    const o = {};
    SNAP_FIELDS.forEach(k => { if (e[k] !== undefined) o[k] = e[k]; });
    o.fx = (e.activeEffects || []).map(x => ({ ...x }));
    return o;
}

function discoverCases(enemyId, extraFlagSets = []) {
    const probe = createEnemyInstance(enemyId, 0);
    const phases = (probe.phaseThresholds && probe.phaseThresholds.length) ? [1, 2] : [1];
    const flagSets = [{}, { forceSpecialNext: true }, { forceSacrificeNext: true },
        { pendingDelayedHeal: true }, { pendingLightningRecall: true },
        { forceSlayerNext: true }, { isFlying: true }];
    const maxCt = Math.max(probe.maxCt || 0, 4);
    const found = new Map();

    CombatSystem.setActiveParty([]);
    // tag 空字串 = 第一輪（種子字串與舊版完全相同，既有案例的狀態不變）；第二輪只補「新發現」的招式
    const sweep = (sets, tag) => phases.forEach(phase => [false, true].forEach(brk => {
        sets.forEach((flags, fi) => {
            for (let ct = 0; ct <= maxCt; ct++) {
                const state = { phase, brk, flags, ct };
                for (let k = 0; k < 8; k++) {
                    withSeed(`probe|${tag}${enemyId}|${phase}|${brk}|${fi}|${ct}|${k}`, () => {
                        try {
                            const e = buildAttacker(enemyId, 0, state);
                            const it = e.getIntent(1, 3, e);
                            if (!it || !it.id) return;
                            const key = `${it.id}|${it.desc}`;
                            if (!found.has(key)) found.set(key, { enemyId, state, intent: cloneIntent(it) });
                        } catch (err) { /* 該狀態不合法，略過 */ }
                    });
                }
            }
        });
    }));
    sweep(flagSets, '');
    sweep([{ block: 6 }], 'b|');   // 盾擊等「格擋夠才出現」的招式
    sweep([{ isOD: true }], 'o|');   // OD 狂暴才會出現的招式（黑龍威壓）
    if (extraFlagSets.length > 0) sweep(extraFlagSets, 'x|');
    return [...found.values()];
}

function runCase(c, tier, variant = 'base') {
    const key = caseKey(c, tier, variant);
    const prev = { party: CombatSystem._activeParty, enemies: CombatSystem._activeEnemies, log: CombatSystem._battleLog };
    const logs = [];
    const log = (m) => logs.push(String(m));
    const result = withSeed(`run|${key}`, () => {
        CombatSystem.setActiveParty([]);
        CombatSystem.setBattleLog(log);
        const attacker = buildAttacker(c.enemyId, tier, c.state);
        const allies = ['goblin', 'undead'].map(id => createEnemyInstance(id, tier));
        allies[0].hp = Math.max(1, Math.ceil(allies[0].maxHp / 2));
        const enemies = [attacker, ...allies];
        const hero = makeTestHero();
        if (variant === 'alt') {
            Object.assign(hero, { gold: 10, bleedStacks: 0, armorHits: 0 });
            attacker.hp = Math.max(1, Math.ceil(attacker.maxHp / 3));
        }
        CombatSystem.setActiveParty([hero]);
        CombatSystem.setActiveEnemies(enemies);
        let err = null;
        try {
            const intent = cloneIntent(c.intent);
            attacker.executeAction(attacker, intent, hero, CombatSystem, log, enemies);
        } catch (e) { err = String((e && e.message) || e); }
        return { err, log: logs, hero: snapEntity(hero), enemies: enemies.map(snapEntity) };
    });
    CombatSystem._activeParty = prev.party;
    CombatSystem._activeEnemies = prev.enemies;
    CombatSystem._battleLog = prev.log;
    return [key, result];
}

function runAll(cases) {
    const out = {};
    cases.forEach(c => [0, 1, 2].forEach(t => VARIANTS.forEach(v => {
        const [k, r] = runCase(c, t, v);
        out[k] = r;
    })));
    return out;
}

function diffSnapshots(a, b) {
    const diffs = [];
    new Set([...Object.keys(a), ...Object.keys(b)]).forEach(key => {
        const x = a[key], y = b[key];
        if (!x || !y) { diffs.push({ key, what: x ? '只存在於 A' : '只存在於 B' }); return; }
        if (JSON.stringify(x) === JSON.stringify(y)) return;
        const what = [];
        if (x.err !== y.err) what.push(`err: ${x.err} → ${y.err}`);
        const fieldDiff = (label, p, q) => new Set([...Object.keys(p), ...Object.keys(q)]).forEach(f => {
            if (JSON.stringify(p[f]) !== JSON.stringify(q[f])) what.push(`${label}.${f}: ${JSON.stringify(p[f])} → ${JSON.stringify(q[f])}`);
        });
        fieldDiff('hero', x.hero, y.hero);
        const n = Math.max(x.enemies.length, y.enemies.length);
        for (let i = 0; i < n; i++) fieldDiff(`enemy[${i}]`, x.enemies[i] || {}, y.enemies[i] || {});
        if (JSON.stringify(x.log) !== JSON.stringify(y.log)) {
            const i = x.log.findIndex((l, idx) => l !== y.log[idx]);
            const idx = i === -1 ? Math.min(x.log.length, y.log.length) : i;
            what.push(`log[${idx}]: "${x.log[idx]}" → "${y.log[idx]}"`);
        }
        diffs.push({ key, what: what.join(' ; ') });
    });
    return diffs;
}



// ============================================================
// 🧪 S5-c：整場戰鬥對照（無 UI、不打牌、固定種子）
//   只驅動 BattleFlowSystem + AttackFlowSystem + 敵人 AI，用來抓行動流程的退步。
//   成員速度加成 +100 → 玩家方必定最快：沒有平手、沒有比玩家快的敵人，
//   這樣舊流程與新時間軸的行動順序與 RNG 消耗順序相同，可以逐字比對。
//   不涵蓋：卡片、主動技能、重骰、目標選擇（一律選第一個候選）。
// ============================================================
const BATTLE_SNAP_PREFIX = 'dice_battle_snapshot_';
const BATTLE_MAX_TURNS = 40;
const BATTLE_LOG_CAP = 600;

// 單人案例：可跨版本比對（S5 前後）
const BATTLE_CASES = [
    { id: 'forest_hero',       party: ['hero'],      enemies: ['goblin', 'goblin_shaman', 'goblin_scout'] },
    { id: 'forest_berserker',  party: ['swordsman'], enemies: ['goblin_berserker', 'goblin'] },
    { id: 'bandit',            party: ['hero'],      enemies: ['bandit', 'wanted_criminal'] },
    { id: 'boundary_four',     party: ['swordsman'], enemies: ['shield_guardian', 'sword_guardian', 'staff_guardian', 'crossbow_guardian'] },
    { id: 'deadcity',          party: ['hero'],      enemies: ['undead', 'skeleton', 'ghost_small'] },
    { id: 'boss_dragon',       party: ['hero'],      enemies: ['black_dragon'] },
    { id: 'boss_knight',       party: ['swordsman'], enemies: ['corpse_knight'] },
    { id: 'ranger_forest',        party: ['ranger'], enemies: ['goblin', 'goblin_shaman', 'goblin_scout'] },
    { id: 'ranger_bandit',        party: ['ranger'], enemies: ['bandit', 'wanted_criminal'] },
    { id: 'ranger_boss_boundary', party: ['ranger'], enemies: ['boundary_guardian'] },
    { id: 'ranger_boss_dragon',   party: ['ranger'], enemies: ['black_dragon'] },
    // 打到才給效果：成員開局帶大量閃避，敵人的附帶效果（流血、暈眩、破防…）不應生效
    { id: 'gate_forest',          party: ['hero'], dodgeCount: 80, enemies: ['goblin_scout', 'goblin_berserker'] },
    { id: 'gate_boundary_four',   party: ['hero'], dodgeCount: 80, enemies: ['shield_guardian', 'sword_guardian', 'staff_guardian', 'crossbow_guardian'] },
    { id: 'gate_boundary_boss',   party: ['hero'], dodgeCount: 80, enemies: ['boundary_guardian'] },
    { id: 'gate_deadcity',        party: ['hero'], dodgeCount: 80, enemies: ['undead', 'corpse_knight'] },
];

// 多人案例：只能拿 S5 之後的版本當基準（舊流程不支援多人）
const BATTLE_CASES_MULTI = [
    { id: 'multi_forest',   party: ['hero', 'swordsman'], enemies: ['goblin', 'goblin_shaman', 'goblin_scout'] },
    { id: 'multi_boundary', party: ['hero', 'swordsman'], enemies: ['shield_guardian', 'sword_guardian', 'staff_guardian', 'crossbow_guardian'] },
    { id: 'multi_boss',     party: ['hero', 'swordsman'], enemies: ['corpse_knight'] },
    { id: 'multi3_forest',         party: ['hero', 'ranger', 'swordsman'], enemies: ['goblin', 'goblin_shaman', 'goblin_scout'] },
    { id: 'multi_ranger_boss',     party: ['ranger', 'swordsman'], enemies: ['corpse_knight'] },
    { id: 'multi_ranger_boundary', party: ['hero', 'ranger'], enemies: ['shield_guardian', 'sword_guardian', 'staff_guardian', 'crossbow_guardian'] },
];

const BATTLE_CASES_HIT = [
    { id: 'hit_ranger_forest',    party: ['ranger'], hit: 0.7,  enemies: ['goblin', 'goblin_shaman', 'goblin_scout'] },
    { id: 'hit_ranger_dragon',    party: ['ranger'], hit: 0.7,  enemies: ['black_dragon'] },
    { id: 'hit_ranger_boundary',  party: ['ranger'], hit: 0.5,  enemies: ['shield_guardian', 'sword_guardian', 'staff_guardian', 'crossbow_guardian'] },
    { id: 'hit_swordsman_forest', party: ['swordsman'], hit: 0.25, enemies: ['goblin', 'goblin_shaman', 'goblin_scout'] },
    { id: 'hit_multi3',           party: ['hero', 'ranger', 'swordsman'], hit: 0.6, enemies: ['goblin', 'goblin_shaman', 'goblin_scout'] }
];

const BATTLE_CASES_FOLLOWUP = [
    { id: 'followup_forest',      party: ['hero', 'swordsman'],           followup: 'always', enemies: ['goblin', 'goblin_shaman', 'goblin_scout'] },
    { id: 'followup_boundary',    party: ['hero', 'ranger', 'swordsman'], followup: 'always', enemies: ['shield_guardian', 'sword_guardian', 'staff_guardian', 'crossbow_guardian'] },
    { id: 'followup_boss_dragon', party: ['swordsman'],                   followup: 'always', enemies: ['black_dragon'] },
];

// 彈反案例組：parry 預設 'never'（與舊基準零差異）；'always' 只驗證無例外且不卡住
const BATTLE_CASES_PARRY_NEVER = [
    { id: 'parry_never_boundary_boss',  baselineId: 'ranger_boss_boundary', parry: 'never', party: ['ranger'],            enemies: ['boundary_guardian'] },
    { id: 'parry_never_boss_knight',    baselineId: 'boss_knight',           parry: 'never', party: ['swordsman'],         enemies: ['corpse_knight'] },
    { id: 'parry_never_boundary_four',  baselineId: 'boundary_four',          parry: 'never', party: ['swordsman'],         enemies: ['shield_guardian', 'sword_guardian', 'staff_guardian', 'crossbow_guardian'] },
    { id: 'parry_never_multi_knight',   baselineId: 'multi_boss',             parry: 'never', party: ['hero', 'swordsman'], enemies: ['corpse_knight'] },
    { id: 'parry_never_multi_boundary', baselineId: 'multi_ranger_boundary',  parry: 'never', party: ['hero', 'ranger'],    enemies: ['shield_guardian', 'sword_guardian', 'staff_guardian', 'crossbow_guardian'] },
];

const BATTLE_CASES_PARRY_ALWAYS = [
    { id: 'parry_always_boundary_boss',  party: ['ranger'],            parry: 'always', enemies: ['boundary_guardian'] },
    { id: 'parry_always_boss_knight',    party: ['swordsman'],         parry: 'always', enemies: ['corpse_knight'] },
    { id: 'parry_always_boundary_four',  party: ['swordsman'],         parry: 'always', enemies: ['shield_guardian', 'sword_guardian', 'staff_guardian', 'crossbow_guardian'] },
    { id: 'parry_always_multi_knight',   party: ['hero', 'swordsman'], parry: 'always', enemies: ['corpse_knight'] },
    { id: 'parry_always_multi_boundary', party: ['hero', 'ranger'],    parry: 'always', enemies: ['shield_guardian', 'sword_guardian', 'staff_guardian', 'crossbow_guardian'] },
];

const BATTLE_CASES_PARRY_SWITCH_ALWAYS = [
    { id: 'parry_switch_always_boundary_boss', party: ['hero', 'ranger'],    parry: 'always', switch: 'always', enemies: ['boundary_guardian'] },
    { id: 'parry_switch_always_boss_knight',  party: ['hero', 'swordsman'], parry: 'always', switch: 'always', enemies: ['corpse_knight'] },
];

const BATTLE_CASES_PARRY = [...BATTLE_CASES_PARRY_NEVER, ...BATTLE_CASES_PARRY_ALWAYS];

function snapBattleEntity(e) {
    const o = snapEntity(e);
    ['swordIntent', 'stance', 'insightStacks', 'arrows', 'elementArrows', 'thunderSpearMark','ap'].forEach(k => {
        if (e[k] === undefined) return;
        o[k] = (typeof e[k] === 'object') ? JSON.parse(JSON.stringify(e[k])) : e[k];
    });
    return o;
}

function runBattleCase(c) {
    const key = `battle|${c.baselineId || c.id}`;
    const prev = {
        party: CombatSystem._activeParty, enemies: CombatSystem._activeEnemies, log: CombatSystem._battleLog,
        team: CombatSystem._activeTeam, roster: CombatSystem._roster, handler: CombatSystem._memberDeathHandler,
        acting: CombatSystem._actingMember
    };
    const logs = [];
    const push = (m, sender, right) => logs.push(right ? `${m} ｜ ${right}` : String(m));

    try {
        return withSeed(key, () => {
            const members = c.party.map(id => {
                const d = getCharacterData(id);
                const m = JSON.parse(JSON.stringify(d));
                gameState._restoreFunctionFields(m, d);
                Object.assign(m, { hp: 300, maxHp: 300, atk: 8, speedBonus: 100, hit: c.hit ?? 1, gold: 100 });
                if (c.dodgeCount) m.dodgeCount = c.dodgeCount;   // 案例可指定開局閃避次數（驗證「打到才給效果」）
                return m;
            });
            const team = createTeam({ gold: 100 });
            const enemies = c.enemies.map(id => createEnemyInstance(id, c.tier || 0)).filter(Boolean);

            CombatSystem.setActiveParty(members);
            CombatSystem.setActiveTeam(team);
            CombatSystem.setActiveEnemies(enemies);
            CombatSystem.setBattleLog(push);
            CombatSystem.setMemberDeathHandler(() => {});

            const deckSys = new DeckSystem([]);   // 不打牌：空牌組
            const ctx = { hero: members[0], party: members, team, enemies, playerSpeedDice: 0, lastActionDice: null, log: push };

            let turn = 0, outcome = 'timeout', err = null;
            try {
                while (turn < BATTLE_MAX_TURNS) {
                    turn += 1;
                    BattleFlowSystem.initializeTurn(members, enemies, turn, deckSys, ctx, (m, s) => push(m, s));
                    let step = AttackFlowSystem.begin(ctx);
                    let guard = 0;
                    while (step.type !== 'DONE') {
                        if (++guard > 500) throw new Error('攻擊流程超過 500 步，疑似無限迴圈');
                        if (step.type === 'NEED_TARGET') step = AttackFlowSystem.resume(ctx, { target: step.candidates[0] });
                        else if (step.type === 'NEED_REROLL_CONFIRM') step = AttackFlowSystem.resume(ctx, { reroll: false });
                        else if (step.type === 'ACTION_UPDATE') { CombatSystem.reapPartyDeaths(); step = AttackFlowSystem.resume(ctx); }
                        else if (step.type === 'WAIT_DELAY') step = AttackFlowSystem.resume(ctx);
                        else if (step.type === 'NEED_FOLLOWUP') {
                            step = AttackFlowSystem.resume(ctx, c.followup === 'always'
                                ? { follower: step.candidates[0], target: step.targets[0] } : { skip: true });
                        }
                        else if (step.type === 'NEED_PARRY') step = AttackFlowSystem.resume(ctx, { parried: (c.parry ?? 'never') === 'always' });
                        else if (step.type === 'NEED_SWITCH') step = AttackFlowSystem.resume(ctx, c.switch === 'always' ? { follower: step.candidates[0], target: step.target } : { skip: true });
                        else throw new Error(`未知的 step 類型: ${step.type}`);
                    }
                    CombatSystem.reapPartyDeaths();
                    const st = BattleFlowSystem.checkBattleStatus(members, enemies);
                    if (st.status !== 'ongoing') { outcome = st.status; break; }
                }
            } catch (e) { err = String((e && e.message) || e); }

            return {
                err, outcome, turns: turn,
                party: members.map(snapBattleEntity),
                enemies: enemies.map(snapBattleEntity),
                logLen: logs.length,
                log: logs.slice(0, BATTLE_LOG_CAP)
            };
        });
    } finally {
        CombatSystem._activeParty = prev.party;
        CombatSystem._activeEnemies = prev.enemies;
        CombatSystem._battleLog = prev.log;
        CombatSystem._activeTeam = prev.team;
        CombatSystem._roster = prev.roster;
        CombatSystem._memberDeathHandler = prev.handler;
        CombatSystem._actingMember = prev.acting;
    }
}

function diffBattle(a, b) {
    const diffs = [];
    const fieldDiff = (label, p, q, what) => new Set([...Object.keys(p), ...Object.keys(q)]).forEach(f => {
        if (JSON.stringify(p[f]) !== JSON.stringify(q[f])) what.push(`${label}.${f}: ${JSON.stringify(p[f])} → ${JSON.stringify(q[f])}`);
    });
    new Set([...Object.keys(a), ...Object.keys(b)]).forEach(key => {
        const x = a[key], y = b[key];
        if (!x || !y) { diffs.push({ key, what: x ? '只存在於 A' : '只存在於 B' }); return; }
        if (JSON.stringify(x) === JSON.stringify(y)) return;
        const what = [];
        ['err', 'outcome', 'turns', 'logLen'].forEach(f => { if (x[f] !== y[f]) what.push(`${f}: ${x[f]} → ${y[f]}`); });
        ['party', 'enemies'].forEach(f => {
            const n = Math.max(x[f].length, y[f].length);
            for (let i = 0; i < n; i++) fieldDiff(`${f}[${i}]`, x[f][i] || {}, y[f][i] || {}, what);
        });
        const i = x.log.findIndex((l, idx) => l !== y.log[idx]);
        if (i !== -1 || x.log.length !== y.log.length) {
            const idx = i === -1 ? Math.min(x.log.length, y.log.length) : i;
            what.push(`log[${idx}]: "${x.log[idx]}" → "${y.log[idx]}"`);
        }
        diffs.push({ key, what: what.join(' ; ') });
    });
    return diffs;
}


export const DebugSystem = {
    forceStepwise: false,
    parryWindowMs: 0,   // 設成 3000 可拉長窗口方便手動測試；0＝用招式自己的值
    profileUI: false,
    _game: null,
    init(game) { this._game = game; },

    listEnemies() {
        console.log('可用敵人 id：', Object.keys(ENEMY_DATABASE));
    },

       // 🧪 冒煙測試：每隻敵人的每個可到達招式，在 tier 0/2 各實際執行一次
    // 判定失敗：getIntent 缺 id/desc、招式沒有 effects/run、執行丟例外、執行期間出現 console.error
    checkEnemies() {
        let bad = 0, runs = 0;
        const origErr = console.error;
        const captured = [];
        console.error = (...a) => { captured.push(a.map(String).join(' ')); };
        try {
            Object.keys(ENEMY_DATABASE).forEach(id => {
                try {
                    discoverCases(id).forEach(c => {
                        if (!c.intent.id || !c.intent.desc) throw new Error(`意圖缺欄位: ${JSON.stringify(c.intent)}`);
                        if (!Array.isArray(c.intent.effects) && typeof c.intent.run !== 'function') {
                            throw new Error(`招式 ${c.intent.id} 沒有 effects/run`);
                        }
                        [0, 2].forEach(t => {
                            captured.length = 0;
                            const [key, r] = runCase(c, t, 'base');
                            runs += 1;
                            if (r.err || captured.length) {
                                bad++;
                                origErr(`❌ ${key}`, r.err || captured[0]);
                            }
                        });
                    });
                } catch (err) { bad++; origErr(`❌ ${id}`, err); }
            });
        } finally {
            console.error = origErr;
        }
        console.log(bad === 0
            ? `✅ ${Object.keys(ENEMY_DATABASE).length} 隻敵人、${runs} 次招式執行檢查通過`
            : `⚠️ ${bad} 個問題`);
        return bad === 0;
    },

    listCharacters() {
        console.log('可用角色 id：', getAllCharacterIds());
    },

    // 🟢 查詢獎池卡與各角色起始牌組
    listCards() {
        const cardsById = new Map();
        REWARD_CARD_POOL.forEach(card => cardsById.set(card.id, { card, source: 'reward' }));
        getAllCharacterIds().forEach(characterId => {
            (getCharacterDeck(characterId) || []).forEach(card => {
                if (!cardsById.has(card.id)) {
                    cardsById.set(card.id, { card, source: `starter:${characterId}` });
                }
            });
        });
        console.table([...cardsById.values()].map(({ card, source }) => ({
            id: card.id, name: card.name, theme: card.theme || '(base)', cost: card.cost,
            implemented: card.implemented !== false, source
        })));
    },

    /**
     * 啟動測試戰鬥
     */
    startTestBattle(opts = {}) {
        if (!this._game) { console.error('⚠️ DebugSystem 尚未初始化'); return; }

        const partyIds = (opts.party && opts.party.length > 0) ? opts.party : [opts.characterId || 'hero'];
        const characterId = partyIds[0];
        const enemyIds = opts.enemies && opts.enemies.length > 0 ? opts.enemies : ['goblin'];

        const charData = getCharacterData(characterId);
        const charDeck = getCharacterDeck(characterId);
        if (!charData || !charDeck) {
            console.error(`⚠️ 找不到角色 id=${characterId}，可用角色:`, getAllCharacterIds());
            return;
        }
        if (partyIds.some(id => !getCharacterData(id)) || new Set(partyIds).size !== partyIds.length) {
            console.error('⚠️ party 內有不存在或重複的角色 id，可用角色:', getAllCharacterIds());
            return;
        }

        const hero = JSON.parse(JSON.stringify(charData));
        gameState._restoreFunctionFields(hero, charData);

        if (opts.maxHp != null) hero.maxHp = opts.maxHp;
        hero.hp = opts.hp != null ? opts.hp : hero.maxHp;
        if (opts.maxMana != null) hero.maxMana = opts.maxMana;
        if (opts.atk != null) hero.atk = opts.atk;
        if (opts.critBonus != null) hero.critBonus = opts.critBonus;
        if (opts.speedBonus != null) hero.speedBonus = opts.speedBonus;
        if (opts.atkCount != null) hero.atkCount = opts.atkCount;
        if (opts.armorMax != null) hero.armorMax = opts.armorMax;
        if (opts.hit != null) hero.hit = opts.hit;

        const deckSys = new DeckSystem(partyIds.flatMap(id => getCharacterDeck(id)));
        const members = [hero, ...partyIds.slice(1).map(id => {
            const d = getCharacterData(id);
            const m = JSON.parse(JSON.stringify(d));
            gameState._restoreFunctionFields(m, d);
            return m;
        })];

        const enemies = enemyIds
            .map(id => {
                const inst = createEnemyInstance(id, opts.scaleTier || 0);
                if (!inst) console.warn(`⚠️ 找不到敵人 id=${id}，已略過`);
                return inst;
            })
            .filter(Boolean);

        if (enemies.length === 0) {
            console.error('⚠️ 沒有任何有效敵人，測試關卡取消');
            return;
        }

        gameState.team = null;
        gameState.hero = hero;
        if (opts.gold != null) gameState.team.gold = opts.gold;
        if (opts.mana != null) gameState.team.mana = opts.mana;
        if (opts.deckCapacity != null) gameState.team.deckCapacity = opts.deckCapacity;
        gameState.setParty(members);
        if (Array.isArray(opts.effects)) gameState.team.activeEffects.push(...opts.effects.map(e => ({ ...e })));
        gameState.deckSys = deckSys;

        // 🟢 修正：game.scene.start() 不會自動停掉其他場景，
        // 需要明確 stop 掉 MapScene / 舊的 BattleScene，避免底下畫面殘留、按鈕仍可互動
        ['MapScene', 'BattleScene'].forEach(key => {
            const sc = this._game.scene.getScene(key);
            if (sc && sc.scene.isActive()) {
                this._game.scene.stop(key);
            }
        });

        this._game.scene.start('BattleScene', {
            hero,
            party: members,
            deckSys,
            node: { type: 'BATTLE' },
            __debugOverride: { enemies }
        });

        console.log(`🧪 測試關卡啟動：角色[${characterId}] 敵人[${enemyIds.join(', ')}]`, hero);
    },

    // 🧪 讓指定位置的成員立刻倒下（測試死亡流程：卡片移出、隊長換手、戰後離隊、全滅）
    killMember(index = 1) {
        const m = gameState.party[index];
        if (!m) { console.error('⚠️ 沒有這位成員，目前隊伍:', gameState.party.map(x => x.id)); return; }
        m.hp = 0;
        const scene = this._game.scene.getScene('BattleScene');
        if (scene && scene.scene.isActive()) {
            scene.checkBattleEnd();
            scene.renderHandUI();
            scene.updateUI();
        } else {
            CombatSystem.reapPartyDeaths();
        }
    },

    // 🟢 新增：獲得指定卡片，用來測試新卡效果
    // opts.count：張數（預設1）
    giveCard(cardId, opts = {}) {
        let cardDef = REWARD_CARD_POOL.find(c => c.id === cardId);
        let starterOwnerId = null;
        if (!cardDef) {
            for (const characterId of getAllCharacterIds()) {
                const starterDef = (getCharacterDeck(characterId) || []).find(c => c.id === cardId);
                if (starterDef) {
                    cardDef = starterDef;
                    starterOwnerId = characterId;
                    break;
                }
            }
        }
        if (!cardDef) {
            console.error(`⚠️ 找不到卡片 id=${cardId}，可用 DEBUG.listCards() 查詢`);
            return;
        }

        const count = opts.count || 1;
        const battleScene = this._game.scene.getScene('BattleScene');
        const isBattleRunning = battleScene && battleScene.scene.isActive();
        const currentParty = isBattleRunning ? battleScene.party : gameState.party;
        const starterOwnerInParty = starterOwnerId && currentParty.some(member => member.id === starterOwnerId)
            ? starterOwnerId
            : null;
        const ownerId = opts.ownerId || starterOwnerInParty || (isBattleRunning ? battleScene.hero.id : (gameState.hero && gameState.hero.id)) || null;
        const targetDeckSys = isBattleRunning ? battleScene.deckSys : gameState.deckSys;

        if (!targetDeckSys) {
            console.error('⚠️ 目前沒有可用的牌組（未在戰鬥中，也沒有 gameState.deckSys），請先 DEBUG.startTestBattle(...)');
            return;
        }

        for (let i = 0; i < count; i++) {
            const newCard = starterOwnerId
                ? { ...cardDef, ownerId }
                : DeckSystem.instantiateCardDef(cardDef, ownerId);
            targetDeckSys.originalDeck.push(newCard);
            if (isBattleRunning) {
                targetDeckSys.hand.push(newCard); // 🟢 戰鬥中直接塞進手牌，立刻可打
            }
        }

        if (isBattleRunning) {
            battleScene.renderHandUI();
            battleScene.updateUI();
        }

        console.log(`🧪 已獲得卡片 [${cardDef.name}] x${count}${isBattleRunning ? '（已直接放入手牌）' : '（已加入牌組收藏，下次抽牌可能抽到）'}`);
    },

    // 🟢 直接跳到「指定區域作為本輪壓軸」：用來測 regionBoss 與通關流程（需先進入地圖畫面）
    jumpToFinalRegion(regionId = 'region_deadcity') {
        if (!gameState.hero) { console.error('⚠️ 請先開始一局遊戲（進入地圖後再呼叫）'); return; }
        gameState.regionsCompleted = gameState.regionsPerRun - 1;
        gameState.pendingRegionChoices = null;
        gameState.chooseRegion(regionId);
        const mapScene = this._game.scene.getScene('MapScene');
        if (mapScene && mapScene.scene.isActive()) mapScene.scene.restart();
        console.log(`🧪 已跳到壓軸區域 [${regionId}]（regionsCompleted=${gameState.regionsCompleted}，敵人為最高成長等級）`);
    },

        /**
     * 招式對照測試
     *  DEBUG.compareMoves({ save: 'baseline' })        存基準快照到 localStorage
     *  DEBUG.compareMoves({ against: 'baseline' })     與已存快照比對
     *  DEBUG.compareMoves({ legacyVsNew: true })       同一份程式，比對「新路徑」vs「移除 effects/run 的舊路徑」
     *  選項 enemyId：只測單一敵人
     * 每次執行都會先做種子自洽檢查（同一批案例跑兩次必須完全相同）
     */
    compareMoves(opts = {}) {
        const ids = opts.enemyId ? [opts.enemyId] : Object.keys(ENEMY_DATABASE);
        const cases = [];
        const coverage = {};
        ids.forEach(id => {
            if (!ENEMY_DATABASE[id]) { console.error(`⚠️ 找不到敵人 ${id}`); return; }
            const cs = discoverCases(id);
            coverage[id] = cs.map(c => c.intent.id).filter((v, i, a) => a.indexOf(v) === i).sort().join(', ');
            cases.push(...cs);
        });
        console.log(`🧪 探測到 ${cases.length} 個招式案例（×3 個 scaleTier = ${cases.length * 3} 次執行）`);
        console.table(coverage);

        const migrated = cases.filter(c => c.intent.effects || c.intent.run).map(c => `${c.enemyId}:${c.intent.id}`);
        console.log(`🔀 其中 ${migrated.length} 個案例走 MoveRunner 新路徑`);
        if (migrated.length) console.log(migrated.join(', '));

        const passA = runAll(cases);
        const passB = runAll(cases);
        const self = diffSnapshots(passA, passB);
        if (self.length > 0) {
            console.error(`❌ 種子自洽失敗：同一批案例兩次結果不同（${self.length} 筆），隨機來源沒被完全固定`);
            console.table(self);
            return { ok: false, selfCheck: self };
        }
        console.log('✅ 種子自洽：兩次執行結果完全一致');

        const errs = Object.entries(passA).filter(([, r]) => r.err).map(([k, r]) => ({ key: k, err: r.err }));
        if (errs.length) { console.warn(`⚠️ ${errs.length} 筆執行時丟出例外（基準中保留）`); console.table(errs); }

        if (opts.save) {
            try {
                localStorage.setItem(MOVE_SNAP_PREFIX + opts.save, JSON.stringify(passA));
                console.log(`💾 已存快照 [${opts.save}]（${Object.keys(passA).length} 筆）`);
            } catch (e) { console.error('⚠️ 存入 localStorage 失敗（可能超過容量）：', e); }
        }

        let other = null, label = '', missingCount = 0;
        if (opts.against) {
            const raw = localStorage.getItem(MOVE_SNAP_PREFIX + opts.against);
            if (!raw) { console.error(`⚠️ 找不到快照 [${opts.against}]`); return { ok: false }; }
            const full = JSON.parse(raw);
            other = opts.enemyId
                ? Object.fromEntries(Object.entries(full).filter(([k]) => k.startsWith(opts.enemyId + '|')))
                : { ...full };
            label = `快照 [${opts.against}]`;

            // 基準沒有的新案例：growBaseline 以「舊路徑」結果補入（須在舊分支刪除前做）
            const missing = [];
            cases.forEach(c => [0, 1, 2].forEach(t => VARIANTS.forEach(v => {
                if (!other[caseKey(c, t, v)]) missing.push([c, t, v]);
            })));
            if (missing.length) {
                missingCount = missing.length;
                console.warn(`ℹ️ 基準缺 ${missing.length} 筆新案例，尚未比對；確認新招式行為正確後，用 save: 'baseline' 重建基準`);
            }
        }
        if (other) {
            const diffs = diffSnapshots(passA, other).filter(d => d.what !== '只存在於 A');
            if (diffs.length === 0) console.log(`✅ 與${label}比對：零差異（${Object.keys(passA).length} 筆${missingCount ? `，其中 ${missingCount} 筆基準缺漏未比對` : ''}）`);
            else { console.error(`❌ 與${label}比對：${diffs.length} 筆差異`); console.table(diffs); }
            return { ok: diffs.length === 0 && missingCount === 0, diffs };
        }
        return { ok: true, cases: cases.length };
    },

    compareBattle(opts = {}) {
        const parryCases = opts.parry === 'never' ? BATTLE_CASES_PARRY_NEVER
            : opts.parry === 'always' && opts.switch === 'always' ? BATTLE_CASES_PARRY_SWITCH_ALWAYS
            : opts.parry === 'always' ? BATTLE_CASES_PARRY_ALWAYS
            : BATTLE_CASES_PARRY;
        const cases = (opts.parry ? parryCases
            : opts.followup ? BATTLE_CASES_FOLLOWUP
            : opts.hit ? BATTLE_CASES_HIT
            : [...BATTLE_CASES, ...(opts.multi ? BATTLE_CASES_MULTI : [])])
            .filter(c => !opts.caseId || c.id === opts.caseId);
        if (cases.length === 0) { console.error(`⚠️ 找不到案例 ${opts.caseId}`); return { ok: false }; }

        const runAll = () => Object.fromEntries(cases.map(c => [c.id, runBattleCase(c)]));
        const passA = runAll();
        const passB = runAll();
        const self = diffBattle(passA, passB);
        if (self.length > 0) {
            console.error(`❌ 種子自洽失敗：同一批案例兩次結果不同（${self.length} 筆）`);
            console.table(self);
            return { ok: false, selfCheck: self };
        }
        console.log('✅ 種子自洽：兩次執行結果完全一致');

        console.table(Object.entries(passA).map(([id, r]) => ({
            案例: id, 結果: r.outcome, 回合: r.turns, 戰報行數: r.logLen, 例外: r.err || ''
        })));
        const errs = Object.entries(passA).filter(([, r]) => r.err);
        if (errs.length) console.warn(`⚠️ ${errs.length} 個案例執行時丟出例外（已記入快照）`);

        if (opts.save) {
            try {
                localStorage.setItem(BATTLE_SNAP_PREFIX + opts.save, JSON.stringify(passA));
                console.log(`💾 已存戰鬥快照 [${opts.save}]（${Object.keys(passA).length} 個案例）`);
            } catch (e) { console.error('⚠️ 存入 localStorage 失敗（可能超過容量）：', e); }
        }

        if (opts.against && opts.parry !== 'always') {
            const raw = localStorage.getItem(BATTLE_SNAP_PREFIX + opts.against);
            if (!raw) { console.error(`⚠️ 找不到戰鬥快照 [${opts.against}]`); return { ok: false }; }
            const full = JSON.parse(raw);
            const compareA = opts.parry === 'never'
                ? Object.fromEntries(cases.map(c => [c.baselineId || c.id, passA[c.id]]))
                : passA;
            const other = Object.fromEntries(Object.entries(full).filter(([k]) => k in compareA));
            const diffs = diffBattle(compareA, other);
            const missing = diffs.filter(d => d.what === '只存在於 A').length;
            const real = diffs.filter(d => d.what !== '只存在於 A');
            if (real.length === 0) {
                console.log(`✅ 與快照 [${opts.against}] 比對：零差異（${Object.keys(passA).length - missing} 個案例${missing ? `，另有 ${missing} 個案例快照內沒有、未比對` : ''}）`);
            } else {
                console.error(`❌ 與快照 [${opts.against}] 比對：${real.length} 個案例有差異`);
                console.table(real);
            }
            return { ok: real.length === 0 && missing === 0, diffs };
        }
        if (opts.against && opts.parry === 'always') {
            console.log('ℹ️ parry: always 只檢查例外與流程完成，不與舊快照比對');
        }
        return { ok: errs.length === 0, cases: cases.length, errors: errs };
    },

    // 🧪 Step 1：驗證 MoveRunner 骨架本身（用臨時 handler，不依賴任何真實招式）
    testMoveRunner() {
        const hero = makeTestHero();
        const attacker = createEnemyInstance('undead', 0);
        const goblin = createEnemyInstance('goblin', 0);
        goblin.hp = Math.ceil(goblin.maxHp / 2);               // 讓 goblin 成為血量比例最低的友軍
        const other = createEnemyInstance('skeleton', 0);
        const enemies = [attacker, goblin, other];

        const seen = [];
        MOVE_HANDLERS.__probe = (ctx) => seen.push({ to: ctx.to, ids: ctx.targets.map(t => t.id), ct: ctx.attacker.ct });
        MOVE_HANDLERS.__halt = (ctx) => { ctx.halt = true; seen.push({ halt: true }); };

        const prevParty = CombatSystem._activeParty;
        CombatSystem.setActiveParty([hero]);
        const results = [];
        const check = (name, ok) => results.push({ 測試: name, 結果: ok ? '✅' : '❌' });
        const run = (intent, setup) => {
            seen.length = 0;
            attacker.ct = 3; hero.hp = 60;
            if (setup) setup();
            MoveRunner.execute(CombatSystem, attacker, hero, intent, () => {}, enemies);
        };
        const probeTo = (to) => { run({ effects: ['__probe'], to }); return seen[0] ? seen[0].ids : null; };

        try {
            // 目標解析
            check('to=hero', JSON.stringify(probeTo('hero')) === JSON.stringify(['hero']));
            check('to=self', JSON.stringify(probeTo('self')) === JSON.stringify(['undead']));
            check('to=allies (含自己，3 隻)', (probeTo('allies') || []).length === 3);
            const oa = probeTo('otherAllies') || [];
            check('to=otherAllies (2 隻，不含自己)', oa.length === 2 && !oa.includes('undead'));
            check('to=lowestAlly = 半血 goblin', JSON.stringify(probeTo('lowestAlly')) === JSON.stringify(['goblin']));
            const ra = probeTo('randomAlly') || [];
            check('to=randomAlly (1 隻，不含自己)', ra.length === 1 && ra[0] !== 'undead');
            CombatSystem.setActiveParty(makeTestParty(2));
            check('to=party (2 名存活成員)', (probeTo('party') || []).length === 2);
            CombatSystem.setActiveParty([]);
            check('to=party 全隊皆無：略過', probeTo('party') === null);
            CombatSystem.setActiveParty([hero]);   // 還原給後面的測試用

            // 函式型欄位
            check('resolve 函式/常數', MoveRunner.resolve(() => 7, {}) === 7 && MoveRunner.resolve(5, {}) === 5);

            // consumeCt 時機（attacker.ct 起始 3）
            run({ effects: ['__probe'], to: 'self', consumeCt: 2 });
            check('consumeCt after：effect 看到 3，結束後 1', seen[0].ct === 3 && attacker.ct === 1);
            run({ effects: ['__probe'], to: 'self', consumeCt: 2, consumeCtTiming: 'before' });
            check('consumeCt before：effect 看到 1，結束後 1', seen[0].ct === 1 && attacker.ct === 1);
            run({ effects: ['__probe'], to: 'self', consumeCt: () => 3 });
            check('consumeCt 函式型：結束後 0', attacker.ct === 0);

            // when 條件
            run({ effects: ['__probe'], to: 'self', __probeWhen: () => false });
            check('[effect]When=false 略過', seen.length === 0);
            run({ effects: ['__probe'], to: 'self', __probeWhen: (ctx) => ctx.attacker === attacker });
            check('[effect]When=true 執行，ctx 可用', seen.length === 1);

            // 玩家已死的防呆
            run({ effects: ['__probe'] }, () => { hero.hp = 0; });
            check('玩家已死：對 hero 的 effect 略過', seen.length === 0);
            run({ effects: ['__probe'], to: 'self' }, () => { hero.hp = 0; });
            check('玩家已死：對 self 的 effect 仍執行', seen.length === 1);

            // run 保底與順序、halt
            const order = [];
            MOVE_HANDLERS.__order = () => order.push('effect');
            run({ effects: ['__order'], to: 'self', run: () => order.push('run') });
            check('run 在 effects 之後執行', order.join(',') === 'effect,run');
            run({ effects: ['__halt', '__probe'], to: 'self' });
            check('ctx.halt 中止後續 effects', seen.length === 1 && seen[0].halt === true);
            delete MOVE_HANDLERS.__order;

            // 未知 effect 不丟例外
            const origErr = console.error;
            console.error = () => {};
            let threw = false;
            try { run({ effects: ['__nope'], to: 'self' }); } catch (e) { threw = true; }
            console.error = origErr;
            check('未知 effect 不丟例外', !threw);

            // 分流：只有 run、沒有 effects 的招式也要走 MoveRunner
            seen.length = 0;
            CombatSystem.executeEnemyIntent(attacker, { id: 'T', type: 'SPECIAL', run: () => seen.push('run-only') }, hero, () => {}, enemies);
            check('executeEnemyIntent 分流（只有 run）', seen[0] === 'run-only');
            CombatSystem.executeEnemyIntent(attacker, { id: 'T2', type: 'SPECIAL', effects: ['__probe'], to: 'self' }, hero, () => {}, enemies);
            check('executeEnemyIntent 分流（effects）', seen.length === 2);
        } finally {
            delete MOVE_HANDLERS.__probe;
            delete MOVE_HANDLERS.__halt;
            CombatSystem._activeParty = prevParty;
        }

        console.table(results);
        const ok = results.every(r => r.結果 === '✅');
        console.log(ok ? '✅ MoveRunner 骨架測試全數通過' : '❌ 有測試失敗');
        return ok;
    },

        // 🧪 列出尚未宣告化（沒有 effects/run）的招式：剩下的應該只有 B 類與 ALLY_BUFF
    listLegacyMoves() {
        const seen = new Set();
        const rows = [];
        Object.keys(ENEMY_DATABASE).forEach(id => {
            discoverCases(id).forEach(c => {
                if (c.intent.effects || typeof c.intent.run === 'function') return;
                const k = `${id}|${c.intent.id}`;
                if (seen.has(k)) return;
                seen.add(k);
                rows.push({ 敵人: id, 招式: c.intent.id, type: c.intent.type });
            });
        });
        console.table(rows);
        console.log(`📋 尚未宣告化的招式：${rows.length} 種`);
        return rows;
    },

    // 🧪 列出每隻敵人每個招式的 parry 標記，並檢查一般小怪（非 isBoss、非四門衛）不得有任何標記
    listParry() {
        const guardianIds = new Set(['shield_guardian', 'sword_guardian', 'staff_guardian', 'crossbow_guardian']);
        const extraFlags = [{ isFlying: false, lockedBeforeGroundThunder: false }];
        const seen = new Set();
        const rows = [];
        const violations = [];
        Object.keys(ENEMY_DATABASE).forEach(id => {
            const def = ENEMY_DATABASE[id];
            const isBoss = !!def.isBoss;
            const isGuardian = guardianIds.has(id);
            const role = isBoss ? 'Boss' : isGuardian ? '門衛' : '小怪';
            discoverCases(id, extraFlags).forEach(c => {
                const parry = c.intent.parry || '';
                const k = `${id}|${c.intent.id}|${parry}`;
                if (seen.has(k)) return;
                seen.add(k);
                const bad = !isBoss && !isGuardian && !!parry;
                const row = {
                    敵人: id,
                    類別: role,
                    招式: c.intent.id,
                    type: c.intent.type,
                    scope: c.intent.scope || '',
                    parry,
                    parryHint: c.intent.parryHint || '',
                    檢查: bad ? '❌ 小怪不可標記' : ''
                };
                rows.push(row);
                if (bad) violations.push(row);
            });
        });
        console.table(rows);
        if (violations.length === 0) {
            console.log(`✅ 一般小怪（非 isBoss、非四門衛）皆無 parry 標記（共 ${rows.length} 個招式）`);
        } else {
            console.error(`❌ 發現 ${violations.length} 個一般小怪招式帶有 parry 標記：`);
            console.table(violations);
        }
        return { ok: violations.length === 0, rows, violations };
    },

    inspectParty() {
        const deck = gameState.deckSys ? gameState.deckSys.originalDeck : [];
        const owners = {};
        deck.forEach(c => { const k = c.ownerId || '(無)'; owners[k] = (owners[k] || 0) + 1; });
        const reserve = gameState.reserve.map(r => `${r.member.id}(${r.cards.length}張, HP ${r.member.hp}/${r.member.maxHp})`);
        console.log('party:', gameState.party.map(m => m.id), '後備:', reserve, 'team:', gameState.team, '牌組歸屬:', owners);
        return { party: gameState.party, reserve: gameState.reserve, team: gameState.team, owners };
    },

    // 🧪 直接招募（跳過畫面）：DEBUG.recruit('swordsman')；隊伍已滿時第二個參數填被替換者 id
    recruit(characterId, replaceId = null) {
        if (!gameState.hero) { console.error('⚠️ 請先開始一局遊戲'); return null; }
        const r = gameState.joinMember(characterId, replaceId);
        if (r) {
            SaveSystem.save(gameState);
            console.log(`🧪 ${r.returning ? '回歸' : '加入'}：${r.member.id}${r.replaced ? `，替換 ${r.replaced.id}` : ''}`);
        }
        return r;
    },

        // 🧪 取得 gameState（主控台操作用，例如 DEBUG.state().team）
    state() { return gameState; },

    // 🧪 切換開發用開關並立刻刷新戰鬥畫面：DEBUG.setFlag('SHOW_QTE_PLACEHOLDER', true)
    setFlag(name, value) {
        if (!(name in FLAGS)) { console.error('⚠️ 沒有這個開關，可用:', Object.keys(FLAGS)); return; }
        FLAGS[name] = !!value;
        const scene = this._game && this._game.scene.getScene('BattleScene');
        if (scene && scene.scene.isActive()) scene.updateUI();
        console.log(`🧪 ${name} = ${FLAGS[name]}`);
    },

    // 🧪 開一輪「真正的冒險」並直接帶多人隊伍（S10 加入隊員流程完成前，用來驗收商店、存檔讀檔）
    // DEBUG.startTestRun({ party: ['hero','swordsman'], gold: 500, deckCapacity: 15 })
    startTestRun(opts = {}) {
        if (!this._game) { console.error('⚠️ DebugSystem 尚未初始化'); return; }
        const ids = (opts.party && opts.party.length > 0) ? opts.party : ['hero', 'swordsman'];
        if (ids.some(id => !getCharacterData(id)) || new Set(ids).size !== ids.length) {
            console.error('⚠️ party 內有不存在或重複的角色 id，可用角色:', getAllCharacterIds());
            return;
        }

        gameState.initNewGame(ids[0]);   // 建立 team、第一位成員與其起始牌組，並清除舊存檔
        const extras = ids.slice(1).map(id => {
            const d = getCharacterData(id);
            const m = JSON.parse(JSON.stringify(d));
            gameState._restoreFunctionFields(m, d);
            getCharacterDeck(id).forEach(card => gameState.deckSys.originalDeck.push(card));
            return m;
        });
        gameState.setParty([...gameState.party, ...extras]);   // 重新綁定 team 別名
        gameState.deckSys.init();

        if (opts.gold != null) gameState.team.gold = opts.gold;
        if (opts.deckCapacity != null) gameState.team.deckCapacity = opts.deckCapacity;
        if (Array.isArray(opts.effects)) gameState.team.activeEffects.push(...opts.effects.map(e => ({ ...e })));
        SaveSystem.save(gameState);

        ['MainMenuScene', 'MapScene', 'BattleScene'].forEach(key => {
            const sc = this._game.scene.getScene(key);
            if (sc && sc.scene.isActive()) this._game.scene.stop(key);
        });
        this._game.scene.start('MapScene');
        console.log(`🧪 測試冒險啟動：隊伍[${ids.join(', ')}]，金幣 ${gameState.team.gold}，牌組上限 ${gameState.team.deckCapacity}`);
    },

    // 🧪 在地圖畫面直接開休息區商店（需先 startTestRun 並選好區域）
    // 結束後會以地圖第 1 層第 1 個節點結算，之後照常往下走
    openShop() {
        const scene = this._game && this._game.scene.getScene('MapScene');
        if (!scene || !scene.scene.isActive() || !gameState.currentRegionGraph) {
            console.error('⚠️ 請先 DEBUG.startTestRun()，並在地圖畫面選好區域後再呼叫');
            return;
        }
        ShopSystem.enterRest(scene, gameState.currentRegionGraph.floors[0][0], gameState);
    },

    // 🧪 在地圖畫面直接走招募節點流程（需先 startTestRun 並選好區域）
    openRecruit() {
        const scene = this._game && this._game.scene.getScene('MapScene');
        if (!scene || !scene.scene.isActive() || !gameState.currentRegionGraph) {
            console.error('⚠️ 請先 DEBUG.startTestRun()，並在地圖畫面選好區域後再呼叫');
            return;
        }
        scene.openRecruit(gameState.currentRegionGraph.floors[0][0]);
    },

        // 🧪 在地圖畫面直接觸發指定事件（需先 startTestRun 並選好區域）
    // DEBUG.openEvent('abandoned_pack')；可用 id 見 EVENT_DATABASE。強制觸發時不看 condition
    openEvent(eventId) {
        const scene = this._game && this._game.scene.getScene('MapScene');
        if (!scene || !scene.scene.isActive() || !gameState.currentRegionGraph) {
            console.error('⚠️ 請先 DEBUG.startTestRun()，並在地圖畫面選好區域後再呼叫');
            return;
        }
        this.forceEventId = eventId;
        scene.showEventUI(gameState.currentRegionGraph.floors[0][0]);   // pickEvent 在這行內同步讀取
        this.forceEventId = undefined;
    },

    // 🧪 強制指定敵人當前招式（多人全體招式驗證用）
    // DEBUG.setIntent(0, 'HEAT_WAVE', { ct: 4 })；opts 會先套用到敵人身上，讓條件成立
    setIntent(enemyIndex, intentId, opts = {}) {
        const scene = this._game && this._game.scene.getScene('BattleScene');
        const enemy = scene && scene.enemies && scene.enemies[enemyIndex];
        if (!enemy) { console.error('⚠️ 找不到敵人，請先 DEBUG.startTestBattle(...)'); return; }
        Object.assign(enemy, opts);
        for (let i = 0; i < 500; i++) {
            const it = enemy.getIntent(0, enemy.speedDice, enemy);
            if (it && it.id === intentId) {
                enemy.currentIntent = it;
                CombatSystem.lockIntentTarget(enemy);
                scene.updateUI();
                console.log(`🧪 已設定 ${enemy.name} 的招式：${it.desc}`);
                return it;
            }
        }
        console.error(`⚠️ ${enemy.id} 在目前狀態下抽不到 ${intentId}，請用 opts 調整 ct / flags`);
    },
    // 🧪 直接設定成員 EX 值：DEBUG.setEx(0, 9999) 充滿第一位成員
    setEx(index = 0, value = 9999) {
        const m = gameState.party[index];
        if (!m) { console.error('⚠️ 沒有這位成員，目前隊伍:', gameState.party.map(x => x.id)); return; }
        m.exGauge = Math.max(0, Math.min(m.exMax || 0, value));
        const scene = this._game && this._game.scene.getScene('BattleScene');
        if (scene && scene.scene.isActive()) scene.updateUI();
        console.log(`🧪 ${m.id} EX = ${m.exGauge}/${m.exMax}`);
    },

    // 🧪 直接設定成員 AP：DEBUG.setAp(0, 0) 把第一位成員 AP 歸零
    setAp(index = 0, value = 3) {
        const m = gameState.party[index];
        if (!m) { console.error('⚠️ 沒有這位成員，目前隊伍:', gameState.party.map(x => x.id)); return; }
        m.ap = Math.max(0, Math.min(m.apMax ?? 3, value));
        const scene = this._game && this._game.scene.getScene('BattleScene');
        if (scene && scene.scene.isActive()) scene.updateUI();
        console.log(`🧪 ${m.id} AP = ${m.ap}/${m.apMax ?? 3}`);
    },
};