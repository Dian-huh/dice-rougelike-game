import { gameState } from '../data/gameState.js';
import { CombatSystem } from '../systems/CombatSystem.js';
import { RewardSystem } from '../systems/RewardSystem.js';
import { TutorialSystem } from '../systems/TutorialSystem.js';
import { BattleSetup } from '../systems/BattleSetup.js';
import { EffectEngine } from '../systems/EffectEngine.js';
import { AttackFlowSystem } from '../systems/AttackFlowSystem.js';
import { CardPlaySystem } from '../systems/CardPlaySystem.js';
import { UIInteractionSystem } from '../systems/UIInteractionSystem.js';
import { BattleFlowSystem } from '../systems/BattleFlowSystem.js';
import { PauseMenu } from '../systems/PauseMenu.js';
import { EFFECT_REGISTRY } from '../data/effectRegistry.js';
import { fullOverlay, GAME_W, CX, X, Y, S, px } from '../config/layout.js';
import { MemberPanel } from '../systems/MemberPanel.js';
import { ActorView } from '../systems/ActorView.js';
import { EnemyCell } from '../systems/EnemyCell.js';
import { getIntentIcon } from '../systems/IntentIcon.js';
import { STATUS_ICONS, STATUS_ICON_DEFAULT } from '../data/statusIcons.js';
import { ExSystem } from '../systems/ExSystem.js';
import { GuardSystem } from '../systems/GuardSystem.js';
import { ParryInput } from '../systems/ParryInput.js';

// ============================================================
// 🟢 戰報逐行播放：遊戲邏輯仍是「一瞬間結算完」，但訊息會排隊、一句一句慢慢顯示。
//   播放期間：畫面數字（血量/手牌/敵人資訊）先不刷新、玩家操作先鎖住，播完再一次刷新；
//   玩家操作觸發的結算序列會自動展開戰報面板，播完自動收起；可按「⏩ 跳過」或空白鍵略過。
//   之後做攻擊動畫時，每則訊息被「顯示」的瞬間（_revealLog）就是掛動畫的位置。
// ============================================================
const LOG_SPEED_KEY = 'dice_roguelike_log_speed';
const LOG_SPEEDS = {
    normal: { label: '逐行', mult: 1 },
    fast:   { label: '快速', mult: 0.4 },
    instant:{ label: '即時', mult: 0 }
};
function loadLogSpeed() {
    try {
        const v = localStorage.getItem(LOG_SPEED_KEY);
        return LOG_SPEEDS[v] ? v : 'normal';
    } catch (e) { return 'normal'; }
}

const REDRAW_COST = 2;   // 棄牌重抽費用
const HIT_HOLD_DEFAULT = 250;   // 每一擊之後的預設停留 ms

// ============================================================
// 🟢 戰鬥畫面版面（1920x1080）：所有位置集中在這裡，之後調版面只改這張表
//
//   左欄 (x 40~860)：勇者狀態 → 骰子面板 → 操作按鈕
//   右欄 (x 880~1840)：敵人資訊（由上往下堆疊，過高時等比例縮小）
//   下方 (y 738~998)：手牌一排（張數多時自動重疊，滑鼠移上去會放大並浮到最上層）
//   最下面一條：戰報收合列（點擊展開成向上的捲動面板）
// ============================================================
const L = {
    // 我方成員面板：左欄由上往下，每位一格；stripH＝下緣預留給狀態圖標的高度（S12-d）；font 單位為實際像素
    memberPanel: { x: 8, y: 8, w: 410, h: 158, gap: 6, stripH: 32,
        font: { name: 15, initial: 44, stat: 18, tag: 16, hp: 17, skill: 16 } },
    // 行動序條：標籤與回合數在左，箭頭線在上，圖標一排在線下方（左邊先行動）
    timeline: { labelX: 650, labelY: 14, turnY: 56, lineX1: 713, lineX2: 1190, lineY: 30,
                startX: 725, iconY: 96, iconSize: 56, gap: 10 },
    manaText: { x: 28, y: 506, font: 14 },
    // 圓形按鈕／資訊圈：x、y 是圓心，r 半徑，font 實際像素
    actionBtn: { x: 140, y: 620, r: 78, font: 22 },
    speedRerollBtn: { x: 285, y: 627, r: 38, font: 15 },
    redrawBtn: { x: 62, y: 742, r: 40, font: 17 },
    deckCircle: { x: 81, y: 862, r: 38, font: 17 },
    goldCircle: { x: 81, y: 975, r: 38, font: 17 },
    discardCircle: { x: 1843, y: 992, r: 42, font: 17 },
    popup: { x: 960, y: 540 },                     // 定骰/重骰確認/隊友指定視窗的中心
    pauseBtn: { x: 1225, y: 10 },
    // 中間的角色／敵人佔位：centerY 是水平中心線；每方依「人數」置中，間距查 stepByCount（雙方共用，人數相同就對齊）
    // x 是 1 號位的位置，dx 是每往下一位的水平位移（我方往左、敵方往右）；Boss 再乘 bossScale
    actors: {
        centerY: 430,
        party: { x: 633, dx: -90 },
        enemy: { x: 1287, dx: 90 },
        stepByCount: [0, 0, 150, 130, 110],   // 索引＝該方人數
        w: 140, h: 190, bossScale: 1.4
    },
    // 右欄敵人資訊格：right 是右緣，由上往下堆疊；Boss 用較寬的 wBoss；stripH 預留給狀態圖標
    enemyCell: { right: 1912, y: 8, w: 292, wBoss: 480, h: 145, stripH: 32, gap: 8,
        font: { name: 18, bar: 18, stat: 18, tag: 16, face: 52 } },
    hand: { centerY: 895, cardW: 220, cardH: 260, step: 240, areaW: 1584, startX: 277, badgeFont: 10 },
    // 戰報：右側把手＋抽屜面板；單行字幕放在敵人區與手牌之間
    log: { ticker: { x: 960, y: 712, w: 920, h: 44 }, tabY: 900, panelX: 1160, panelY: 420, panelW: 720, panelH: 520 }
};

export class BattleScene extends Phaser.Scene {
    constructor() { 
        super({ key: 'BattleScene' }); 
    }

    create(data) {
    // 🟢 1. 取得目前樓層（直接用模組單例 gameState，不要用 window.gameState）
        const setup = BattleSetup.resolve(data, gameState);
        this.isFinalBoss = setup.isFinalBoss;
        this.currentStage = setup.currentStage;
        this.enemies = setup.enemies;
        this.hero = setup.hero;
        this.party = setup.party;
        this.team = setup.team;
        this.deckSys = setup.deckSys;
        this.currentNode = (data && data.node) ? data.node : null;   // 🟢 階段5：記錄本場戰鬥對應的地圖節點
        
        // 🟢 每場戰鬥開始前重置本場牌堆狀態（手牌/抽牌堆/棄牌堆），
        // 但 originalDeck（永久收藏，含戰利品新卡）維持不變
        this.deckSys.resetForNewBattle();
        this.turnCount = 0;
        // 🟢 B2新增：battleCtx 是 AttackFlowSystem 的唯一資料來源，
        // playerSpeedDice/lastActionDice/firstAttackTriggeredThisBattle 的所有權都搬到這裡
        this.battleCtx = {
            hero: this.hero,
            party: this.party,
            team: this.team,
            enemies: this.enemies,
            playerSpeedDice: 0,
            lastActionDice: null,
            log: (m, sender, rightMsg) => this.appendLog(m, sender, rightMsg),
            mark: (meta) => this.markLog(meta)
        };
        CombatSystem.setBattleLog(this.battleCtx.log);
        CombatSystem.setMemberDeathHandler((member) => this.onMemberDeath(member));
        this._pendingHits = [];          // 非序列（出牌等）的傷害事件，下次畫面刷新時一起播
        this._hpShown = new Map();       // 角色 → 上次畫面顯示的血量（血條補間用）
        this._anchorCache = new Map();   // 角色 → 最後繪製位置（死亡敵人沒有佔位，飄字靠它定位）
        this._display = null;            // 序列播放期間的顯示狀態覆蓋層：角色 → 受擊後狀態快照
        this._fxSkipping = false;
        this._pumpScheduled = false;
        CombatSystem.setHitListener((ev) => this.markLog(
            ev.type === 'HOLD' ? { type: 'HOLD', ms: ev.ms }
            : ev.type === 'BREAK' ? { type: 'BREAK', target: ev.target }
            : { type: 'HIT', ev }));
        this.events.once('shutdown', () => CombatSystem.setHitListener(null));
        this._parryMarkObj = null;
        this.parryInput = new ParryInput(this);
        this.parryInput.attach();
        this.events.once('shutdown', () => { this.parryInput.detach(); this._clearParryMark(); });

        // 🟢 新增：目標選擇 / 攻擊骰結算狀態機相關旗標
        this.isPickingTarget = false;
        this._attackFlowRunning = false;
        this.enemyDisplays = null;
        this.partyViews = [];
        this._flowTimeline = null;        // 結算期間由戰報標記驅動的行動序；null＝顯示準備階段的即時預覽
        this._hoverMap = new Map();       // 可指到的物件 → 所屬角色（供 hover 高亮）
        this._hoverActor = null;
        this._timelineIcons = [];
        this._timelineContainer = null;
        this._logEntries = [];   // 🟢 戰報歷史（已顯示的訊息）：每場戰鬥重置
        this._logQueue = [];     // 🟢 尚未顯示的訊息佇列
        this._logPlaying = false;
        this._logTimer = null;
        this._idleCbs = [];      // 等戰報播完才執行的動作（選目標、重骰確認、結算畫面…）
        this._uiDirty = false;   // 播放期間有人要求刷新畫面 → 播完補刷
        this._battleOver = false;
        this._sequenceActive = false;
        this._logAutoOpened = false;
        this._logSpeed = loadLogSpeed();
        this._stepPaused = false;   // 逐段招式暫停中：鎖定出牌/主動技/暫停選單
        this._redrawUsedThisTurn = false;
        this._followUpBusy = false;

        // UI 區塊
        this.popupPos = L.popup;            // 供 UIInteractionSystem 的彈出視窗定位
        this._memberPanels = [];
        this._skillPickerMember = null;     // 定骰選擇器目前替誰選
        this.teamBarText = this.add.text(L.manaText.x, L.manaText.y, '', { fontSize: px(L.manaText.font), fill: '#66aaff' });
        this.deckCircle = this.createInfoCircle(L.deckCircle, '牌庫');
        this.goldCircle = this.createInfoCircle(L.goldCircle, '金幣');
        this.discardCircle = this.createInfoCircle(L.discardCircle, '棄牌');
        this.createChatLogUI();
        // 按鈕區（主動技能按鈕在各成員面板上）
        this.actionBtn = this.createRoundButton(L.actionBtn, '擲攻擊骰\n並結算', 0xcc2222, () => this.resolveAttackPhase());
        this.redrawBtn = this.createRoundButton(L.redrawBtn, `${REDRAW_COST}費\n棄牌`, 0x2a6a9a, () => this.redrawHand());
        this._dicePickerOnChosen = null;
        this.dicePickerSession = UIInteractionSystem.createDicePickerSession(
            this,
            '請選擇下一次攻擊骰的指定數字 (1~6):',
            (i) => {
                const cb = this._dicePickerOnChosen;
                this._dicePickerOnChosen = null;   // 🔴 一定要在呼叫cb之前先清空，避免殘留
                if (cb) {
                    cb(i);
                } else {
                    const m = this._skillPickerMember || this.hero;
                    this._skillPickerMember = null;
                    m.overrideDice = i;
                    m.cdActiveSkill = 3;
                    this.appendLog(`✨ [主動技能] ${this.party.length > 1 ? m.name + ' ' : ''}指定下次攻擊骰為【 ${i} 】點`, 'player');
                    CombatSystem.tickActionDOT(m, (msg) => this.appendLog(msg, 'player'));
                    this.updateUI();
                }
            }
        );

        this._pauseMenuContainer = null;   // Scene 實例會被重複使用，進場時要重置
        this.pauseBtn = this.createButton(L.pauseBtn.x, L.pauseBtn.y, '⏸', () => this.openPauseMenu());
        this.blessingPanelContainer = null;
        this._deckSession = null;
        this.statusPanelContainer = null;

        this.appendLog(`⚔️ 進入關卡【${this.currentStage.name}】！遇到 ${this.enemies.length} 個敵人！`, 'system');

        // 🟢 第一次進入戰鬥才自動彈出教學；看完（或跳過）後才顯示戰報列、開始回合
        if (!TutorialSystem.hasSeenTutorial()) {
            TutorialSystem.showTutorialUI(this, () => {
                this.showChatLogUI();
                this.startNewTurn();
            });
        } else {
            this.showChatLogUI();
            this.startNewTurn();
        }
    }

