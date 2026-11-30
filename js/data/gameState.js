// js/data/gameState.js
import { getCharacterData, getCharacterDeck, getAllCharacterIds } from '../characters/characterRegistry.js';
import { getRegionData, getAllRegionIds, generateRegionGraph } from './regionRegistry.js';
import { DeckSystem } from '../systems/DeckSystem.js';
import { SaveSystem } from '../systems/SaveSystem.js';

export function createTeam(seed = {}) {
    return {
        gold: seed.gold ?? 50,
        goldGainBonus: seed.goldGainBonus ?? 0,
        rewardCounts: seed.rewardCounts ? { ...seed.rewardCounts } : { STAT: 0, BLESSING: 0, CARD: 0 },
        manaBonus: 0,
        deckCapacity: seed.deckCapacity ?? 15,
        mana: seed.mana ?? 0,           // 戰鬥中的共用魔力池（S4 起由 computeTeamMaxMana 決定上限）
        lastPlayedCard: null,
        activeEffects: []
    };
}

export const gameState = {
    party: [],
    team: null,

    // 過渡別名：hero ＝ party[0]（S4 前移除）。DebugSystem 等舊程式直接賦值仍可用
    get hero() { return this.party[0] || null; },
    set hero(v) {
        if (!v) { this.party = []; return; }
        if (!this.team) this.team = createTeam(v);
        this.setParty([v]);
    },

    setParty(members) {
        this.party = members;
    },

    // 戰後結算：死亡成員永久離隊，其卡片自永久牌組移除；就地修改 party 陣列
    removeDeadMembers() {
        const survivors = this.party.filter(m => m.hp > 0);
        if (survivors.length === 0) return [];   // 防呆：全滅不處理
        const dead = this.party.filter(m => m.hp <= 0);
        dead.forEach(m => { if (this.deckSys) this.deckSys.removeOwnerFromCollection(m.id); });
        this.party.splice(0, this.party.length, ...survivors);
        return dead;
    },

        // ===== S10：招募與後備 =====
    maxPartySize: 3,
    reserve: [],   // 後備名單：因「替換」離隊的成員 [{ member, cards }]；日後重新招募保留狀態與卡片（陣亡者不進後備）

    // 候選人：登記表中不在目前隊伍的角色；後備中的角色帶 entry（回歸者）
    getRecruitCandidates() {
        const inParty = new Set(this.party.map(m => m.id));
        return getAllCharacterIds()
            .filter(id => !inParty.has(id))
            .map(id => {
                const entry = this.reserve.find(r => r.member.id === id) || null;
                return { id, data: getCharacterData(id), returning: !!entry, entry };
            });
    },

    // 加入隊伍。隊伍已滿時必須指定 replaceId（被替換者進入後備，名下卡片隨他保存）
    // 回傳 { member, returning, replaced }；失敗回傳 null
    joinMember(characterId, replaceId = null) {
        if (!this.deckSys) { console.error('⚠️ joinMember：目前沒有牌組（尚未開局）'); return null; }
        if (!getCharacterData(characterId)) { console.error(`⚠️ 找不到角色 id=${characterId}`); return null; }
        if (this.party.some(m => m.id === characterId)) { console.error(`⚠️ ${characterId} 已在隊伍中`); return null; }

        const deck = this.deckSys.originalDeck;
        const full = this.party.length >= this.maxPartySize;
        const slot = full ? this.party.findIndex(m => m.id === replaceId) : this.party.length;
        if (slot === -1) { console.error('⚠️ 隊伍已滿，必須指定要替換的成員'); return null; }

        // 1. 離隊者：名下卡片自牌組抽出，連同本人放進後備
        let replaced = null;
        if (full) {
            replaced = this.party[slot];
            const cards = [];
            for (let i = deck.length - 1; i >= 0; i--) {
                if (deck[i].ownerId === replaced.id) cards.unshift(deck.splice(i, 1)[0]);
            }
            this.reserve.push({ member: replaced, cards });
        }

        // 2. 新成員：後備有紀錄＝回歸（保留狀態與卡片、HP 回滿）；否則全新（原始數值＋起始牌組）
        let member, returning = false;
        const rIdx = this.reserve.findIndex(r => r.member.id === characterId);
        if (rIdx !== -1) {
            const [entry] = this.reserve.splice(rIdx, 1);
            member = entry.member;
            member.hp = member.maxHp;
            entry.cards.forEach(c => deck.push(c));
            returning = true;
        } else {
            const charData = getCharacterData(characterId);
            member = JSON.parse(JSON.stringify(charData));
            this._restoreFunctionFields(member, charData);
            getCharacterDeck(characterId).forEach(c => deck.push(c));
        }

        const cap = this.team ? this.team.deckCapacity : Infinity;
        const owned = deck.filter(c => c.ownerId === member.id).length;
        if (owned > cap) console.warn(`⚠️ ${member.name} 的卡片數 ${owned} 超過牌組上限 ${cap}`);

        // 就地修改 party，避免其他地方持有的陣列參照失效
        if (full) this.party.splice(slot, 1, member);
        else this.party.push(member);

        return { member, returning, replaced };
    },

    deckSys: null,

    // 區域制狀態
    regionsPerRun: 3,
    regionsCompleted: 0,
    currentRegionId: null,
    lastCompletedRegionId: null,
    currentRegionGraph: null,   // { floors, entryNodeIds }
    currentNodeId: null,        // null = 尚未踏入，站在區域入口
    currentRegionIsFinal: false,// 本次所在區域是否為本輪壓軸（決定最終層出 regionBoss 還是 eliteEnemy）
    pendingRegionChoices: null, // 區域選擇畫面用的候選清單
    seenEventIds: [],           // 本輪遇過的事件 id（供日後連貫事件的 condition 使用）

    // 🟢 新增 characterId 參數，預設 'hero' 保持向下相容（現有呼叫端不用馬上全部改）
    initNewGame(characterId) {
        if (!characterId) {
            console.error('⚠️ initNewGame 需要指定 characterId，未提供則無法建立新遊戲');
            return;
        }

        const charData = getCharacterData(characterId);
        const charDeck = getCharacterDeck(characterId);
        if (!charData || !charDeck) {
            console.error(`⚠️ 找不到角色資料 id=${characterId}`);
            return;
        }

        const hero = JSON.parse(JSON.stringify(charData));
        this._restoreFunctionFields(hero, charData);
        this.team = createTeam(charData);
        this.hero = hero;

        this.deckSys = new DeckSystem(charDeck);
        this.regionsCompleted = 0;
        this.currentRegionId = null;
        this.lastCompletedRegionId = null;
        this.currentRegionGraph = null;
        this.currentNodeId = null;
        this.currentRegionIsFinal = false;
        this.pendingRegionChoices = null;
        this.seenEventIds = [];
        this.reserve = [];
        SaveSystem.clearSave();
        console.log(`🎮 全域存檔初始化成功！(角色: ${characterId})`);
    },

        // 🟢 離開本輪回主選單：只清記憶體中的 run 狀態，不動存檔。
    // 之後按「繼續」時 MapScene 會因 hero 為 null 而重新 tryLoadSave()，
    // 避免把戰鬥中已被修改的 hero 當成存檔內容
    unloadRun() {
        this.party = [];
        this.team = null;
        this.deckSys = null;
        this.regionsCompleted = 0;
        this.currentRegionId = null;
        this.lastCompletedRegionId = null;
        this.currentRegionGraph = null;
        this.currentNodeId = null;
        this.currentRegionIsFinal = false;
        this.pendingRegionChoices = null;
        this.seenEventIds = [];
        this.reserve = [];
    },

    resetToCharacterSelect() {
        this.unloadRun();
        SaveSystem.clearSave();
    },

    tryLoadSave() {
        const saved = SaveSystem.load();
        if (!saved) return false;

        const members = saved.party.map(snap => {
            const charData = getCharacterData(snap.id);
            if (!charData) return null;
            const m = JSON.parse(JSON.stringify(charData));
            this._restoreFunctionFields(m, charData);
            Object.assign(m, snap);
            return m;
        });
        if (members.length === 0 || members.some(m => !m)) {
            console.warn('⚠️ 存檔中有角色已不存在於角色登記表，無法還原');
            return false;
        }
        const characterId = members[0].id;
        this.team = { ...createTeam(), ...saved.team };
        this.setParty(members);

        this.deckSys = new DeckSystem(saved.deck.length > 0 ? saved.deck : getCharacterDeck(characterId));
        this.regionsCompleted = saved.regionsCompleted;
        this.currentRegionId = saved.currentRegionId;
        this.lastCompletedRegionId = saved.lastCompletedRegionId || null;
        this.currentRegionGraph = saved.currentRegionGraph;
        this.currentNodeId = saved.currentNodeId;
        this.currentRegionIsFinal = saved.currentRegionIsFinal;
        this.pendingRegionChoices = null;   // 🟢 候選清單不存檔，讀檔時一律視為「尚未產生候選」
        this.seenEventIds = saved.seenEventIds || [];
        this.reserve = (saved.reserve || []).map(r => {
            const d = getCharacterData(r.member.id);
            if (!d || members.some(p => p.id === r.member.id)) return null;   // 角色已移除或已在隊伍：丟棄
            const m = JSON.parse(JSON.stringify(d));
            this._restoreFunctionFields(m, d);
            Object.assign(m, r.member);
            return { member: m, cards: r.cards };
        }).filter(Boolean);
        console.log(`💾 存檔讀取成功！(角色: ${characterId})`);
        return true;
    },

    // 🟢 新增：遞迴走訪 charData，把任何找到的 function（含 diceSkills[n].execute 這種巢狀函式）
    // 補回 hero 對應路徑。未來角色新增任何專屬方法(useActiveSkill/onDodgeSuccess/...)都不用再回來改這裡
    _restoreFunctionFields(target, source) {
        Object.keys(source).forEach(key => {
            const val = source[key];
            if (typeof val === 'function') {
                target[key] = val;
            } else if (val && typeof val === 'object' && !Array.isArray(val)) {
                if (!target[key]) target[key] = {};
                this._restoreFunctionFields(target[key], val);
            }
        });
    },

        // ============================================================
    // 🟢 階段5新增：區域制 Run 層級規則
    // ============================================================

    // 隨機抽 2~3 個候選區域，但排除上一個已通關的區域
    generateRegionChoices(excludedRegionId = this.lastCompletedRegionId) {
        const allIds = getAllRegionIds();
        const availableIds = allIds.filter(regionId => regionId !== excludedRegionId);
        const candidateIds = availableIds.length > 0 ? availableIds : allIds;
        const count = Math.min(candidateIds.length, Phaser.Math.Between(2, 3));
        const result = [];
        for (let i = 0; i < count; i++) {
            result.push(Phaser.Utils.Array.GetRandom(candidateIds));
        }
        this.pendingRegionChoices = result;
        return result;
    },

    // 判斷「如果玩家現在選一個區域進入，這會不會是本輪最後一個區域」
    // 必須在 regionsCompleted 尚未因這次選擇而遞增前呼叫
    isFinalRegionSelection() {
        return this.regionsCompleted === this.regionsPerRun - 1;
    },

    // 玩家從候選清單中選定一個區域，正式生成節點圖並進入
    chooseRegion(regionId) {
        const regionDef = getRegionData(regionId);
        if (!regionDef) {
            console.error(`⚠️ 找不到區域資料 id=${regionId}`);
            return;
        }

        this.currentRegionIsFinal = this.isFinalRegionSelection();   // 🟢 鎖存判定結果，供 Step6 stageData banking 查詢
        this.currentRegionId = regionId;
        this.currentRegionGraph = generateRegionGraph(regionDef, { isFinalOfRun: this.currentRegionIsFinal });
        this.currentNodeId = null;
        this.pendingRegionChoices = null;

        SaveSystem.save(this);
        console.log(`🗺️ 進入區域【${regionDef.name}】${this.currentRegionIsFinal ? '(本輪壓軸！)' : ''}`);
    },

        // ============================================================
    // 🟢 節點結算後的統一入口：供 MapScene(REST/EVENT) 與 BattleScene(BATTLE/BATTLE_FINAL) 共用
    // ============================================================
    advanceAfterNode(node) {
        if (!node) {
            console.error('⚠️ advanceAfterNode 缺少 node 參數');
            return { runComplete: false, choices: null };
        }

        if (node.type === 'BATTLE_FINAL') {
            return this.completeCurrentRegion();
        }

        this.currentNodeId = node.id;
        SaveSystem.save(this);
        return { runComplete: false, choices: null };
    },

    // 玩家走完當前區域最終層節點後呼叫
    // 回傳 { runComplete: true } 代表整輪遊戲通關；否則回傳下一批候選區域
    completeCurrentRegion() {
        this.lastCompletedRegionId = this.currentRegionId;
        this.regionsCompleted += 1;

        if (this.regionsCompleted >= this.regionsPerRun) {
            return { runComplete: true };
        }

        // 🔧 修正：清空已完成的區域狀態，否則 MapScene.enterRegionFlow()
        // 會因為 currentRegionGraph 仍非 null 而繼續渲染舊地圖，跳不出選擇畫面
        this.currentRegionId = null;
        this.currentRegionGraph = null;
        this.currentNodeId = null;
        this.currentRegionIsFinal = false;

        const choices = this.generateRegionChoices(this.lastCompletedRegionId);
        SaveSystem.save(this);
        return { runComplete: false, choices };
    },

    recordSeenEvent(eventId) {
        if (!eventId || this.seenEventIds.includes(eventId)) return;
        this.seenEventIds.push(eventId);
    },

    hasSeenEvent(eventId) {
        return this.seenEventIds.includes(eventId);
    },
};