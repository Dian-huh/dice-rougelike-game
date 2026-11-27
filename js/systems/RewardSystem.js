import { DeckSystem } from './DeckSystem.js';
import {
    REWARD_POOL_DATA,
    REWARD_CATEGORY_NAMES,
    COLLECTION_MILESTONES,
    REWARD_CARD_POOL
} from '../data/rewardPoolData.js';
import { EffectEngine } from './EffectEngine.js';
import { fullOverlay, X, Y, S, px } from '../config/layout.js';
import { UIInteractionSystem } from './UIInteractionSystem.js';
import { CardAssignFlow } from './CardAssignFlow.js';
// ====================================================================
// 🟢 第 2 階段：抽獎邏輯 + UI 重構
//
// 規則對應（獎池一覽.txt）：
//   - 每次固定出現 3 組「不同類別」的獎勵（類別：STAT/BLESSING/CARD/DICE/SPEEDRUN）
//   - 各類別出現機率相同（用均等隨機抽類別，不看類別內容重不重要）
//   - STAT 類別被抽中時，該格獎勵是「隨機2個數值項目」組成一組，一起套用
//   - 玩家可免費刷新一次，之後每次刷新需支付 (20 + 5 * 已付費刷新次數) 金幣
//   - 刷新時盡量避免「跟上一批完全相同的 3 個類別組合」（依既有 learning：
//     只追蹤緊鄰的前一批，不追蹤完整歷史，因類別只有5種，過嚴格會無解）
//   - 收集類（COLLECTION_MILESTONES）不進獎勵池，選擇獎勵後累計次數達標自動觸發
//
// 🟢 版面：UI 座標沿用舊版 850x550 的設計值，統一用 X()/Y()/S()/px() 換算成 1920x1080
// ====================================================================

const ALL_CATEGORIES = ['STAT', 'BLESSING', 'CARD', 'DICE', 'SPEEDRUN'];

export class RewardSystem {

    // ----------------------------------------------------------------
    // 入口：顯示獎勵畫面
    // ----------------------------------------------------------------
    static showRewardUI(scene, stageData) {
        const config = (stageData && stageData.rewardConfig) ? stageData.rewardConfig : { baseGold: 15 };
        const stageName = (stageData && stageData.name) ? stageData.name : '戰鬥';

        if (config.baseGold) {
            const goldBonusPct = scene.team.goldGainBonus || 0;
            const finalGold = Math.round(config.baseGold * (1 + goldBonusPct / 100));
            scene.team.gold = (scene.team.gold || 0) + finalGold;
        }

        // 🟢 修正：extraChoices 現在代表「可多選幾次」，不再撐大候選格數
        const choiceCtx = { extraChoices: 0 };
        EffectEngine.runHook('onRewardScreenOpen', scene.hero, choiceCtx);
        scene._rewardChoicesRemaining = 1 + choiceCtx.extraChoices;
        scene._rewardConfig = config;
        scene._rewardStageName = stageName;

        scene._rewardRerollState = { freeUsed: false, paidCount: 0 };
        scene._rewardPrevCategories = null;

        const batch = this.generateRewardBatch(scene);
        this.renderRewardUI(scene, stageData, config, stageName, batch);
    }

    // ----------------------------------------------------------------
    // 抽獎核心：固定產生 3 組候選（min 是防呆，避免類別數<3時出錯）
    // ----------------------------------------------------------------
    static generateRewardBatch(scene) {
        const slotCount = Math.min(ALL_CATEGORIES.length, 3);
        const categories = this.pickCategories(slotCount, scene._rewardPrevCategories);
        scene._rewardPrevCategories = categories;

        const items = categories.map(cat => this.createRewardSlot(cat, scene));
        return items;
    }