    openPauseMenu() {
        if (PauseMenu.isOpen(this)) { PauseMenu.close(this); return; }
        if (this.isPickingTarget || this.rerollPromptContainer|| this._stepPaused) return;

        PauseMenu.open(this, [
            { label: '[ 📖 教學 ]', onClick: () => this.openTutorial() },
            { label: '[ 🔱 查看加護 ]', onClick: () => this.toggleBlessingPanel() },
            { label: '[ 🎴 查看牌組 ]', onClick: () => this.toggleDeckPanel() },
            { label: `[ 📜 戰報播放：${LOG_SPEEDS[this._logSpeed].label} ]`, onClick: () => this._cycleLogSpeed() },
            { label: '[ 🏠 回主選單 ]', color: '#ffcc66',
              confirm: '確定要回到主選單嗎？\n目前戰鬥進度不會保留，之後按「繼續」會回到進入此節點前的狀態。',
              onClick: () => this._leaveToMainMenu(false) },
            { label: '[ 🗑️ 放棄本輪 ]', color: '#ff6666',
              confirm: '放棄本輪會刪除存檔並結束這次冒險，確定嗎？',
              onClick: () => this._leaveToMainMenu(true) }
        ]);
    }

    // resetRun=true：放棄本輪（清存檔）；false：只離開，保留存檔供「繼續」使用
    _leaveToMainMenu(resetRun) {
        this.closeDeckPanel();
        this.removeChatLogUI();
        if (resetRun) gameState.resetToCharacterSelect();
        else gameState.unloadRun();
        this.scene.start('MainMenuScene');
        this.scene.stop('BattleScene');
    }

    // 🟢 新增：手動重看教學（按鈕觸發），純粹展示，不影響戰鬥流程與回合狀態
    openTutorial() {
        TutorialSystem.showTutorialUI(this, () => {
            this.openPauseMenu();
        });
    }

    toggleBlessingPanel() {
        if (this.blessingPanelContainer) {
            this.blessingPanelContainer.destroy();
            this.blessingPanelContainer = null;
            return;
        }
        if (this.isPickingTarget || this.rerollPromptContainer) return;

        // 依成員分欄；最後一欄是全隊效果
        const columns = this.party.map(m => ({
            title: `${m.hp <= 0 ? '💀 ' : ''}${m.name}`,
            lines: EffectEngine.getVisibleEffects(m).map(e => e.statusText)
        }));
        if (this.team) {
            columns.push({ title: '👥 全隊', lines: EffectEngine.getVisibleEffects(this.team).map(e => e.statusText) });
        }

        const container = this.add.container(0, 0).setDepth(1800);
        container.add(fullOverlay(this, 0.9));
        container.add(this.add.text(CX, Y(50), '🔱 目前持有的加護 / 被動', { fontSize: px(18), fill: '#ffcc00' }).setOrigin(0.5));

        const colW = 1840 / columns.length;
        columns.forEach((col, i) => {
            const x0 = 40 + i * colW;
            container.add(this.add.text(x0 + colW / 2, Y(110), col.title, { fontSize: px(16), fill: '#66ccff' }).setOrigin(0.5));
            const hasAny = col.lines.length > 0;
            container.add(this.add.text(x0 + 24, Y(150),
                hasAny ? col.lines.map(t => `• ${t}`).join('\n') : '（沒有任何加護或被動效果）', {
                    fontSize: px(13), fill: hasAny ? '#eeeeee' : '#777777', wordWrap: { width: colW - 48 }, lineSpacing: S(6)
                }));
        });

        const closeBtn = this.add.text(CX, Y(480), '[ 關閉 ]', {
            fontSize: px(15), fill: '#ff6666', backgroundColor: '#222', padding: { x: S(12), y: S(6) }
        }).setOrigin(0.5).setInteractive({ useHandCursor: true })
          .on('pointerdown', () => {
              container.destroy();
              this.blessingPanelContainer = null;
              this.openPauseMenu();
          });
        container.add(closeBtn);

        this.blessingPanelContainer = container;
    }

    // 收集玩家身上目前所有狀態，回傳可直接顯示的文字陣列
    // 我方狀態：回傳 [{ icon, count, text }]，詳情面板用 text，圖標列用 icon / count
    getHeroStatusItems(member) {
        const h = member || this.hero;
        const list = [];
        const add = (icon, name, detail, count = null) => list.push({ icon, count, text: `${icon} ${name}：${detail}` });

        if (h.poisonTurns > 0) add('🤢', '劇毒', `剩餘 ${h.poisonTurns} 次，每次行動受 3 點傷害`, h.poisonTurns);
        if (h.bleedStacks > 0) add('🩸', '流血', `${h.bleedStacks} 層，每次行動受 ${h.bleedStacks} 點傷害，之後 -1 層`, h.bleedStacks);
        if (h.thunderSpearMark > 0) add('📌', '雷槍印記', `${h.thunderSpearMark} 層，被【回收雷槍】命中時受到 5 點傷害並附加 2 層電擊`, h.thunderSpearMark);
        if (h.isPressured) add('😱', '威壓', '下次攻擊骰鎖定為 1，本回合無法使用主動技能');
        if (h.isVulnerable) add('⚠️', '破防', '受到的傷害 +2');
        if (h.stigma > 0) add('🔱', '聖痕', `敵方身上 ${h.stigma} 層（聖痕卡片與技能3依層數強化）`, h.stigma);
        // 角色專屬狀態由角色資料自己提供
        if (typeof h.getStatusItems === 'function') {
            h.getStatusItems().forEach(it => add(it.icon, it.name, it.detail, it.count ?? null));
        }
        if (h.forceCritThisTurn) add('💥', '必定爆擊', '本回合攻擊必定觸發爆擊加成');
        if (h.doubleNextAction) add('⏩', '連打', '下一次攻擊骰行動執行 2 次');
        if (h.turnSpeedBonus > 0) add('💨', '速度加成', `本回合速度 +${h.turnSpeedBonus}`, h.turnSpeedBonus);
        if (h.nextStigmaCardDiscount > 0) add('🎴', '借用神力', `下一張聖痕卡費用 -${h.nextStigmaCardDiscount}`, h.nextStigmaCardDiscount);
        if (h.freeGoldCardsThisTurn) add('💰', '利滾利', '本回合金幣卡 0 費，每使用一張 +20 金幣');

        (h.activeEffects || []).forEach(entry => {
            const def = EFFECT_REGISTRY[entry.id];
            if (!def || !def.displayName || typeof def.getStatusText !== 'function') return;
            if (def.category !== 'DEBUFF_LIKE' && def.category !== 'CARD_EFFECT' && def.category !== 'DEBUFF') return;
            list.push({
                icon: STATUS_ICONS[entry.id] || STATUS_ICON_DEFAULT,
                count: entry.stacks > 0 ? entry.stacks : null,
                text: `• ${def.getStatusText(entry)}`
            });
        });
        return list;
    }

    collectHeroStatuses(member) {
        return this.getHeroStatusItems(member).map(i => i.text);
    }

    toggleStatusPanel(member) {
        if (this.statusPanelContainer) { this.closeStatusPanel(); return; }
        if (this._battleOver || this.isPickingTarget || this.rerollPromptContainer) return;

        const m = member || this.hero;
        const lines = this.collectHeroStatuses(m);
        const stats = [
            `AP：${m.ap}/${m.apMax ?? 3}`,
            `速度加值：+${CombatSystem.getEffectiveSpeedBonus(m)}`,
            `回復量：x${(m.healRatio || 0) + (m.battleHealBonus || 0)}`,
            `命中：${Math.round(CombatSystem.getEffectiveHit(m) * 100)}%`,
            ...(m.startBlock ? [`開局格擋：+${m.startBlock}`] : [])
        ];
        const exLine = (m.exSkill && m.exMax > 0)
            ? `\n\n【EX技能】${m.exSkill.name}（${Math.floor(m.exGauge || 0)}/${m.exMax}）\n${m.exSkill.desc || ''}`
            : '';
        const sk = (typeof m.getActiveSkillInfo === 'function') ? m.getActiveSkillInfo() : null;
        const skillLine = sk
            ? `\n\n【主動技能】${sk.name}${(m.cdActiveSkill || 0) > 0 ? `（冷卻 ${m.cdActiveSkill}）` : ''}\n${sk.desc || ''}`
            : '';
        const body = `【數值】\n${stats.join('　')}${skillLine}${exLine}\n\n【狀態】\n` +
            (lines.length > 0 ? lines.join('\n') : '目前沒有任何狀態效果。');

        const container = this.add.container(0, 0).setDepth(1800);
        // 全螢幕點擊層：點任何地方關閉，同時避免點穿到底下的按鈕/手牌
        const catcher = fullOverlay(this, 0.35).on('pointerdown', () => this.closeStatusPanel());

        // 詳情從被點的那個成員面板的位置往下展開
        const P = L.memberPanel;
        const idx = Math.max(0, this.party.indexOf(m));
        const x = P.x + P.w + 12, y = P.y + idx * (P.h + P.gap), w = 720, pad = 24;
        const title = this.add.text(0, 0, `📋 ${m.name} 目前狀態`, { fontSize: px(15), fill: '#ffcc00' });
        const text = this.add.text(0, 0, body, {
            fontSize: px(13), fill: '#eeeeee', wordWrap: { width: w - pad * 2 }, lineSpacing: S(6)
        });
        const hint = this.add.text(0, 0, '（點擊任意處關閉）', { fontSize: px(11), fill: '#888888' });

        const h = pad * 2 + title.height + 20 + text.height + 20 + hint.height;
        const bg = this.add.rectangle(x, y, w, h, 0x111122, 0.97).setOrigin(0, 0).setStrokeStyle(S(2), 0x00ffff);
        title.setPosition(x + pad, y + pad);
        text.setPosition(x + pad, y + pad + title.height + 20);
        hint.setPosition(x + pad, y + h - pad - hint.height);

        container.add([catcher, bg, title, text, hint]);
        this.statusPanelContainer = container;
    }

    closeStatusPanel() {
        if (this.statusPanelContainer) {
            this.statusPanelContainer.destroy();
            this.statusPanelContainer = null;
        }
    }

    // 收集敵方身上目前所有狀態與效果，回傳可直接顯示的文字陣列
    // 敵方狀態：回傳 [{ icon, count, text, hide }]。hide＝圖標列不放（資訊格已顯示，或是 Boss 的常駐被動）
    getEnemyStatusItems(enemy) {
        const list = [];
        const add = (icon, name, detail, count = null, hide = false) =>
            list.push({ icon, count, hide, text: `${icon} ${name}：${detail}` });

        // 1. 基礎數值狀態（格擋、Break、OD、飛翔已在資訊格上顯示）
        if (enemy.block > 0) add('🛡️', '格擋', `目前擁有 ${enemy.block} 點格擋，可吸收等量傷害`, null, true);
        if (enemy.dodgeCount > 0) add('🌀', '閃避', `剩餘 ${enemy.dodgeCount} 次，完全免疫下一次傷害`, enemy.dodgeCount);
        if (enemy.isBreak) add('💫', 'Break癱瘓', '處於癱瘓狀態，受到的傷害 +2，且只能使用普通攻擊', null, true);
        if (enemy.isOD) add('🔥', 'OD狂暴', '處於狂暴狀態，攻擊必定暴擊，受擊會減少OD值直至Break', null, true);
        if (enemy.isFlying) add('🦅', '飛翔', '處於空中飛行狀態', null, true);
        if (enemy.isVulnerable) add('⚠️', '破防', '受到的傷害 +2');

        // 2. DOT 與數值型減益 / 增益
        if (enemy.poisonTurns > 0) add('🤢', '劇毒', `剩餘 ${enemy.poisonTurns} 回合，每次行動受 3 點傷害`, enemy.poisonTurns);
        if (enemy.bleedStacks > 0) add('🩸', '流血', `${enemy.bleedStacks} 層，每次行動受 ${enemy.bleedStacks} 點傷害，之後 -1 層`, enemy.bleedStacks);
        if (enemy.thunderSpearMark > 0) add('📌', '雷槍印記', `${enemy.thunderSpearMark} 層，被【回收雷槍】命中時受到 5 點傷害並附加 2 層電擊`, enemy.thunderSpearMark);
        if (enemy.chargeTurns > 0) add('🚀', '衝鋒', `剩餘 ${enemy.chargeTurns} 回合，OD上限+1、暴擊加成+1`, enemy.chargeTurns);
        if (enemy.heroicTurns > 0) add('🌟', '英勇', `剩餘 ${enemy.heroicTurns} 回合，回合結束時獲得治療與格擋`, enemy.heroicTurns);
        if (enemy.rageTurns > 0) add('😡', '狂怒', `剩餘 ${enemy.rageTurns} 回合，攻擊力與速度加成各 +${enemy.rageBonus || 2}`, enemy.rageTurns);
        if (enemy.nextDamageBonus > 0) add('🎯', '蓄力加傷', `下次造成的傷害提升 ${enemy.nextDamageBonus} 點`, enemy.nextDamageBonus);
        if (enemy.stolenGold > 0) add('💰', '掠奪金幣', `身上帶著 ${enemy.stolenGold} 金幣（擊敗時返還一半）`, enemy.stolenGold);
        if (enemy.bountyStacks > 0) add('🏆', '懸賞犯', `擊敗後可獲得額外懸賞金 (${enemy.bountyStacks * 50} 金幣)`, enemy.bountyStacks);

        // 3. activeEffects 陣列中的所有效果（DEBUFF, DEBUFF_LIKE, BLESSING 等）
        (enemy.activeEffects || []).forEach(entry => {
            const def = EFFECT_REGISTRY[entry.id];
            if (!def || !def.displayName || typeof def.getStatusText !== 'function') return;
            list.push({
                icon: STATUS_ICONS[entry.id] || STATUS_ICON_DEFAULT,
                count: entry.stacks > 0 ? entry.stacks : null,
                hide: false,
                text: `• ${def.getStatusText(entry)}`
            });
        });

        // 4. Boss 常駐被動（只在詳情面板列出，不放圖標列）
        if (enemy.dragonPride) {
            const tenths = Math.floor((enemy.hp / enemy.maxHp) * 10);
            const redPct = Math.round(Math.min(0.9, tenths * 0.05) * 100);
            const missingTenths = Math.floor(((enemy.maxHp - enemy.hp) / enemy.maxHp) * 10);
            add('🐉', '龍王的傲氣', `每有10%血量獲得5%減傷(目前${redPct}%)；造成傷害時血量每少10%額外給予2點傷害與2層電擊(目前+${missingTenths * 2}傷/+${missingTenths * 2}電擊)`, null, true);
        }
        if (enemy.id === 'corpse_knight') {
            add('💀', '死之民的祈願', '死寂之城小怪死亡時15%機率CT上限+1、回復10%生命、獲得40格擋', null, true);
            add('😢', '死之民的哀怨', '死寂之城小怪死亡時自身獲得 1 層易傷', null, true);
            add('👑', '死帝的王道', enemy.hasUsedEmperorWay ? '（本場已觸發）' : '二階段血量首次歸零時重生回復10%生命、獲得100%靈體化、CT補至上限，下次必發動弒滅劍', null, true);
            add('💥', '同歸於盡', `死亡時對全場造成自身CT數×10的制裁傷害 (目前 ${(enemy.ct || 0) * 10} 點)`, null, true);
            add('☠️', '死神氣息', '造成傷害時44%機率給予全場(自身外)1層易傷並造成全體1點傷害', null, true);
            add('🦴', '亡靈軍勢', '受到傷害時44%機率召喚骷髏士兵並給予攻擊者1層詛咒', null, true);
        }
        return list;
    }

    collectEnemyStatuses(enemy) {
        return this.getEnemyStatusItems(enemy).map(i => i.text);
    }

    toggleEnemyStatusPanel(enemy) {
        if (this.statusPanelContainer) { this.closeStatusPanel(); return; }
        if (this.isPickingTarget || this.rerollPromptContainer || this._logBusy()) return;

        const lines = this.collectEnemyStatuses(enemy);
        const body = lines.length > 0 ? lines.join('\n') : '目前沒有任何狀態效果。';

        const container = this.add.container(0, 0).setDepth(1800);
        // 全螢幕點擊層：點任何地方關閉
        const catcher = fullOverlay(this, 0.35).on('pointerdown', () => this.closeStatusPanel());

        const pad = 24;
        const w = 800;
        const x = Math.max(40, GAME_W - w - 40);
        const y = 80;

        const title = this.add.text(0, 0, `📋 😈 ${enemy.name} 目前狀態`, { fontSize: px(15), fill: '#ff8888' });
        const text = this.add.text(0, 0, body, {
            fontSize: px(13), fill: '#eeeeee', wordWrap: { width: w - pad * 2 }, lineSpacing: S(6)
        });
        const hint = this.add.text(0, 0, '（點擊任意處關閉）', { fontSize: px(11), fill: '#888888' });

        const h = pad * 2 + title.height + 20 + text.height + 20 + hint.height;
        const bg = this.add.rectangle(x, y, w, h, 0x1f1118, 0.97).setOrigin(0, 0).setStrokeStyle(S(2), 0xff4444);
        title.setPosition(x + pad, y + pad);
        text.setPosition(x + pad, y + pad + title.height + 20);
        hint.setPosition(x + pad, y + h - pad - hint.height);

        container.add([catcher, bg, title, text, hint]);
        this.statusPanelContainer = container;
    }

    toggleDeckPanel() {
        if (this._deckSession) { this.closeDeckPanel(); return; }
        if (this.isPickingTarget || this.rerollPromptContainer || this.blessingPanelContainer) return;

        this._deckSession = UIInteractionSystem.createTeamDeckSession(this, {
            party: this.party,
            deck: this.deckSys.originalDeck,
            capacity: this.team.deckCapacity,
            mode: 'view',
            depth: 1800,
            title: `🎴 目前牌組收藏 (共 ${this.deckSys.originalDeck.length} 張，每人上限 ${this.team.deckCapacity})`,
            costLabel: (card) => {
                const owner = CardPlaySystem.getOwner(card, this.party, this.hero);
                const { cost } = CombatSystem.getDisplayCost(card, owner, this.battleCtx);
                return (typeof card.getCost === 'function') ? `${cost}費(浮動)` : `${cost}費`;
            },
            cancelLabel: '[ 關閉 ]',
            onCancel: () => { this._deckSession = null; this.openPauseMenu(); }
        });
        this._deckSession.show();
    }

    closeDeckPanel() {
        if (this._deckSession) {
            this._deckSession.destroy();
            this._deckSession = null;
        }
    }