    // 隨機選出 N 個不重複類別；盡量避開跟「上一批」完全相同的組合
    static pickCategories(count, previousCategories) {
        const maxAttempts = 5;
        let picked = null;

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            const pool = [...ALL_CATEGORIES];
            const result = [];
            for (let i = 0; i < count && pool.length > 0; i++) {
                const idx = Math.floor(Math.random() * pool.length);
                result.push(pool[idx]);
                pool.splice(idx, 1);
            }
            picked = result;

            if (!previousCategories) break; // 沒有前一批可比較，直接採用

            const isSameSet = previousCategories.length === result.length &&
                [...previousCategories].sort().join(',') === [...result].sort().join(',');
            if (!isSameSet) break;
            // 若相同，繼續重試；重試達上限就直接採用（機率極低，避免無窮迴圈）
        }

        return picked;
    }

    // 依「權重」從池子中不重複抽出 n 個項目
    static weightedSampleWithoutReplacement(pool, n) {
        const items = [...pool];
        const result = [];
        for (let i = 0; i < n && items.length > 0; i++) {
            const totalWeight = items.reduce((sum, it) => sum + (it.weight || 1), 0);
            let r = Math.random() * totalWeight;
            let idx = 0;
            for (; idx < items.length; idx++) {
                r -= (items[idx].weight || 1);
                if (r <= 0) break;
            }
            idx = Math.min(idx, items.length - 1);
            result.push(items[idx]);
            items.splice(idx, 1);
        }
        return result;
    }

    // ----------------------------------------------------------------
    // 依類別產生單一獎勵格子的顯示資料 { category, title, desc, apply(scene) }
    // ----------------------------------------------------------------
    static createRewardSlot(category, scene) {
        const catLabel = REWARD_CATEGORY_NAMES[category] || category;

        if (category === 'STAT') {
            const picks = this.weightedSampleWithoutReplacement(REWARD_POOL_DATA.STAT, 2);
            const rolled = picks.map(item => ({ item, amount: item.roll ? item.roll() : undefined }));
            const title = `${catLabel} 成長：${rolled.map(r => r.item.name).join(' + ')}`;
            const desc = rolled.map(r => `• ${r.item.desc(r.amount)}`).join('\n');
            return {
                category,
                title,
                desc,
                needsMember: rolled.some(r => r.item.target !== 'TEAM'),   // 🟢 S9：整組都是全隊類時不用選成員
                apply: (s) => {
                    rolled.forEach(r => r.item.apply(s, r.amount));
                }
            };
        }

        if (category === 'BLESSING') {
            const [item] = this.weightedSampleWithoutReplacement(REWARD_POOL_DATA.BLESSING, 1);
            return {
                category,
                title: `${catLabel} ${item.name}`,
                desc: item.desc(),
                needsMember: true,
                apply: (s) => item.apply(s)
            };
        }

        if (category === 'DICE') {
            const [item] = this.weightedSampleWithoutReplacement(REWARD_POOL_DATA.DICE, 1);
            return {
                category,
                title: `${catLabel} ${item.name}`,
                desc: item.desc(),
                apply: (s) => item.apply(s)
            };
        }

        if (category === 'SPEEDRUN') {
            const [item] = this.weightedSampleWithoutReplacement(REWARD_POOL_DATA.SPEEDRUN, 1);
            return {
                category,
                title: `${catLabel} ${item.name}`,
                desc: item.desc(),
                apply: (s) => item.apply(s)
            };
        }

        if (category === 'CARD') {
            const implementedCards = REWARD_CARD_POOL_SAFE_FILTER();
            const [cardDef] = this.weightedSampleWithoutReplacement(implementedCards, 1);
            const displayCost = (typeof cardDef.getCost === 'function') ? cardDef.getCost(scene.hero) : cardDef.cost;
            const costLabel = (typeof cardDef.getCost === 'function')
                ? `(${displayCost}費，依聖痕層數浮動)`
                : `(${displayCost}費)`;

            return {
                category,
                title: `${catLabel} [卡牌] ${cardDef.name}`,
                desc: `${costLabel} ${cardDef.desc}`,
                cardDef,            // 🟢 S9-b：實際分配由 CardAssignFlow 處理（選成員、已滿則替換）
                apply: () => {}
            };
        }

        // 理論上不會發生，防呆用
        return {
            category,
            title: '未知獎勵',
            desc: '',
            apply: () => {}
        };
    }

    // ----------------------------------------------------------------
    // 選擇獎勵後：處理收集類（COLLECTION）里程碑判定
    // ----------------------------------------------------------------
    static handleCollectionProgress(scene, category) {
        const trackedCategories = ['STAT', 'BLESSING', 'CARD'];
        if (!trackedCategories.includes(category)) return;

        scene.team.rewardCounts = scene.team.rewardCounts || { STAT: 0, BLESSING: 0, CARD: 0 };
        scene.team.rewardCounts[category] = (scene.team.rewardCounts[category] || 0) + 1;
        const currentCount = scene.team.rewardCounts[category];

        const milestone = COLLECTION_MILESTONES.find(m => m.category === category && m.threshold === currentCount);
        if (milestone) {
            milestone.apply(scene);
        }
    }

    // ----------------------------------------------------------------
    // UI 渲染（下方座標皆為舊版 850x550 設計值，用 X/Y/S/px 換算）
    // ----------------------------------------------------------------
    static renderRewardUI(scene, stageData, config, stageName, batch) {
        if (scene._rewardContainer) {
            scene._rewardContainer.destroy();
            scene._rewardContainer = null;
        }

        const rewardContainer = scene.add.container(0, 0);
        scene._rewardContainer = rewardContainer;

        const overlay = fullOverlay(scene, 0.9);
        const title = scene.add.text(X(260), Y(40), `🏆 ${stageName} 戰鬥獲勝！`, { fontSize: px(20), fill: '#ffcc00' });
        const subTitle = scene.add.text(X(280), Y(68), `💰 現有金幣: ${scene.team.gold || 0}`, { fontSize: px(13), fill: '#00ffaa' });
        rewardContainer.add([overlay, title, subTitle]);

        // 🟢 新增：多選提示（只有還能選超過1項時才顯示，避免平常畫面多雜訊）
        if ((scene._rewardChoicesRemaining || 1) > 1) {
            const choiceHint = scene.add.text(X(280), Y(88), `🎯 本次還可選擇 ${scene._rewardChoicesRemaining} 項獎勵！`, { fontSize: px(12), fill: '#ffaaff' });
            rewardContainer.add(choiceHint);
        }

        const slotCount = batch.length;
        const totalWidth = slotCount * 200 + (slotCount - 1) * 20;
        const startX = 425 - totalWidth / 2 + 100;   // 舊版座標

        batch.forEach((slot, index) => {
            const x = startX + index * 220;           // 舊版座標

            const cardBg = scene.add.rectangle(X(x), Y(235), S(200), S(190), 0x222233)
                .setStrokeStyle(S(2), 0x00ffff)
                .setInteractive({ useHandCursor: true })
                .on('pointerdown', () => this.onRewardChosen(scene, stageData, slot, batch));

            const nameText = scene.add.text(X(x - 90), Y(150), slot.title, { fontSize: px(13), fill: '#ffffff', wordWrap: { width: S(180) } });
            const descText = scene.add.text(X(x - 90), Y(195), slot.desc, { fontSize: px(11), fill: '#aaaaaa', wordWrap: { width: S(180) }, lineSpacing: S(3) });
            const selectBtn = scene.add.text(X(x - 40), Y(300), '[ 選擇此項 ]', { fontSize: px(13), fill: '#00ffaa' });

            rewardContainer.add([cardBg, nameText, descText, selectBtn]);
        });

        // 🟢 Reroll 按鈕
        const rerollState = scene._rewardRerollState;
        const rerollCost = rerollState.freeUsed ? (20 + 5 * rerollState.paidCount) : 0;
        const rerollLabel = rerollState.freeUsed ? `🔄 刷新獎勵 (💰${rerollCost})` : `🔄 免費刷新獎勵`;

        const rerollBtn = scene.add.text(X(300), Y(385), `[ ${rerollLabel} ]`, {
            fontSize: px(14), fill: '#66ccff', backgroundColor: '#222', padding: { x: S(10), y: S(5) }
        }).setInteractive({ useHandCursor: true })
          .on('pointerdown', () => this.onRerollClicked(scene, stageData, config, stageName));
        rewardContainer.add(rerollBtn);

        const skipBtn = scene.add.text(X(280), Y(425), '[ 🚫 跳過獎勵：換取 +50 金幣 & 恢復 5 HP ]', {
            fontSize: px(14), fill: '#ff6666', backgroundColor: '#222', padding: { x: S(10), y: S(5) }
        }).setInteractive({ useHandCursor: true })
          .on('pointerdown', () => {
              const goldBonusPct = scene.team.goldGainBonus || 0;
              const bonusGold = Math.round(50 * (1 + goldBonusPct / 100));
              scene.team.gold = (scene.team.gold || 0) + bonusGold;
              scene.party.forEach(m => { m.hp = Math.min(m.maxHp, m.hp + 5); });
              scene.appendLog(`🚫 跳過獎勵：獲得 +${bonusGold} 金幣，${scene.party.length > 1 ? '全員' : ''}恢復 5 HP`, 'system');
              rewardContainer.destroy();
              scene._rewardContainer = null;
              if (scene && typeof scene.nextStage === 'function') scene.nextStage();
          });
        rewardContainer.add(skipBtn);

        rewardContainer.setDepth(2000);
    }

    static onRewardChosen(scene, stageData, slot, batch) {
        const finalizeChoice = () => {
            scene._rewardChoicesRemaining -= 1;
            const remainingSlots = batch.filter(s => s !== slot);

            if (scene._rewardChoicesRemaining > 0 && remainingSlots.length > 0) {
                scene.appendLog(`🎁 獎勵已套用！還可以再選擇 ${scene._rewardChoicesRemaining} 項！`, 'system');
                this.renderRewardUI(scene, stageData, scene._rewardConfig, scene._rewardStageName, remainingSlots);
                return;
            }

            if (scene._rewardContainer) {
                scene._rewardContainer.destroy();
                scene._rewardContainer = null;
            }
            if (scene && typeof scene.nextStage === 'function') {
                scene.nextStage();
            }
        };

        // 🟢 S9-b：卡片獎勵走全隊牌組畫面；取消則回到獎勵畫面（不消耗選擇、不計收集）
        if (slot.category === 'CARD') {
            CardAssignFlow.run(scene, {
                party: scene.party,
                deck: scene.deckSys.originalDeck,
                capacity: scene.team.deckCapacity,
                cardDefs: [slot.cardDef],
                depth: 2100,
                onDone: (assigned) => {
                    const a = assigned[0];
                    scene.appendLog(a.replaced
                        ? `🔄 [${a.member.name}] 以 [${a.card.name}] 替換掉 [${a.replaced.name}]！`
                        : `🎁 [${a.member.name}] 獲得新卡片：[${a.card.name}]！`, 'system');
                    this.handleCollectionProgress(scene, slot.category);
                    finalizeChoice();
                },
                onCancel: () => {}
            });
            return;
        }

        const applyTo = (member) => {
            if (scene.party.length > 1 && slot.needsMember) {
                scene.appendLog(`🎯 套用對象：${member.name}`, 'system');
            }
            slot.apply(this.makeApplyCtx(scene, member));
            this.handleCollectionProgress(scene, slot.category);
            finalizeChoice();
        };

        // 需要成員的獎勵先選對象；取消則回到獎勵畫面（不扣次數、不計收集）
        if (slot.needsMember && scene.party.length > 1) {
            const session = UIInteractionSystem.createAllyPickerSession(
                scene, scene.party, `🎁 ${slot.title}：要套用給誰？`,
                (member) => applyTo(member), () => {},
                { center: true, overlay: true, depth: 2100 }
            );
            session.show();
            return;
        }
        applyTo(scene.party[0]);
    }

    // 獎勵 apply 用的 adapter：hero＝被選中的成員（無需選成員的獎勵＝隊長），其餘共用資源走 team
    static makeApplyCtx(scene, member) {
        return {
            hero: member,
            party: scene.party,
            team: scene.team,
            deckSys: scene.deckSys,
            appendLog: (m, sender) => scene.appendLog(m, sender)
        };
    }

    // ----------------------------------------------------------------
    // 🟢 新增：牌組已達上限時，讓玩家選一張現有卡片替換成新卡（或放棄新卡）
    // ----------------------------------------------------------------
    static showCardReplacePicker(scene, newCardDef, onSuccess, onCancel) {
        const container = scene.add.container(0, 0).setDepth(2000);
        scene._rewardContainer = container;

        const overlay = fullOverlay(scene, 0.92);
        const title = scene.add.text(X(60), Y(25),
            `🎴 牌組已達上限 (${scene.deckSys.originalDeck.length}/${scene.hero.deckCapacity})，請選一張現有卡片替換為 [${newCardDef.name}]：`,
            { fontSize: px(13), fill: '#ffcc00', wordWrap: { width: S(730) } });
        container.add([overlay, title]);

        const deck = scene.deckSys.originalDeck;
        const perRow = 5;
        deck.forEach((card, idx) => {
            const col = idx % perRow;
            const row = Math.floor(idx / perRow);
            const x = 90 + col * 140;   // 舊版座標
            const y = 90 + row * 85;

            const cardBg = scene.add.rectangle(X(x), Y(y), S(120), S(65), 0x222233)
                .setStrokeStyle(S(2), 0x00ffff)
                .setInteractive({ useHandCursor: true });
            const nameText = scene.add.text(X(x - 55), Y(y - 25), card.name, { fontSize: px(12), fill: '#fff', wordWrap: { width: S(110) } });

            cardBg.on('pointerdown', () => {
                deck.splice(idx, 1);
                deck.push(newCardDef);
                scene.appendLog(`🔄 以 [${newCardDef.name}] 替換掉 [${card.name}]！`, 'system');
                container.destroy();
                scene._rewardContainer = null;
                onSuccess();
            });

            container.add([cardBg, nameText]);
        });

        const cancelBtn = scene.add.text(X(320), Y(500), '[ 🚫 放棄這張新卡片 ]', {
            fontSize: px(13), fill: '#ff6666', backgroundColor: '#222', padding: { x: S(10), y: S(5) }
        }).setInteractive({ useHandCursor: true })
          .on('pointerdown', () => {
              scene.appendLog(`🚫 放棄了新卡片 [${newCardDef.name}]`, 'system');
              container.destroy();
              scene._rewardContainer = null;
              onCancel();
          });
        container.add(cancelBtn);
    }

    static onRerollClicked(scene, stageData, config, stageName) {
        const rerollState = scene._rewardRerollState;

        if (!rerollState.freeUsed) {
            rerollState.freeUsed = true;
        } else {
            const cost = 20 + 5 * rerollState.paidCount;
            if ((scene.team.gold || 0) < cost) {
                scene.appendLog(`⚠️ 金幣不足，無法刷新獎勵 (需要 ${cost} 金幣)`, 'system');
                return;
            }
            scene.team.gold -= cost;
            rerollState.paidCount += 1;
        }

        const batch = this.generateRewardBatch(scene);   // 🟢 拿掉 extraChoices 參數
        this.renderRewardUI(scene, stageData, config, stageName, batch);
    }
}

// ----------------------------------------------------------------
// 內部工具：過濾出「已實作」的卡片獎勵（implemented !== false）
// ----------------------------------------------------------------
function REWARD_CARD_POOL_SAFE_FILTER() {
    return REWARD_CARD_POOL.filter(c => c.implemented !== false && !c.hidden);
}