    // ============================================================
    // 🟢 戰報（可收合，Phaser 內建版）
    //   收合：最下面一條，顯示最新一句 + 未讀數；點擊展開
    //   展開：向上的捲動面板（滑鼠滾輪／拖曳／▲▼），再點收合列即可收起
    //   對外介面與舊 DOM 版相同：appendLog(msg, sender, rightMsg)、
    //   createChatLogUI / showChatLogUI / removeChatLogUI
    // ============================================================
    createChatLogUI() {
        const cfg = L.log;
        this._logExpanded = false;
        this._logUnread = 0;
        this._logPanel = null;
        this._logContent = null;

        const bar = this.add.container(0, 0).setDepth(1200).setVisible(false);   // 教學結束後才顯示

        // 單行字幕：最新一句戰報＋跳過鈕。有新訊息時出現，閒置數秒後淡出（見 _pokeTicker）
        const t = cfg.ticker;
        const group = this.add.container(0, 0).setAlpha(0);
        const tickerBg = this.add.rectangle(t.x, t.y, t.w, t.h, 0x0f0f14, 0.88)
            .setOrigin(0, 0.5).setStrokeStyle(S(1), 0x444455);
        this._logBarText = this.add.text(t.x + 16, t.y, '', {
            fontSize: px(12), fill: '#cccccc', wordWrap: { width: t.w - 200 }, maxLines: 1, padding: { x: 0, y: 2 }
        }).setOrigin(0, 0.5);
        this._skipBtn = this.add.text(t.x + t.w - 12, t.y, '⏩ 跳過', {
            fontSize: px(12), fill: '#66ccff', backgroundColor: '#222', padding: { x: S(6), y: S(3) }
        }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
          .on('pointerdown', () => this._skipLogPlayback())
          .setVisible(false);
        group.add([tickerBg, this._logBarText, this._skipBtn]);
        this._tickerGroup = group;

        // 右側收納把手：點擊展開／收起完整戰報
        this._logBarLabel = this.add.text(GAME_W - 14, cfg.tabY, '◀', {
            fontSize: '40px', fill: '#ffcc00', backgroundColor: '#222', align: 'center', padding: { x: 10, y: 10}
        }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
          .on('pointerdown', () => this.toggleLogPanel());
        bar.add([group, this._logBarLabel]);

        if (this.input.keyboard) {
            this._skipKeyHandler = () => this._skipLogPlayback();
            this.input.keyboard.on('keydown-SPACE', this._skipKeyHandler);
        }

        this.logContainer = bar;   // 沿用舊欄位名稱：appendLog 以它判斷 UI 是否已建立
        this._refreshLogBarLabel();
    }

    // 把手：未讀數顯示在箭頭下方；展開時把手貼在面板左緣
    _refreshLogBarLabel() {
        if (!this._logBarLabel) return;
        const unread = (!this._logExpanded && this._logUnread > 0) ? `\n●${this._logUnread}` : '';
        this._logBarLabel.setText(`${this._logExpanded ? '▶' : '◀'}${unread}`);
        this._logBarLabel.setX(this._logExpanded ? L.log.panelX - 6 : GAME_W - 14);
    }

    // 字幕出現並重新計時；播放中不淡出，播完（_onLogIdle）才開始倒數
    _pokeTicker() {
        if (!this._tickerGroup || !this._logBarText || !this._logBarText.text) return;
        this.tweens.killTweensOf(this._tickerGroup);
        this._tickerGroup.setAlpha(1);
        if (this._tickerTimer) this._tickerTimer.remove(false);
        this._tickerTimer = this.time.delayedCall(4000, () => {
            this._tickerTimer = null;
            if (this._logBusy() || !this._tickerGroup) return;
            this.tweens.add({ targets: this._tickerGroup, alpha: 0, duration: 400 });
        });
    }

    // 🟢 顯示戰報列（在教學結束或確認已看過教學後呼叫）
    showChatLogUI() {
        if (this.logContainer) this.logContainer.setVisible(true);
    }

    // 🟢 對外介面不變：appendLog(msg, sender, rightMsg)。訊息先進佇列，由 _pumpLog 一句一句放出
    appendLog(msg, sender = 'player', rightMsg = null) {
        if (sender !== 'simultaneous' && (msg === undefined || msg === null || msg === '')) return;
        const entry = { msg: String(msg ?? ''), sender, rightMsg: rightMsg == null ? '' : String(rightMsg), compact: CombatSystem.isCompactLog() };
        if (!this.logContainer) { this._revealLog(entry); return; }   // 戰報 UI 尚未建立/已移除：只記錄，不排隊
        // 🟢 只有「攻擊骰結算序列」的訊息才排隊慢慢播；出牌、技能、提示等其他訊息即時顯示
        if (!this._sequenceActive && !this._logBusy()) { this._revealLog(entry); return; }

        this._logQueue.push(entry);
        this._updateSkipBtn();
        this._schedulePump();
    }

    // 🟢 S12-c：無文字的「標記」項目，跟著戰報佇列排隊，播到它的時候才更新畫面（目前用於行動序）。
    // 之後 S14 的攻擊動畫也可以用同樣方式掛在戰報順序上
    markLog(meta) {
        const entry = { msg: '', sender: 'marker', rightMsg: '', marker: meta };
        if (!this.logContainer) { this._revealLog(entry); return; }
        const timed = this._sequenceActive && this._markerDelay(entry) > 0;
        // 沒有訊息在播放／排隊、也不需要佔時間：直接套用
        if (!this._logBusy() && !timed) { this._revealLog(entry); return; }
        this._logQueue.push(entry);
        this._schedulePump();
    }

    _applyMarker(meta) {
        if (meta.type === 'HIT') { this._applyHitMarker(meta.ev); return; }
        if (meta.type === 'BREAK') { this._playBreakFx(meta.target); return; }
        if (meta.type === 'PARRY_FULL') { this._parryFx('full', meta); return; }
        if (meta.type !== 'TURN_ORDER') return;   // HOLD：只佔時間，沒有畫面動作
        this._flowTimeline = meta.done ? null : meta;
        this._drawTimelineBar();
    }

    // ============================================================
    // 🟢 hover 高亮：滑鼠移到角色（佔位、資訊格、意圖圖標、成員面板、行動序圖標）時，
    // 其餘對應的畫面物件一起發亮。觸控裝置沒有 hover，整組略過。
    // ============================================================
    _registerHover(obj, actor) {
        if (this.sys.game.device.input.touch) return;
        if (this._hoverMap.size > 150) {   // 畫面常重建，順手清掉已銷毀物件
            for (const o of [...this._hoverMap.keys()]) if (!o.active) this._hoverMap.delete(o);
        }
        this._hoverMap.set(obj, actor);
        obj.on('pointerover', () => this._setHover(actor, true));
        obj.on('pointerout', () => this._setHover(actor, false));
    }

    _setHover(actor, flag) {
        if (flag) this._hoverActor = actor;
        else if (this._hoverActor === actor) this._hoverActor = null;
        this._paintHover();
    }

    // 畫面重建後呼叫：被銷毀的物件不會發出 pointerout，所以用滑鼠實際位置重新判定
    _applyHover() {
        if (this.sys.game.device.input.touch) {
            this._hoverActor = null;
        } else {
            const over = this.input.hitTestPointer(this.input.activePointer) || [];
            const hit = over.find(o => o.active && this._hoverMap.has(o));
            this._hoverActor = hit ? this._hoverMap.get(hit) : null;
        }
        this._paintHover();
    }

    _paintHover() {
        const a = this._hoverActor;
        (this.partyViews || []).forEach(v => v.setHighlight(v.actor === a));
        (this.enemyDisplays || []).forEach(d => d.view.setHighlight(d.enemy === a));
        (this._timelineIcons || []).forEach(t => t.setHighlight(t.actor === a));
    }

    // 行動序條：結算中依標記顯示「目前與之後」的行動者（已行動的消失、目前者黃框）；其餘時間顯示即時預覽
    _drawTimelineBar() {
        if (this._timelineContainer) { this._timelineContainer.destroy(); this._timelineContainer = null; }
        this._timelineIcons = [];
        const T = L.timeline;
        const c = this.add.container(0, 0);
        this._timelineContainer = c;

        c.add(this.add.text(T.labelX, T.labelY, '行動序', { fontSize: '28px', fill: '#ffffff' }).setOrigin(0.5, 0));
        c.add(this.add.text(T.labelX, T.turnY, `第 ${this.turnCount} 回合`, { fontSize: '24px', fill: '#00ffff' }).setOrigin(0.5, 0));

        const g = this.add.graphics();
        g.lineStyle(4, 0xffffff, 1);
        g.lineBetween(T.lineX1, T.lineY, T.lineX2, T.lineY);
        g.fillStyle(0xffffff, 1);
        g.fillTriangle(T.lineX2 + 14, T.lineY, T.lineX2 - 6, T.lineY - 10, T.lineX2 - 6, T.lineY + 10);
        c.add(g);

        const flow = this._flowTimeline;
        const list = flow ? flow.list : AttackFlowSystem.getTimeline(this.battleCtx);
        list.forEach((e, i) => {
            const isEnemy = e.kind === 'enemy';
            const isCur = !!flow && i === 0;
            const baseW = isCur ? 5 : 2;
            const baseC = isCur ? 0xffff00 : (isEnemy ? 0xff7777 : 0x66ccff);

            const ic = this.add.container(T.startX + i * (T.iconSize + T.gap) + T.iconSize / 2, T.iconY);
            const rect = this.add.rectangle(0, 0, T.iconSize, T.iconSize, isEnemy ? 0x6a3434 : 0x2f4f6a).setStrokeStyle(baseW, baseC);
            const face = isEnemy ? (String(e.who.name).split(' ')[0] || '?') : String(e.who.name).charAt(0);
            ic.add([
                rect,
                this.add.text(0, -2, face, { fontSize: '30px', fill: '#ffffff' }).setOrigin(0.5),
                this.add.text(T.iconSize / 2 - 2, T.iconSize / 2 - 1, String(e.speed), {
                    fontSize: '16px', fill: '#ffff66', backgroundColor: 'rgba(0,0,0,0.7)', padding: { x: 2, y: 0 }
                }).setOrigin(1, 1)
            ]);
            rect.setInteractive();
            this._registerHover(rect, e.who);
            c.add(ic);
            this._timelineIcons.push({
                actor: e.who,
                setHighlight: (f) => {
                    if (!ic.active) return;
                    ic.setScale(f ? 1.15 : 1);
                    rect.setStrokeStyle(f ? 6 : baseW, f ? 0xffffff : baseC);
                    if (f) c.bringToTop(ic);
                }
            });
        });
        this._applyHover();
    }

    // 訊息「真正被看見」的瞬間：寫入歷史、更新收合列/面板。之後的攻擊動畫可以掛在這裡
    _revealLog(entry) {
        if (entry.marker) { this._applyMarker(entry.marker); return; }
        if (!this._logEntries) this._logEntries = [];
        this._logEntries.push(entry);
        if (this._logEntries.length > 200) this._logEntries.shift();
        if (!this.logContainer) return;

        // 收合列：顯示最新一句
        const colors = { player: '#4efa7b', enemy: '#ff8888', simultaneous: '#ffffff', system: '#ffcc00' };
        const line = entry.sender === 'simultaneous' ? `⚡ ${entry.msg} ｜ ${entry.rightMsg}` : entry.msg;
        if (this._logBarText) this._logBarText.setText(line.replace(/\s*\n\s*/g, ' ')).setColor(colors[entry.sender] || '#cccccc');
        this._pokeTicker();

        if (this._logExpanded && this._logContent) {
            const wasAtBottom = this._logScroll >= this._logMaxScroll() - 4;
            this._appendLogBubble(entry);
            if (wasAtBottom) this._setLogScroll(this._logMaxScroll());
        } else {
            this._logUnread += 1;
            this._refreshLogBarLabel();
        }
    }

    // 每則訊息顯示後停留的時間（毫秒）：依字數與播放速度設定決定
    _logDelay(entry) {
        if (entry.marker) return this._markerDelay(entry);
        if (entry.compact) return 0;
        const mult = LOG_SPEEDS[this._logSpeed].mult;
        if (!mult) return 0;
        const len = entry.msg.length + entry.rightMsg.length;
        const base = entry.sender === 'system' ? 160 : 280;
        return Math.min(700, base + len * 5) * mult;
    }

    _pumpLog() {
        while (!this._logPlaying) {
            const entry = this._logQueue.shift();
            if (!entry) {
                this._updateSkipBtn();
                this._onLogIdle();
                return;
            }
            this._revealLog(entry);
            const delay = this._logDelay(entry);
            if (delay > 0) {
                this._logPlaying = true;
                this._updateSkipBtn();
                this._logTimer = this.time.delayedCall(delay, () => {
                    this._logTimer = null;
                    this._logPlaying = false;
                    this._pumpLog();
                });
            }
        }
    }

    _fxOn() { return LOG_SPEEDS[this._logSpeed].mult > 0 && !this._fxSkipping; }
    _fxScale() { return LOG_SPEEDS[this._logSpeed].mult || 1; }
    _hpMs() { return Math.round(260 * this._fxScale()); }

    _markerDelay(entry) {
        const m = entry.marker, mult = LOG_SPEEDS[this._logSpeed].mult;
        if (!m || !mult) return 0;
        if (m.type === 'HIT') return Math.round((m.ev.hold ?? HIT_HOLD_DEFAULT) * mult);
        if (m.type === 'HOLD') return Math.round(m.ms * mult);
        if (m.type === 'BREAK') return Math.round(400 * mult);
        return 0;
    }

    _schedulePump() {
        if (this._pumpScheduled || this._logPlaying) return;
        this._pumpScheduled = true;
        this.time.delayedCall(0, () => {
            this._pumpScheduled = false;
            if (this._logQueue.length > 0 && !this._logPlaying) this._pumpLog();
        });
    }

    _snapshotDisplay() {
        const m = new Map();
        [...this.party, ...this.enemies].forEach(a => m.set(a, CombatSystem.snapshotOf(a)));
        return m;
    }

    _hpOf(actor) {
        const s = this._display && this._display.get(actor);
        return s ? s.hp : actor.hp;
    }

    // 傷害標記播到的瞬間：序列中→更新顯示狀態、重畫、演出；非序列→先收著，下次刷新一起播
    _applyHitMarker(ev) {
        if (!this._display) { this._pendingHits.push(ev); return; }
        this._display.set(ev.target, ev.snap);
        if (!this._fxOn()) return;   // 即時／跳過：只記錄，序列結束時一次對齊
        this._drawUI();
        this._playOneHit(ev);
    }

    _logBusy() {
        return !!this._logPlaying || (!!this._logQueue && this._logQueue.length > 0);
    }

    // 戰報全部播完：補刷畫面 → 收起自動展開的面板 → 執行等待中的動作
    _onLogIdle() {
        this._sequenceActive = false;
        if (this._display) { this._display = null; this._uiDirty = true; }   // 序列結束：畫面對齊真實狀態
        this._flushUI();
        this._pokeTicker();
        if (this._logAutoOpened) {
            this._logAutoOpened = false;
            if (this._logExpanded) this._closeLogPanel();
        }
        const cbs = this._idleCbs.splice(0);
        cbs.forEach(cb => cb());
    }

    // 戰報還在播放就先等；已播完就立刻執行
    whenLogIdle(cb) {
        if (!this._logBusy()) cb();
        else this._idleCbs.push(cb);
    }

    // 標記「接下來的訊息屬於玩家剛觸發的結算序列」：播放時會自動展開戰報面板
    _beginSequence() {
        this._sequenceActive = true;
        if (!this._display) this._display = this._snapshotDisplay();   // 邏輯執行前，先記住畫面上現在的狀態
    }

    // 略過播放：剩下的訊息立刻全部顯示
    _skipLogPlayback() {
        if (!this._logBusy()) return;
        if (this._logTimer) { this._logTimer.remove(false); this._logTimer = null; }
        this._logPlaying = false;
        this._fxSkipping = true;
        while (this._logQueue.length) this._revealLog(this._logQueue.shift());
        this._fxSkipping = false;
        this._updateSkipBtn();
        this._onLogIdle();
    }

    _updateSkipBtn() {
        if (this._skipBtn) this._skipBtn.setVisible(this._logBusy());
    }

    _cycleLogSpeed() {
        const order = ['normal', 'fast', 'instant'];
        this._logSpeed = order[(order.indexOf(this._logSpeed) + 1) % order.length];
        try { localStorage.setItem(LOG_SPEED_KEY, this._logSpeed); } catch (e) { /* 無痕模式等情況存不了就算了 */ }
        this.appendLog(`📜 戰報播放：${LOG_SPEEDS[this._logSpeed].label}`, 'system');
        this.openPauseMenu();
    }

    // 播放期間被要求刷新的畫面，播完才一次補刷（戰鬥已結束時只刷新數字，不重畫手牌與按鈕）
    _flushUI() {
        if (!this._uiDirty) return;
        this._uiDirty = false;
        if (this._battleOver) { this._drawUI(); return; }
        this._drawHandUI();
        this._drawSpeedRerollButton();
        this._drawUI();
    }

    toggleLogPanel() {
        this._logAutoOpened = false;   // 玩家手動操作後，不再由程式自動收起
        if (this._logExpanded) this._closeLogPanel();
        else this._openLogPanel();
    }

    _openLogPanel() {
        const cfg = L.log;
        this._logExpanded = true;
        this._logUnread = 0;
        this._refreshLogBarLabel();

        const panel = this.add.container(0, 0).setDepth(1300);
        const bg = this.add.rectangle(cfg.panelX, cfg.panelY, cfg.panelW, cfg.panelH, 0x0f0f14, 0.95)
            .setOrigin(0, 0).setStrokeStyle(S(1), 0x444455).setInteractive();
        bg.on('pointerdown', (p) => { this._logDrag = { y: p.y, scroll: this._logScroll }; });
        panel.add(bg);

        const pad = 16;
        this._logView = { x: cfg.panelX + pad, y: cfg.panelY + pad, w: cfg.panelW - pad * 2 - 56, h: cfg.panelH - pad * 2 };
        const content = this.add.container(this._logView.x, this._logView.y);
        panel.add(content);

        const maskGfx = this.make.graphics({ x: 0, y: 0, add: false });
        maskGfx.fillStyle(0xffffff);
        maskGfx.fillRect(this._logView.x, this._logView.y, this._logView.w, this._logView.h);
        content.setMask(maskGfx.createGeometryMask());
        this._logMaskGfx = maskGfx;

        const btnX = cfg.panelX + cfg.panelW - 32;
        const upBtn = this.add.text(btnX, cfg.panelY + 40, '▲', { fontSize: px(20), fill: '#66ccff', backgroundColor: '#222', padding: { x: S(6), y: S(4) } })
            .setOrigin(0.5).setInteractive({ useHandCursor: true }).on('pointerdown', () => this._setLogScroll(this._logScroll - 120));
        const downBtn = this.add.text(btnX, cfg.panelY + cfg.panelH - 40, '▼', { fontSize: px(20), fill: '#66ccff', backgroundColor: '#222', padding: { x: S(6), y: S(4) } })
            .setOrigin(0.5).setInteractive({ useHandCursor: true }).on('pointerdown', () => this._setLogScroll(this._logScroll + 120));
        panel.add([upBtn, downBtn]);

        this._logPanel = panel;
        this._logContent = content;
        this._logContentH = 0;
        this._logScroll = 0;
        this._logDrag = null;

        // 只重建最近 60 則；之後新訊息用「追加」方式，避免每則訊息都重建整個面板
        this._logEntries.slice(-60).forEach(e => this._appendLogBubble(e));
        this._setLogScroll(this._logMaxScroll());

        this._logWheelHandler = (pointer, objs, dx, dy) => {
            if (this._deckSession || !this._logPanel) return;
            if (pointer.x < cfg.panelX || pointer.x > cfg.panelX + cfg.panelW ||
                pointer.y < cfg.panelY || pointer.y > cfg.panelY + cfg.panelH) return;
            this._setLogScroll(this._logScroll + dy * 0.6);
        };
        this._logMoveHandler = (p) => {
            if (this._logDrag && p.isDown) this._setLogScroll(this._logDrag.scroll - (p.y - this._logDrag.y));
        };
        this._logUpHandler = () => { this._logDrag = null; };
        this.input.on('wheel', this._logWheelHandler);
        this.input.on('pointermove', this._logMoveHandler);
        this.input.on('pointerup', this._logUpHandler);
        this.input.on('pointerupoutside', this._logUpHandler);
    }

    _closeLogPanel() {
        this._logExpanded = false;
        if (this._logWheelHandler) { this.input.off('wheel', this._logWheelHandler); this._logWheelHandler = null; }
        if (this._logMoveHandler) { this.input.off('pointermove', this._logMoveHandler); this._logMoveHandler = null; }
        if (this._logUpHandler) {
            this.input.off('pointerup', this._logUpHandler);
            this.input.off('pointerupoutside', this._logUpHandler);
            this._logUpHandler = null;
        }
        if (this._logPanel) { this._logPanel.destroy(); this._logPanel = null; }
        if (this._logMaskGfx) { this._logMaskGfx.destroy(); this._logMaskGfx = null; }
        this._logContent = null;
        this._logDrag = null;
        this._refreshLogBarLabel();
    }

    _logMaxScroll() {
        if (!this._logView) return 0;
        return Math.max(0, (this._logContentH || 0) - this._logView.h);
    }

    _setLogScroll(v) {
        if (!this._logContent) return;
        this._logScroll = Phaser.Math.Clamp(v, 0, this._logMaxScroll());
        this._logContent.y = this._logView.y - this._logScroll;
    }

    // 在面板底部追加一則訊息（氣泡樣式與舊 DOM 版相同：玩家靠左綠、敵人靠右紅、系統置中黃、同時行動左右各半）
    _appendLogBubble(entry) {
        const content = this._logContent;
        if (!content) return;
        const W = this._logView.w;
        const y0 = this._logContentH;

        const makeBubble = (text, wrapW, fill, bgColor, stroke) => {
            const t = this.add.text(12, 6, text, {
                fontSize: px(11), fill, wordWrap: { width: wrapW - 24 }, padding: { x: 0, y: 2 }
            });
            const w = Math.min(wrapW, Math.ceil(t.width) + 24);
            const h = Math.ceil(t.height) + 12;
            const bg = this.add.rectangle(0, 0, w, h, bgColor, 1).setOrigin(0, 0).setStrokeStyle(S(1), stroke);
            const g = this.add.container(0, y0);
            g.add([bg, t]);
            content.add(g);
            return { g, w, h };
        };

        let rowH = 0;
        if (entry.sender === 'enemy') {
            const b = makeBubble(entry.msg, W * 0.75, '#ff6666', 0x3d1c1c, 0xff4444);
            b.g.x = W - b.w; rowH = b.h;
        } else if (entry.sender === 'simultaneous') {
            const p = makeBubble(`⚡ 玩家: ${entry.msg}`, W * 0.48, '#4efa7b', 0x1a382b, 0x00ffaa);
            const e = makeBubble(`⚡ 敵人: ${entry.rightMsg}`, W * 0.48, '#ff6666', 0x3d1c1c, 0xff4444);
            e.g.x = W - e.w; rowH = Math.max(p.h, e.h);
        } else if (entry.sender === 'system') {
            const b = makeBubble(entry.msg, W * 0.9, '#ffcc00', 0x2a2610, 0x6b5a00);
            b.g.x = (W - b.w) / 2; rowH = b.h;
        } else {
            const b = makeBubble(entry.msg, W * 0.75, '#4efa7b', 0x1a382b, 0x00ffaa);
            rowH = b.h;
        }
        this._logContentH = y0 + rowH + 8;
    }

    // 🟢 清除戰報 UI，避免切換場景後殘留
    removeChatLogUI() {
        if (this._tickerTimer) { this._tickerTimer.remove(false); this._tickerTimer = null; }
        if (this._tickerGroup) this.tweens.killTweensOf(this._tickerGroup);
        if (this._logTimer) { this._logTimer.remove(false); this._logTimer = null; }
        this._logPlaying = false;
        this._logQueue = [];
        this._idleCbs = [];
        if (this._skipKeyHandler && this.input.keyboard) {
            this.input.keyboard.off('keydown-SPACE', this._skipKeyHandler);
            this._skipKeyHandler = null;
        }
        this._closeLogPanel();
        if (this.logContainer) { this.logContainer.destroy(); this.logContainer = null; }
        this._logBarLabel = null;
        this._logBarText = null;
        this._skipBtn = null;
        this._tickerGroup = null;
    }

    createButton(x, y, text, callback) {
        return this.add.text(x, y, `[ ${text} ]`, {
            fontSize: px(15), fill: '#00ffff', backgroundColor: '#222', padding: { x: S(6), y: S(4) }
        }).setInteractive({ useHandCursor: true }).on('pointerdown', callback);
    }

    // 圓形按鈕：cfg = { x, y, r, font }；回傳 container（含 circleObj / labelObj / baseColor）
    createRoundButton(cfg, label, color, callback) {
        const c = this.add.container(cfg.x, cfg.y);
        const circle = this.add.circle(0, 0, cfg.r, color).setStrokeStyle(3, 0xffffff, 0.8);
        circle.setInteractive(new Phaser.Geom.Circle(cfg.r, cfg.r, cfg.r), Phaser.Geom.Circle.Contains);
        if (circle.input) circle.input.cursor = 'pointer';
        circle.on('pointerdown', callback);
        const text = this.add.text(0, 0, label, {
            fontSize: `${cfg.font}px`, fill: '#ffffff', align: 'center', lineSpacing: 4
        }).setOrigin(0.5);
        c.add([circle, text]);
        c.circleObj = circle;
        c.labelObj = text;
        c.baseColor = color;
        return c;
    }

    // 資訊圈（牌庫、金幣、棄牌）：只顯示不互動，setValue 更新數字
    createInfoCircle(cfg, title) {
        const c = this.add.container(cfg.x, cfg.y);
        const circle = this.add.circle(0, 0, cfg.r, 0x333344).setStrokeStyle(2, 0x666688);
        const text = this.add.text(0, 0, `${title}\n0`, {
            fontSize: `${cfg.font}px`, fill: '#ffffff', align: 'center', lineSpacing: 2
        }).setOrigin(0.5);
        c.add([circle, text]);
        c.setValue = (v) => text.setText(`${title}\n${v}`);
        return c;
    }

    openDicePicker(title, onChosen) {
        this._dicePickerOnChosen = onChosen;
        this.dicePickerSession.setTitle(title);
        this.dicePickerSession.show();
    }

    // 🟢 S10.5：每位成員各自的主動技能（按鈕在成員面板上），冷卻各自計算
    useMemberSkill(member) {
        if (this._battleOver || this.isPickingTarget || this.rerollPromptContainer || this._logBusy() || this._stepPaused) return;
        if (member.hp <= 0) return;

        const multi = this.party.length > 1;
        const say = (m) => this.appendLog(multi ? `[${member.name}] ${m}` : m, 'player');

        // 第一步：檢查是否可以使用主動技能
        const checkResult = BattleFlowSystem.canUseActiveSkill(member);
        if (!checkResult.canUse) {
            this.appendLog(multi ? `[${member.name}] ${checkResult.reason}` : checkResult.reason, 'system');
            return;
        }

        // 第二步：角色有自訂的 useActiveSkill 就直接呼叫
        if (typeof member.useActiveSkill === 'function') {
            const run = (target) => {
                member.useActiveSkill(CombatSystem, say, { target, enemies: this.enemies, scene: this });
                CombatSystem.tickActionDOT(member, say);
                this.updateUI();
                this.checkBattleEnd();
                this.offerFollowUp();
            };
            // 技能需要指定敵人（遊俠射擊）：沿用出牌的目標選擇規則
            const scope = typeof member.getActiveSkillScope === 'function' ? member.getActiveSkillScope() : null;
            if (scope === 'SINGLE_ENEMY') {
                const { needsTarget, aliveEnemies } = CardPlaySystem.analyzeCardScope({ scope }, this.enemies, this.party);
                if (needsTarget) {
                    const session = UIInteractionSystem.createTargetPickerSession(
                        this, this.enemies, aliveEnemies,
                        (target) => { this.uiTargetPickerSession = null; run(target); });
                    this.uiTargetPickerSession = session;
                    session.show();
                    return;
                }
                run(aliveEnemies[0] || null);
                return;
            }
            run(null);
            return;
        }

        // 第三步：否則顯示定骰選擇器（再按一次同一位成員的按鈕就收起）
        const picker = this.dicePickerSession;
        const visible = picker.container && picker.container.visible;
        if (visible && this._skillPickerMember === member) {
            picker.hide();
            this._skillPickerMember = null;
            return;
        }
        this._skillPickerMember = member;
        this.openDicePicker(`請選擇 ${member.name} 下一次攻擊骰的指定數字 (1~6):`, null);
    }

    // 🟢 E2：成員 EX 技能（點成員面板頭像）。與出卡片相同的鎖定條件，只能在準備階段使用
    useMemberEx(member) {
        if (this._battleOver || this.isPickingTarget || this.rerollPromptContainer
            || this._logBusy() || this._stepPaused || this._attackFlowRunning) return;
        this._sequenceActive = false;
        const reason = ExSystem.canUse(member, this.enemies);
        if (reason) { this.appendLog(reason, 'system'); return; }
        ExSystem.use(CombatSystem, member, this.battleCtx, this);
        this.renderHandUI();
        this.updateUI();
        this.checkBattleEnd();
        this.offerFollowUp();
    }

    // 🟢 Q1：招架（準備階段切換）。與出牌相同的鎖定條件
    toggleGuard(member) {
        if (this._battleOver || this.isPickingTarget || this.rerollPromptContainer
            || this._logBusy() || this._stepPaused || this._attackFlowRunning) return;
        this._sequenceActive = false;
        GuardSystem.toggle(member, (m, s) => this.appendLog(m, s));
        this.updateUI();
    }

    // 成員倒下：卡片留在牌堆（由 canPlayCard 擋下），戰後才移除；隊長倒下時由下一位存活成員接手畫面上的 hero（S5 起不再需要）
    onMemberDeath(member) {
        if (this.party.every(m => m.hp <= 0)) return;   // 全滅由 checkBattleEnd 處理
        this.appendLog(`💀 ${member.name} 倒下了！名下卡片無法使用，戰鬥結束後永久移除`, 'system');
        if (member === this.hero) {
            const next = this.party.find(m => m.hp > 0);
            if (next) { this.hero = next; this.battleCtx.hero = next; }
        }
        this.renderHandUI();
        this.updateUI();
    }

    // 戰後：死亡成員永久離隊
    _settleParty() {
        const dead = gameState.removeDeadMembers();
        dead.forEach(m => this.appendLog(`🪦 ${m.name} 永久離開了隊伍，名下卡片一併消失`, 'system'));
        this.party = gameState.party;
        this.hero = this.party[0] || this.hero;
    }

    startNewTurn() {
        // 检查战斗是否已结束
        if (this.enemies.every(e => e.hp <= 0) || this.party.every(m => m.hp <= 0)) return;

        this.turnCount += 1;
        this._redrawUsedThisTurn = false;
        // 委托给 BattleFlowSystem 处理回合初始化业务逻辑
        BattleFlowSystem.initializeTurn(
            this.party,
            this.enemies,
            this.turnCount,
            this.deckSys,
            this.battleCtx,
            (m, sender) => this.appendLog(m, sender)
        );
        if (this.turnCount === 1) this._skipLogPlayback();   // 開場訊息直接顯示，不讓玩家一進戰鬥就乾等
        if (this.checkBattleEnd()) return;
        // 更新 UI
        this.renderHandUI();
        this.renderSpeedRerollButton();
        this.updateUI();
    }

    // 🟢 戰報逐行播放期間，畫面數字（血量/手牌/敵人資訊/按鈕）先不更新，播完由 _flushUI 一次補刷，
    // 避免「血量已經扣了，戰報還在講上一句」的不同步。下面三個是對外入口，真正繪製在 _draw* 內
    updateUI() {
        if (this._logBusy()) { this._uiDirty = true; return; }
        this._drawUI();
    }

    renderHandUI() {
        if (this._logBusy()) { this._uiDirty = true; return; }
        this._drawHandUI();
    }

    renderSpeedRerollButton() {
        if (this._logBusy()) { this._uiDirty = true; return; }
        this._drawSpeedRerollButton();
    }

    _drawSpeedRerollButton() {
        if (this.speedRerollBtn) { this.speedRerollBtn.destroy(); this.speedRerollBtn = null; }
        if (this._battleOver) return;

        const rerollsLeft = BattleFlowSystem.getSpeedRerollsRemaining(this.team);
        if (rerollsLeft <= 0) return;

        this.speedRerollBtn = this.createRoundButton(L.speedRerollBtn, `重骰\n速度\n×${rerollsLeft}`, 0x2a6a9a, () => {
            if (this.isPickingTarget || this.rerollPromptContainer || this._logBusy() || this._stepPaused) return;
            BattleFlowSystem.consumeSpeedReroll(this.team);
            const alive = this.party.filter(m => m.hp > 0);
            alive.forEach(m => { m.speedRoll = Phaser.Math.Between(1, 6); });
            this.battleCtx.playerSpeedDice = CombatSystem.getMemberSpeed(CombatSystem.getLead());
            const result = alive.length > 1
                ? alive.map(m => `${m.name}[${CombatSystem.getMemberSpeed(m)}]`).join(' ')
                : `[ ${this.battleCtx.playerSpeedDice} ]`;
            this.appendLog(`🔄 重骰速度骰：${alive.length > 1 ? '全員重擲，' : ''}新結果 ${result}`, 'system');
            this.renderSpeedRerollButton();
            this.updateUI();
        });
    }

    // 🟢 手牌：每張卡一個小容器；張數多時自動縮小間距（重疊），滑鼠移上去放大並浮到最上層
    _drawHandUI() {
        if (this._battleOver) return;
        if (this.handContainer) this.handContainer.destroy();
        this.handContainer = this.add.container(0, 0);

        const hand = this.deckSys.hand;
        const n = hand.length;
        if (n === 0) return;

        const { cardW, cardH, step, areaW, centerY } = L.hand;
        const actualStep = n > 1 ? Math.min(step, (areaW - cardW) / (n - 1)) : 0;
        const totalW = cardW + (n - 1) * actualStep;
        const startX = L.hand.startX;

        hand.forEach((card, index) => {
            const owner = CardPlaySystem.getOwner(card, this.party, this.hero);
            const ownerDead = !!owner && owner.hp <= 0;   // 持有者倒下：卡片無法使用，變暗
            const { cost: effCost, isFreeFirstCard } = CombatSystem.getDisplayCost(card, owner, this.battleCtx);
            const cardContainer = this.add.container(startX + index * actualStep, centerY);

            const bg = this.add.rectangle(0, 0, cardW, cardH, ownerDead ? 0x1c1c1c : 0x333333)
                .setStrokeStyle(S(2), ownerDead ? 0x555555 : 0x00ffff)
                .setInteractive({ useHandCursor: true })
                .on('pointerdown', () => this.playCard(index))
                .on('pointerover', () => { cardContainer.setScale(1.08); this.handContainer.bringToTop(cardContainer); })
                .on('pointerout', () => { cardContainer.setScale(1); });

            const title = this.add.text(-cardW / 2 + 12, -cardH / 2 + 12, `${card.name} (${effCost}費${isFreeFirstCard ? '🏅' : ''})`, {
                fontSize: px(12), fill: ownerDead ? '#777777' : '#fff', wordWrap: { width: cardW - 24 }
            });
            const desc = this.add.text(-cardW / 2 + 12, -cardH / 2 + 82, card.desc, {
                fontSize: px(10), fill: ownerDead ? '#555555' : '#aaa', wordWrap: { width: cardW - 24, useAdvancedWrap: true }
            });

            cardContainer.add([bg, title, desc]);
            // 多人時在卡片右下角標示持有者（單人維持原樣）
            if (this.party.length > 1 && owner) {
                cardContainer.add(this.add.text(cardW / 2 - 10, cardH / 2 - 8, `${ownerDead ? '💀' : '👤'}${owner.name}`, {
                    fontSize: px(L.hand.badgeFont), fill: ownerDead ? '#777777' : '#ffcc66'
                }).setOrigin(1, 1));
            }
            this.handContainer.add(cardContainer);
        });
    }

    // ============================================================
    // 🟢 敵人資訊（維持文字版）：右欄由上往下堆疊，每格高度依實際文字高度決定；
    // 總高超過可用空間時整組等比例縮小，避免壓到下方手牌
    // ============================================================

    // ============================================================
    // 🟢 S12-b：敵人 = 中間的佔位（ActorView，含意圖圖標）＋右欄資訊格（EnemyCell）
    // 只顯示存活敵人，死亡後剩下的往上補位；Boss（isBoss）佔位放大、資訊格加寬
    // enemyDisplays 的每一項：{ enemy, view, cell, pickOn(cb), pickOff(), destroy() }
    // ============================================================
    renderEnemyUI() {
        if (this.isPickingTarget) return;
        if (this.enemyDisplays) this.enemyDisplays.forEach(d => d.destroy());
        this.enemyDisplays = [];

        const A = L.actors, C = L.enemyCell;
        const alive = this.enemies.filter(e => this._hpOf(e) > 0);
        let cellY = C.y;
        alive.forEach((enemy, idx) => {
            const isBoss = !!enemy.isBoss;
            const pos = this._actorPos('enemy', idx, alive.length);
            const snap = this._display ? this._display.get(enemy) : null;
            const view = new ActorView(this, enemy, {
                kind: 'enemy',
                dead: false,
                x: pos.x, y: pos.y,
                w: A.w, h: A.h, scale: isBoss ? A.bossScale : 1, depth: 5 + idx   // 下方的疊在上方前面
            });
            this._anchorCache.set(enemy, { x: pos.x, y: pos.y, h: view.h });
            view.onClick = () => {
                if (this.isPickingTarget || this.rerollPromptContainer || this._logBusy()) return;
                this.toggleEnemyStatusPanel(enemy);
            };
            const intentInfo = getIntentIcon(enemy);
            view.setIntent(intentInfo, CombatSystem.getIntentDisplayDesc(enemy));
            view.setParryWarn(intentInfo && intentInfo.parry === 'purple');

            const cellW = isBoss ? C.wBoss : C.w;
            const cell = EnemyCell.draw(this, enemy, C.right - cellW, cellY,
                { w: cellW, h: C.h, stripH: C.stripH, font: C.font,
                  fromHp: this._takeShownHp(enemy, snap ? snap.hp : enemy.hp), hpMs: this._hpMs(), shown: snap,
                  statusItems: this.getEnemyStatusItems(enemy).filter(i => !i.hide),
                  onStatusClick: () => view.click() }, view);
            cellY += C.h + C.gap;
            view.hitObjects().forEach(o => this._registerHover(o, enemy));
            (cell.hoverObjects || []).forEach(o => this._registerHover(o, enemy));

            this.enemyDisplays.push({
                enemy, view, cell,
                pickOn: (cb) => view.pickOn(cb),
                pickOff: () => view.pickOff(),
                destroy: () => { view.destroy(); cell.destroy(); }
            });
        });
        this._applyHover();
    }

    // 我方佔位（ActorView）：位置固定對應隊伍順序，倒下的留在原位變暗
    renderPartyActors() {
        if (this.isPickingTarget) return;
        (this.partyViews || []).forEach(v => v.destroy());
        this.partyViews = [];

        const A = L.actors;
        const multi = this.party.length > 1;
        const { all, ids } = this._computeTargeted();
        this.party.forEach((m, i) => {
            const pos = this._actorPos('party', i, this.party.length);
            const snap = this._display ? this._display.get(m) : null;
            const hpNow = snap ? snap.hp : m.hp;
            const view = new ActorView(this, m, {
                kind: 'member',
                dead: hpNow <= 0,
                x: pos.x, y: pos.y,
                w: A.w, h: A.h, depth: 5 + i
            });
            this._anchorCache.set(m, { x: pos.x, y: pos.y, h: view.h });
            view.setTargeted(multi && hpNow > 0 && (all || ids.has(m.id)));
            view.onClick = () => this.toggleStatusPanel(m);
            view.hitObjects().forEach(o => this._registerHover(o, m));
            this.partyViews.push(view);
        });
        this._applyHover();
    }

    // 存活敵人本回合意圖鎖定了誰（全體招式＝全員）
    _computeTargeted() {
        const ids = new Set();
        let all = false;
        this.enemies.forEach(e => {
            const it = e.hp > 0 && e.currentIntent;
            if (!it || it.type === 'STUNNED') return;
            if (it.scope === 'ALL') all = true;
            else if (it.targetId) ids.add(it.targetId);
        });
        return { all, ids };
    }

    // 佔位座標：side 是 'party' 或 'enemy'，i 是第幾位（0 起），n 是該方目前的人數
    _actorPos(side, i, n) {
        const A = L.actors;
        const step = A.stepByCount[Math.min(n, A.stepByCount.length - 1)] || 0;
        return { x: A[side].x + i * A[side].dx, y: A.centerY + (i - (n - 1) / 2) * step };
    }

    // 取得「上次畫面顯示的血量」並記錄這次的；第一次繪製時回傳目前血量（不播動畫）
    _takeShownHp(actor, hpNow = actor.hp) {
        const prev = this._hpShown.get(actor);
        this._hpShown.set(actor, hpNow);
        return prev === undefined ? hpNow : prev;
    }

    _viewOf(actor) {
        const pv = (this.partyViews || []).find(v => v.actor === actor);
        if (pv) return pv;
        const d = (this.enemyDisplays || []).find(x => x.enemy === actor);
        return d ? d.view : null;
    }

    // 畫面刷新時呼叫：把累積的傷害事件依序播出（每筆錯開 120ms）
    _playHitEvents() {
        if (!this._pendingHits || this._pendingHits.length === 0) return;
        const events = this._pendingHits.splice(0);
        if (!this._fxOn()) return;
        const k = this._fxScale();
        events.forEach((ev, i) => this.time.delayedCall(Math.min(i * 120, 1200) * k, () => this._playOneHit(ev)));
    }

    _playOneHit(ev) {
        const a = this._anchorCache.get(ev.target);
        if (!a) return;
        const jitter = (((this._hitSeq = (this._hitSeq || 0) + 1) % 5) - 2) * 12;   // 不用亂數，避免干擾種子測試
        const x = a.x + jitter, y = a.y - a.h * 0.2;
        if (ev.type === 'DODGE') { this._floatText(x, y, '閃避', '#ffee88', 40); return; }
        if (ev.type === 'MISS') { this._floatText(x, y, 'Miss', '#aaaaaa', 44); return; }
        if (ev.type === 'IMMUNE') { this._floatText(x, y, '免疫', '#bbbbbb', 40); return; }
        if (ev.type === 'HEAL') { this._floatText(x, y, `+${ev.amount}`, '#55ee77', 44); return; }
        if (ev.amount > 0) {
            const crit = !!ev.crit;   // 爆擊：黃色大字
            this._floatText(x, y, crit ? `-${ev.amount}!` : `-${ev.amount}`,
                crit ? '#ffe033' : '#ff5555', crit ? 80 : (ev.amount >= 10 ? 60 : 48));
            const v = this._viewOf(ev.target);
            if (v) v.playHit();
        }
        if (ev.blocked > 0) this._floatText(x - 40, y + 36, `🛡${ev.blocked}`, '#8ec9ff', 34);
    }

    // Break 特效掛點：目前只有飄字，S14 演出階段在這裡加慢動作與鏡頭
    _playBreakFx(enemy) {
        if (!this._fxOn()) return;
        const a = this._anchorCache.get(enemy);
        if (!a) return;
        this._floatText(a.x, a.y - a.h * 0.35, 'BREAK!', '#ffcc33', 72);
    }

        // 彈反呈現的唯一掛點：之後換音效、特效只改這裡，判定邏輯不受影響
    // kind: cue(驚嘆號出現) | open(窗口開啟) | close | success | timeout | whiff
    _parryFx(kind, p = {}) {
        const a = p.executor && this._anchorCache.get(p.executor);
        switch (kind) {
            case 'cue':     this._parryMark(p.executor, p.warn ? 0xff9933 : 0xff3333, false); break;   // 橘＝還不能按
            case 'open':    this._parryMark(p.executor, 0xff3333, true); break;                         // 紅＋放大＝現在
            case 'close':   this._clearParryMark(); break;
            case 'success': if (a) this._floatText(a.x, a.y - a.h * 0.5, '彈反！', '#66ff99', 56); break;
            case 'full': {
                const t = this._anchorCache.get(p.attacker);
                if (t && this._fxOn()) this._floatText(t.x, t.y - t.h * 0.4, '完全彈反！', '#ffe066', 72);
                break;
            }
            default: break;   // timeout / whiff：先不做呈現
        }
    }

    _parryMark(executor, color, pop) {
        const a = this._anchorCache.get(executor);
        if (!a) return;
        if (!this._parryMarkObj) {
            const c = this.add.container(a.x, a.y - a.h / 2 - 42).setDepth(1650);
            c.bg = this.add.circle(0, 0, 34, color).setStrokeStyle(4, 0xffffff);
            c.add([c.bg, this.add.text(0, 0, '!', { fontSize: '48px', fill: '#ffffff', fontStyle: 'bold' }).setOrigin(0.5)]);
            this._parryMarkObj = c;
        }
        this._parryMarkObj.bg.setFillStyle(color);
        if (pop) this.tweens.add({ targets: this._parryMarkObj, scale: { from: 1.5, to: 1 }, duration: 120 });
    }

    _clearParryMark() {
        if (this._parryMarkObj) { this._parryMarkObj.destroy(); this._parryMarkObj = null; }
    }

    // 飄字放在場景層（不放進會被重建的容器），所以畫面刷新不會把它清掉
    _floatText(x, y, str, color, size) {
        const k = this._fxScale();
        const t = this.add.text(x, y, str, {
            fontSize: `${size}px`, fill: color, stroke: '#000000', strokeThickness: 6, fontStyle: 'bold'
        }).setOrigin(0.5).setDepth(1100);
        this.tweens.add({ targets: t, y: y - 70, duration: 900 * k, ease: 'Cubic.easeOut' });
        this.tweens.add({ targets: t, alpha: 0, duration: 350 * k, delay: 600 * k, onComplete: () => t.destroy() });
    }

    // ============================================================
    // 🟢 卡牌使用：委托给 CardPlaySystem 处理业务逻辑，
    // BattleScene 只负责显示目标选择 UI 并触发最终结算
    // ============================================================

    playCard(index) {
        if (this.isPickingTarget || this.rerollPromptContainer || this._logBusy()|| this._stepPaused) return;
        this._sequenceActive = false;

        const card = this.deckSys.hand[index];
        if (!card) return;

        // 第一步：验证卡牌是否可以使用（魔力、剑意等）
        const owner = CardPlaySystem.getOwner(card, this.party, this.hero);
        const validation = CardPlaySystem.canPlayCard(card, owner, this.battleCtx);
        if (!validation.valid) {
            this.appendLog(validation.reason, 'system');
            return;
        }

        // 第二步：判断是否需要目标选择
        const { needsTarget, needsAlly, aliveEnemies, allyCandidates } =
            CardPlaySystem.analyzeCardScope(card, this.enemies, this.party);

        // 🟢 S8：友方指定
        if (needsAlly) {
            const allySession = UIInteractionSystem.createAllyActorPickerSession(
                this, allyCandidates, `🤝 [${card.name}]：請選擇一名隊友`,
                (ally) => { this.uiAllyPickerSession = null; this.finalizeCardPlay(index, card, ally); },
                () => { this.uiAllyPickerSession = null; }
            );
            this.uiAllyPickerSession = allySession;
            allySession.show();
            return;
        }

        if (needsTarget) {
            const session = UIInteractionSystem.createTargetPickerSession(
                this, this.enemies, aliveEnemies,
                (target) => { this.uiTargetPickerSession = null; this.finalizeCardPlay(index, card, target, session); }
            );
            this.uiTargetPickerSession = session;
            session.show();
            return;
        }

        // 没有需要选择的目标，直接结算
        const target = (card.scope === 'SINGLE_ENEMY') ? (aliveEnemies[0] || null)
            : (card.scope === 'ALLY_SINGLE') ? (allyCandidates[0] || null)
            : null;
        this.finalizeCardPlay(index, card, target);
    }

    finalizeCardPlay(index, card, target, targetSession) {
        // 如果使用了目标选择 UI，需要关闭它
        if (targetSession) {
            targetSession.destroy();
            this.uiTargetPickerSession = null;
        }

        // 调用 CardPlaySystem 的最终结算方法，传递 this 作为 scene 参数
        CardPlaySystem.finalizeCardPlay(
            this.deckSys,
            CardPlaySystem.getOwner(card, this.party, this.hero),
            card,
            index,
            target,
            this.battleCtx,
            (m, sender) => this.appendLog(m, sender),
            this  // 🟢 新增：传递 scene 参数，以便卡片调用 UI 方法
        );

        // 更新 UI
        this.renderHandUI();
        this.updateUI();
        this.checkBattleEnd();
        this.offerFollowUp();
    }

    // 🟢 S11：棄牌重抽。花 REDRAW_COST 費（全隊魔力），手牌全棄後抽 N+1 張，每回合 1 次
    redrawHand() {
        if (this._battleOver || this.isPickingTarget || this.rerollPromptContainer
            || this._logBusy() || this._stepPaused || this._attackFlowRunning) return;
        this._sequenceActive = false;

        if (this._redrawUsedThisTurn) {
            this.appendLog(`⚠️ 本回合已使用過棄牌重抽`, 'system');
            return;
        }
        const pool = this.team || this.hero;
        if ((pool.mana || 0) < REDRAW_COST) {
            this.appendLog(`⚠️ 魔力不足，無法棄牌重抽 (需要 ${REDRAW_COST} 費)`, 'system');
            return;
        }

        pool.mana -= REDRAW_COST;
        this._redrawUsedThisTurn = true;
        const { discarded, drawn } = this.deckSys.redrawHand();
        this.appendLog(`🔄 棄牌重抽 (-${REDRAW_COST}費)：棄置 ${discarded} 張，抽取 ${drawn} 張`, 'player');
        this.renderHandUI();
        this.updateUI();
    }

    _refreshRedrawBtn() {
        const b = this.redrawBtn;
        if (!b || !b.active) return;
        const pool = this.team || this.hero;
        const usable = !this._redrawUsedThisTurn && (pool.mana || 0) >= REDRAW_COST;
        b.circleObj.setFillStyle(usable ? b.baseColor : 0x333333);
        b.labelObj.setText(this._redrawUsedThisTurn ? `${REDRAW_COST}費\n已用` : `${REDRAW_COST}費\n棄牌`);
        b.labelObj.setColor(usable ? '#ffffff' : '#888888');
    }

// ============================================================
    // 🟢 B2重構：攻擊骰結算改由 AttackFlowSystem 驅動狀態機，
    // BattleScene 只負責畫面互動（顯示目標選擇/重骰確認框）與收尾流程控制
    // ============================================================

    // 🟢 新增：卡片/技能觸發的「偷打」——不比速度、敵方不反應，跟主攻擊流程分開但共用目標選擇UI
    triggerSoloAttack() {
        if (this.isPickingTarget || this.rerollPromptContainer) return;
        this._beginSequence();
        this.runSoloStep(AttackFlowSystem.beginSolo(this.battleCtx));
        
    }

        // 🟢 共用：主攻擊流程與偷打流程的 step 狀態機都靠這個推進，
    // 差異只有 resumeFn（resume/resumeSolo）與 onDone（收尾邏輯），由呼叫端傳入
    _runAttackStep(step, resumeFn, onDone) {
        if (step.type === 'NEED_TARGET') {
            // 等戰報播完、畫面刷新後才跳出選目標（否則敵人清單可能還是舊的，新召喚的敵人會點不到）
            this.whenLogIdle(() => {
                this._uiDirty = true;
                this._flushUI();
                const session = UIInteractionSystem.createTargetPickerSession(
                    this, this.enemies, step.candidates,
                    (target) => { this._beginSequence(); this._runAttackStep(resumeFn({ target }), resumeFn, onDone); }
                );
                session.show();
            });
        } else if (step.type === 'NEED_REROLL_CONFIRM') {
            this.whenLogIdle(() => {
                this.promptAttackDiceReroll(step.actionDice, step.rerollsLeft, (payload) => {
                    this._beginSequence();
                    this._runAttackStep(resumeFn(payload), resumeFn, onDone);
                });
            });
        } else if (step.type === 'WAIT_DELAY') {
            const mult = LOG_SPEEDS[this._logSpeed].mult;
            if (!mult) { this._runAttackStep(resumeFn(), resumeFn, onDone); return; }   // 即時模式：不暫停
            this._stepPaused = true;
            PauseMenu.close(this);
            this.whenLogIdle(() => {
                this._uiDirty = true;
                this._flushUI();   // 這一段的血量在此刷新
                this.time.delayedCall(Math.round(step.ms * mult), () => {
                    this._stepPaused = false;
                    this._beginSequence();
                    this._runAttackStep(resumeFn(), resumeFn, onDone);
                });
            });  
        } else if (step.type === 'NEED_FOLLOWUP') {
            this.whenLogIdle(() => {
                this._uiDirty = true;
                this._flushUI();
                this.promptFollowUp(step, (payload) => {
                    this._beginSequence();
                    this._runAttackStep(resumeFn(payload), resumeFn, onDone);
                });
            });      
        } else if (step.type === 'NEED_SWITCH') {
            this.whenLogIdle(() => {
                this._uiDirty = true;
                this._flushUI();
                this.promptFollowUp({ ...step, stage: 1, targets: [step.target],
                    title: `⚡ 完全彈反！Switch 突襲 → ${step.target.name}（消耗 ${step.cost} AP）` },
                    (payload) => {
                        this._beginSequence();
                        this._runAttackStep(resumeFn(payload), resumeFn, onDone);
                    });
            });
        } else if (step.type === 'NEED_PARRY') {
            this.whenLogIdle(() => {
                this._uiDirty = true;
                this._flushUI();           // 前面的傷害先刷新到畫面
                this._stepPaused = true;   // 窗口期間鎖住出牌、技能、暫停選單
                PauseMenu.close(this);
                this.parryInput.open(step, (parried) => {
                    this._stepPaused = false;
                    this._beginSequence();
                    this._runAttackStep(resumeFn({ parried }), resumeFn, onDone);
                });
            });
        } else if (step.type === 'ACTION_UPDATE') {
            CombatSystem.reapPartyDeaths();
            this.updateUI();
            this._runAttackStep(resumeFn(), resumeFn, onDone);
        } else { // 'DONE'
            onDone();
        }
    }

    runSoloStep(step) {
        this._runAttackStep(
            step,
            (payload) => AttackFlowSystem.resumeSolo(this.battleCtx, payload),
            () => { this.updateUI(); this.checkBattleEnd(); this.offerFollowUp(); }
        );
    }

    resolveAttackPhase() {
        if (this.isPickingTarget || this._attackFlowRunning || this.rerollPromptContainer || this._logBusy()) return;
        this._attackFlowRunning = true;
        this._beginSequence();   // 攻擊結算的訊息會逐行播放
        this.runFlowStep(AttackFlowSystem.begin(this.battleCtx));
    }

    runFlowStep(step) {
        this._runAttackStep(
            step,
            (payload) => AttackFlowSystem.resume(this.battleCtx, payload),
            () => {
                this._attackFlowRunning = false;
                if (!this.checkBattleEnd()) {
                    this.startNewTurn();
                }
            }
        );
    }

    // 🟢 重構：不再遞迴自己呼叫自己，每次只顯示「當下這顆骰」的確認框，
    // 玩家選完後透過 resume() 交還給 AttackFlowSystem 決定要不要再問一次
    promptAttackDiceReroll(actionDice, rerollsLeft, onResolved) {
        if (this.rerollPromptContainer) { this.rerollPromptContainer.destroy(); this.rerollPromptContainer = null; }

        const resolve = onResolved || ((payload) => this.runFlowStep(AttackFlowSystem.resume(this.battleCtx, payload)));

        const session = UIInteractionSystem.createRerollConfirmSession(this, actionDice, rerollsLeft, (payload) => {
            this.rerollPromptContainer = null;
            resolve(payload);
        });
        session.show();
        this.rerollPromptContainer = session.container;
    }

    // 🟢 Q2：限時追擊選人
    promptFollowUp(step, onResolved) {
        const session = UIInteractionSystem.createFollowUpSession(this, {
            ...step,
            party: this.party,
            onChosen: (payload) => onResolved(payload),
            onSkip: () => onResolved({ skip: true })
        });
        session.show();
    }

    // 🟢 Q2：準備階段的行動（卡片、主動技、EX、偷打）結束後，檢查這次行動內有沒有敵人進 Break
    offerFollowUp() {
        if (this._battleOver || this._attackFlowRunning || this.isPickingTarget || this.rerollPromptContainer
            || this.battleCtx._solo || this._followUpBusy) return;
        const step = AttackFlowSystem.beginFollowUp(this.battleCtx);
        if (step.type === 'DONE') return;
        this._followUpBusy = true;
        this._runAttackStep(
            step,
            (payload) => AttackFlowSystem.resumeFollowUp(this.battleCtx, payload),
            () => {
                this._followUpBusy = false;
                this.renderHandUI();
                this.updateUI();
                this.checkBattleEnd();
            }
        );
    }

    checkBattleEnd() {
        if (this._battleOver) return true;   // 已經結算過：避免重複排程獎勵/結算畫面
        CombatSystem.reapPartyDeaths();
        // 使用 BattleFlowSystem 检查战斗状态
        const status = BattleFlowSystem.checkBattleStatus(this.party, this.enemies);

        if (status.status === 'victory') {
            this._battleOver = true;
            this.appendLog(`🎉 區域內所有敵人已被全數擊敗！戰鬥獲勝！`, 'system');

            // 清理战斗作用域的临时统计
            BattleFlowSystem.resolveBattleEnd(status, this.party, this.team);
            this._settleParty();

            // 销毁交互 UI
            if (this.handContainer) this.handContainer.destroy();
            if (this.actionBtn) this.actionBtn.destroy();
            if (this.redrawBtn) { this.redrawBtn.destroy(); this.redrawBtn = null; }
            if (this.skillBtn) this.skillBtn.destroy();
            if (this.speedRerollBtn) { this.speedRerollBtn.destroy(); this.speedRerollBtn = null; }
            if (this.rerollPromptContainer) { this.rerollPromptContainer.destroy(); this.rerollPromptContainer = null; }
            if (this.uiTargetPickerSession) { this.uiTargetPickerSession.destroy(); this.uiTargetPickerSession = null; }
            this.closeStatusPanel();
            // 分流：最終樓層 Boss 戰勝利 → 遊戲通關結算；一般戰鬥勝利 → 獎勵選擇
            // 🟢 等最後幾句戰報播完才進結算畫面
            this.whenLogIdle(() => {
                if (this.isFinalBoss) {
                    this.time.delayedCall(600, () => {
                        this.showVictoryUI();
                    });
                } else {
                    this.time.delayedCall(600, () => {
                        RewardSystem.showRewardUI(this, this.currentStage);
                    });
                }
            });
            return true;
        }

        if (status.status === 'defeat') {
            this._battleOver = true;
            this.appendLog(`💀 勇者倒下了... 遊戲結束！`, 'system');
            this.whenLogIdle(() => {
                this.time.delayedCall(600, () => {
                    this.showGameOverUI();
                });
            });
            return true;
        }

        return false;
    }

    // 🟢 死亡結算畫面
    showGameOverUI() {
        if (this.pauseBtn) this.pauseBtn.destroy();
        // 摧毀底下仍可互動的元素，避免玩家對著覆蓋層背後繼續操作
        if (this.handContainer) this.handContainer.destroy();
        if (this.actionBtn) this.actionBtn.destroy();
        if (this.redrawBtn) { this.redrawBtn.destroy(); this.redrawBtn = null; }
        if (this.skillBtn) this.skillBtn.destroy();
        if (this.dicePickerSession) this.dicePickerSession.hide();

        fullOverlay(this, 0.92).setDepth(3000);
        this.add.text(CX, Y(220), '💀 遊戲結束', { fontSize: px(32), fill: '#ff4444' }).setOrigin(0.5).setDepth(3001);
        this.add.text(CX, Y(270), `勇者倒下於區域 ${gameState.regionsCompleted + 1}/${gameState.regionsPerRun}...`, { fontSize: px(16), fill: '#cccccc' }).setOrigin(0.5).setDepth(3001);

        this.add.text(CX, Y(340), '[ 🏠 回主畫面 ]', {
            fontSize: px(18), fill: '#00ffaa', backgroundColor: '#222', padding: { x: S(14), y: S(8) }
        }).setOrigin(0.5).setDepth(3001)
          .setInteractive({ useHandCursor: true })
          .on('pointerdown', () => this.returnToMainMenuAfterDeath());
    }

    // 🟢 全破結算畫面（僅在打贏最終樓層 Boss 時觸發）
    showVictoryUI() {
        if (this.pauseBtn) this.pauseBtn.destroy();
        fullOverlay(this, 0.92).setDepth(3000);
        this.add.text(CX, Y(200), '🏆 恭喜通關！', { fontSize: px(32), fill: '#ffcc00' }).setOrigin(0.5).setDepth(3001);
        const bossName = (this.enemies && this.enemies[0] && this.enemies[0].name) || '最終首領';
        this.add.text(CX, Y(250), `你成功擊敗了${bossName}，拯救了世界！`, { fontSize: px(16), fill: '#cccccc' }).setOrigin(0.5).setDepth(3001);
        const finalGold = (this.team || this.hero).gold || 0;
        this.add.text(CX, Y(290), `💰 最終金幣：${finalGold}　❤️ 剩餘 HP：${this.hero.hp}/${this.hero.maxHp}`, { fontSize: px(14), fill: '#4efa7b' }).setOrigin(0.5).setDepth(3001);

        this.add.text(CX, Y(360), '[ 🔄 開始新的旅程 ]', {
            fontSize: px(18), fill: '#00ffaa', backgroundColor: '#222', padding: { x: S(14), y: S(8) }
        }).setOrigin(0.5).setDepth(3001)
          .setInteractive({ useHandCursor: true })
          .on('pointerdown', () => this.restartGame());
    }

    // 🟢 死亡後清除本輪進度並返回主畫面，避免直接進入選角畫面
    returnToMainMenuAfterDeath() {
        this.removeChatLogUI();
        gameState.resetToCharacterSelect();
        this.scene.start('MainMenuScene');
        this.scene.stop('BattleScene');
    }

    // 🟢 統一的「重新開始」邏輯：清空戰報、重置全域狀態、回到地圖場景讓玩家重新選角
    restartGame() {
        this.removeChatLogUI();
        gameState.resetToCharacterSelect();   // 🔴 改動：不再直接 initNewGame()（原本會固定角色）
        this.scene.start('MapScene');
        this.scene.stop('BattleScene');
    }

   // js/scenes/BattleScene.js 中的 nextStage() 方法：

    nextStage() {
        this.appendLog(`🗺️ 戰鬥勝利！返回地圖...`, 'system');
        
        this.time.delayedCall(500, () => {
            this.removeChatLogUI();
            if (gameState.currentRegionGraph && this.currentNode) {
                const result = gameState.advanceAfterNode(this.currentNode);
                if (result && result.runComplete) {
                    this.showVictoryUI();
                    return;
                }
            } else {
               // DEBUG.startTestBattle 的測試戰鬥：沒有區域圖，結束後直接回主選單（不動存檔）
               gameState.unloadRun();
               this.scene.start('MainMenuScene');
               this.scene.stop('BattleScene');
               return;
            }
            this.scene.start('MapScene');
            this.scene.stop('BattleScene');
        });
    }

    _drawUI() {
        const t0 = (typeof window !== 'undefined' && window.DEBUG && window.DEBUG.profileUI) ? performance.now() : 0;
        this._drawTimelineBar();

        const pool = this.team || this.hero;
        this.teamBarText.setText(`魔力:${pool.mana || 0}/${CombatSystem.getTeamMaxMana()}`);
        this.goldCircle.setValue(pool.gold || 0);
        this.deckCircle.setValue(this.deckSys.drawPile.length);
        this.discardCircle.setValue(this.deckSys.discardPile.length);

        this._refreshRedrawBtn();
        this._drawMemberPanels();
        this.renderPartyActors();
        this.renderEnemyUI();
        this._playHitEvents();   // 血條已就位，這時才播這一段的飄字與受擊效果
        if (t0) console.log(`🧪 _drawUI ${(performance.now() - t0).toFixed(1)}ms`);
    }

    // 成員面板（左欄由上往下）。點面板看狀態詳情；頭像下的技能鈕是該成員自己的主動技能
    _drawMemberPanels() {
        (this._memberPanels || []).forEach(p => p.destroy());
        this._memberPanels = [];

        const P = L.memberPanel;
        const multi = this.party.length > 1;

        // 被鎖定標示：存活敵人本回合意圖鎖定了誰（全體招式＝全員）
        const { all, ids } = this._computeTargeted();

        this.party.forEach((m, i) => {
            const snap = this._display ? this._display.get(m) : null;
            const hpNow = snap ? snap.hp : m.hp;
            const isTargeted = multi && hpNow > 0 && (all || ids.has(m.id));
            const panel = MemberPanel.draw(this, m, P.x, P.y + i * (P.h + P.gap), P, {
                shown: snap,
                fromHp: this._takeShownHp(m, hpNow),
                hpMs: this._hpMs(),
                isTargeted,
                battleOver: this._battleOver,
                statusItems: this.getHeroStatusItems(m),
                onClick: () => this.toggleStatusPanel(m),
                onSkill: () => this.useMemberSkill(m),
                onEx: () => this.useMemberEx(m),
                guarding: GuardSystem.isGuarding(m),
                onGuard: () => this.toggleGuard(m)
            });
            (panel.hoverObjects || []).forEach(o => this._registerHover(o, m));
            this._memberPanels.push(panel);
        });
    }
}