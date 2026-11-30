import {
    REWARD_POOL_DATA,
    REWARD_CATEGORY_NAMES,
    COLLECTION_MILESTONES,
    REWARD_CARD_POOL
} from '../data/rewardPoolData.js';
import { EffectEngine } from './EffectEngine.js';
import { fullOverlay, CX, X, Y, S, px } from '../config/layout.js';
import { UIInteractionSystem } from './UIInteractionSystem.js';
import { CardAssignFlow } from './CardAssignFlow.js';
// ====================================================================
// 獎勵系統
//
// 規則對應（獎池一覽.txt）：
//   - 每次固定出現 3 組「不同類別」的獎勵（STAT/BLESSING/CARD/DICE/SPEEDRUN），類別機率相同
//   - STAT 類別是「隨機2個數值項目」一組，一起套用
//   - 玩家可免費刷新一次，之後每次 (20 + 5 * 已付費刷新次數) 金幣；刷新時避開與上一批完全相同的類別組合
//   - 收集類（COLLECTION_MILESTONES）不進獎池，選擇後累計次數達標自動觸發
//
// 🟢 S10-b：狀態集中在 scene._rewardSession，資料一律從 session.host 讀取
//   host = { party, team, deckSys, hero, appendLog }
//     戰鬥：host 就是 BattleScene 本身；地圖：RecruitFlow.makeHost()
//   session 欄位：
//     remaining/total   還能選幾次 / 總次數
//     sameBatch         true＝從同一批剩下的格子再選（機會之門）；false＝每選完重抽新的一批（招募獎勵）
//     lockMember        招募獎勵：個人類獎勵固定套用在這位成員（全隊效果仍作用在 team）
//     allowSkip         是否有「跳過獎勵」按鈕
//     countCollection   是否計入收集里程碑
//     rerollState       { freeUsed, paidCount }：整個 session 共用一份
//     onDone()          全部選完或跳過時呼叫
//
// 🟢 版面：UI 座標沿用舊版 850x550 的設計值，統一用 X()/Y()/S()/px() 換算成 1920x1080
// ====================================================================

const ALL_CATEGORIES = ['STAT', 'BLESSING', 'CARD', 'DICE', 'SPEEDRUN'];

export class RewardSystem {

    // ----------------------------------------------------------------
    // 入口 A：戰鬥獎勵（簽名與舊版相容）。opts 供地圖上的「無候選人謝禮」使用：
    //   opts.host / opts.title / opts.onDone
    // ----------------------------------------------------------------
    static showRewardUI(scene, stageData, opts = {}) {
        const host = opts.host || scene;
        const config = (stageData && stageData.rewardConfig) ? stageData.rewardConfig : { baseGold: 15 };
        const stageName = (stageData && stageData.name) ? stageData.name : '戰鬥';

        let goldGained = 0;
        if (config.baseGold) {
            const goldBonusPct = host.team.goldGainBonus || 0;
            goldGained = Math.round(config.baseGold * (1 + goldBonusPct / 100));
            host.team.gold = (host.team.gold || 0) + goldGained;
        }

        // extraChoices 代表「可多選幾次」，不撐大候選格數
        const choiceCtx = { extraChoices: 0 };
        EffectEngine.runHook('onRewardScreenOpen', host.team, choiceCtx);
        const picks = 1 + choiceCtx.extraChoices;

        this._startSession(scene, {
            host, remaining: picks, total: picks,
            sameBatch: true, allowSkip: true, countCollection: true,
            goldGained,
            title: opts.title || `🏆 ${stageName} 戰鬥獲勝！`,
            onDone: opts.onDone || (() => { if (typeof scene.nextStage === 'function') scene.nextStage(); })
        });
    }

    // ----------------------------------------------------------------
    // 入口 B：招募獎勵。opts: host, member, rounds, onDone
    // 每選完一次重抽新的一批；不可跳過、不計入收集；個人類獎勵只套用在 member
    // ----------------------------------------------------------------
    static runRecruitRewards(scene, opts) {
        const rounds = Math.max(1, opts.rounds || 1);
        this._startSession(scene, {
            host: opts.host, lockMember: opts.member,
            remaining: rounds, total: rounds,
            sameBatch: false, allowSkip: false, countCollection: false,
            title: `🤝 ${opts.member.name} 加入隊伍！`,
            onDone: opts.onDone
        });
    }

    static _startSession(scene, cfg) {
        scene._rewardSession = {
            lockMember: null, goldGained: 0, picked: [],
            rerollState: { freeUsed: false, paidCount: 0 },
            prevCategories: null,
            ...cfg
        };
        this.renderRewardUI(scene, this.generateRewardBatch(scene));
    }

    static closeRewardUI(scene) {
        if (scene._rewardContainer) {
            scene._rewardContainer.destroy();
            scene._rewardContainer = null;
        }
        scene._rewardNotice = null;
    }

    // 結束整個獎勵流程：收掉畫面、清 session，再呼叫 onDone
    static finish(scene) {
        const s = scene._rewardSession;
        this.closeRewardUI(scene);
        scene._rewardSession = null;
        if (s && typeof s.onDone === 'function') s.onDone();
    }

    // 畫面底部的短暫提示（地圖沒有戰報，金幣不足等訊息靠這個）
    static notify(scene, msg) {
        const t = scene._rewardNotice;
        if (!t || !t.active) return;
        t.setText(msg);
        if (scene._rewardNoticeTimer) scene._rewardNoticeTimer.remove(false);
        scene._rewardNoticeTimer = scene.time.delayedCall(2000, () => { if (t.active) t.setText(''); });
    }

    // ----------------------------------------------------------------
    // 抽獎核心：固定產生 3 組候選（min 是防呆，避免類別數<3時出錯）
    // ----------------------------------------------------------------
    static generateRewardBatch(scene) {
        const s = scene._rewardSession;
        const slotCount = Math.min(ALL_CATEGORIES.length, 3);
        const categories = this.pickCategories(slotCount, s.prevCategories);
        s.prevCategories = categories;

        const costHero = s.lockMember || s.host.hero;
        return categories.map(cat => this.createRewardSlot(cat, s.host, costHero));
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
    // 依類別產生單一獎勵格子的顯示資料 { category, title, desc, apply(ctx) }
    // costHero：卡片費用顯示（getCost）所依據的成員
    // ----------------------------------------------------------------
    static createRewardSlot(category, host, costHero) {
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
                needsMember: rolled.some(r => r.item.target !== 'TEAM'),   // 整組都是全隊類時不用選成員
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
            const displayCost = (typeof cardDef.getCost === 'function') ? cardDef.getCost(costHero) : cardDef.cost;
            const costLabel = (typeof cardDef.getCost === 'function')
                ? `(${displayCost}費，依聖痕層數浮動)`
                : `(${displayCost}費)`;

            return {
                category,
                title: `${catLabel} [卡牌] ${cardDef.name}`,
                desc: `${costLabel} ${cardDef.desc}`,
                cardDef,            // 實際分配由 CardAssignFlow 處理（選成員、已滿則替換）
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
    // 選擇獎勵後：處理收集類（COLLECTION）里程碑判定（session.countCollection 為 false 時不計）
    // ----------------------------------------------------------------
    static handleCollectionProgress(scene, category) {
        const s = scene._rewardSession;
        if (!s || !s.countCollection) return;
        const trackedCategories = ['STAT', 'BLESSING', 'CARD'];
        if (!trackedCategories.includes(category)) return;

        const host = s.host;
        host.team.rewardCounts = host.team.rewardCounts || { STAT: 0, BLESSING: 0, CARD: 0 };
        host.team.rewardCounts[category] = (host.team.rewardCounts[category] || 0) + 1;
        const currentCount = host.team.rewardCounts[category];

        const milestone = COLLECTION_MILESTONES.find(m => m.category === category && m.threshold === currentCount);
        if (milestone) {
            milestone.apply(host);
        }
    }

    // ----------------------------------------------------------------
    // UI 渲染（下方座標皆為舊版 850x550 設計值，用 X/Y/S/px 換算）
    // ----------------------------------------------------------------
    static renderRewardUI(scene, batch) {
        const s = scene._rewardSession;
        const host = s.host;
        this.closeRewardUI(scene);

        const rewardContainer = scene.add.container(0, 0);
        scene._rewardContainer = rewardContainer;

        const overlay = fullOverlay(scene, 0.9);
        const title = scene.add.text(X(260), Y(40), s.title, { fontSize: px(20), fill: '#ffcc00' });
        const goldNote = s.goldGained > 0 ? `（本次 +${s.goldGained}）` : '';
        const subTitle = scene.add.text(X(280), Y(68), `💰 現有金幣: ${host.team.gold || 0}${goldNote}`, { fontSize: px(13), fill: '#00ffaa' });
        rewardContainer.add([overlay, title, subTitle]);

        if (s.sameBatch) {
            // 多選提示（只有還能選超過1項時才顯示，避免平常畫面多雜訊）
            if (s.remaining > 1) {
                rewardContainer.add(scene.add.text(X(280), Y(88), `🎯 本次還可選擇 ${s.remaining} 項獎勵！`, { fontSize: px(12), fill: '#ffaaff' }));
            }
        } else {
            rewardContainer.add(scene.add.text(X(280), Y(88), `🎯 第 ${s.total - s.remaining + 1} / ${s.total} 次選擇`, { fontSize: px(12), fill: '#ffaaff' }));
            if (s.lockMember) {
                rewardContainer.add(scene.add.text(X(280), Y(108), `個人獎勵只會套用在 ${s.lockMember.name} 身上（全隊效果除外）`, { fontSize: px(12), fill: '#aaddff' }));
            }
        }

        // 已選獎勵清單（畫面左側，卡片左緣之外）
        if (s.picked.length > 0) {
            rewardContainer.add(scene.add.text(24, Y(120), '已選獎勵：\n' + s.picked.map(t => `✔ ${t}`).join('\n'), {
                fontSize: px(10), fill: '#88cc88', wordWrap: { width: 270 }, lineSpacing: S(3)
            }));
        }

        const slotCount = batch.length;
        const totalWidth = slotCount * 200 + (slotCount - 1) * 20;
        const startX = 425 - totalWidth / 2 + 100;   // 舊版座標

        batch.forEach((slot, index) => {
            const x = startX + index * 220;           // 舊版座標

            const cardBg = scene.add.rectangle(X(x), Y(235), S(200), S(190), 0x222233)
                .setStrokeStyle(S(2), 0x00ffff)
                .setInteractive({ useHandCursor: true })
                .on('pointerdown', () => this.onRewardChosen(scene, slot, batch));

            const nameText = scene.add.text(X(x - 90), Y(150), slot.title, { fontSize: px(13), fill: '#ffffff', wordWrap: { width: S(180) } });
            const descText = scene.add.text(X(x - 90), Y(195), slot.desc, { fontSize: px(11), fill: '#aaaaaa', wordWrap: { width: S(180) }, lineSpacing: S(3) });
            const selectBtn = scene.add.text(X(x - 40), Y(300), '[ 選擇此項 ]', { fontSize: px(13), fill: '#00ffaa' });

            rewardContainer.add([cardBg, nameText, descText, selectBtn]);
        });

        // 🟢 Reroll 按鈕
        const rerollState = s.rerollState;
        const rerollCost = rerollState.freeUsed ? (20 + 5 * rerollState.paidCount) : 0;
        const rerollLabel = rerollState.freeUsed ? `🔄 刷新獎勵 (💰${rerollCost})` : `🔄 免費刷新獎勵`;

        const rerollBtn = scene.add.text(X(300), Y(385), `[ ${rerollLabel} ]`, {
            fontSize: px(14), fill: '#66ccff', backgroundColor: '#222', padding: { x: S(10), y: S(5) }
        }).setInteractive({ useHandCursor: true })
          .on('pointerdown', () => this.onRerollClicked(scene));
        rewardContainer.add(rerollBtn);

        if (s.allowSkip) {
            const skipBtn = scene.add.text(X(280), Y(425), '[ 🚫 跳過獎勵：換取 +50 金幣 & 恢復 5 HP ]', {
                fontSize: px(14), fill: '#ff6666', backgroundColor: '#222', padding: { x: S(10), y: S(5) }
            }).setInteractive({ useHandCursor: true })
              .on('pointerdown', () => {
                  const goldBonusPct = host.team.goldGainBonus || 0;
                  const bonusGold = Math.round(50 * (1 + goldBonusPct / 100));
                  host.team.gold = (host.team.gold || 0) + bonusGold;
                  host.party.forEach(m => { m.hp = Math.min(m.maxHp, m.hp + 5); });
                  host.appendLog(`🚫 跳過獎勵：獲得 +${bonusGold} 金幣，${host.party.length > 1 ? '全員' : ''}恢復 5 HP`, 'system');
                  this.finish(scene);
              });
            rewardContainer.add(skipBtn);
        }

        // 短暫提示（金幣不足等）
        const notice = scene.add.text(CX, Y(480), '', { fontSize: px(13), fill: '#ff8888' }).setOrigin(0.5);
        scene._rewardNotice = notice;
        rewardContainer.add(notice);

        rewardContainer.setDepth(2000);
    }

    static onRewardChosen(scene, slot, batch) {
        const s = scene._rewardSession;
        if (!s) return;
        const host = s.host;

        const finalizeChoice = () => {
            s.picked.push(slot.title);
            s.remaining -= 1;

            if (s.remaining > 0) {
                host.appendLog(`🎁 獎勵已套用！還可以再選擇 ${s.remaining} 項！`, 'system');
                if (s.sameBatch) {
                    const remainingSlots = batch.filter(x => x !== slot);
                    if (remainingSlots.length > 0) {
                        this.renderRewardUI(scene, remainingSlots);
                        return;
                    }
                } else {
                    this.renderRewardUI(scene, this.generateRewardBatch(scene));
                    return;
                }
            }
            this.finish(scene);
        };

        // 🟢 卡片獎勵走全隊牌組畫面；取消則回到獎勵畫面（不消耗選擇、不計收集）
        // lockMember：牌組畫面只列出該成員（單人 → 自動放入，已滿才需要選一張替換）
        if (slot.category === 'CARD') {
            CardAssignFlow.run(scene, {
                party: s.lockMember ? [s.lockMember] : host.party,
                deck: host.deckSys.originalDeck,
                capacity: host.team.deckCapacity,
                cardDefs: [slot.cardDef],
                depth: 2100,
                onDone: (assigned) => {
                    const a = assigned[0];
                    host.appendLog(a.replaced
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
            if (host.party.length > 1 && slot.needsMember) {
                host.appendLog(`🎯 套用對象：${member.name}`, 'system');
            }
            slot.apply(this.makeApplyCtx(host, member));
            this.handleCollectionProgress(scene, slot.category);
            finalizeChoice();
        };

        // 招募獎勵：對象固定（全隊類效果在 apply 內仍會寫入 team）
        if (s.lockMember) { applyTo(s.lockMember); return; }

        // 需要成員的獎勵先選對象；取消則回到獎勵畫面（不扣次數、不計收集）
        if (slot.needsMember && host.party.length > 1) {
            const session = UIInteractionSystem.createAllyPickerSession(
                scene, host.party, `🎁 ${slot.title}：要套用給誰？`,
                (member) => applyTo(member), () => {},
                { center: true, overlay: true, depth: 2100 }
            );
            session.show();
            return;
        }
        applyTo(host.party[0]);
    }

    // 獎勵 apply 用的 adapter：hero＝被選中的成員（無需選成員的獎勵＝隊長），其餘共用資源走 team
    static makeApplyCtx(host, member) {
        return {
            hero: member,
            party: host.party,
            team: host.team,
            deckSys: host.deckSys,
            appendLog: (m, sender) => host.appendLog(m, sender)
        };
    }

    static onRerollClicked(scene) {
        const s = scene._rewardSession;
        if (!s) return;
        const host = s.host;
        const rerollState = s.rerollState;

        if (!rerollState.freeUsed) {
            rerollState.freeUsed = true;
        } else {
            const cost = 20 + 5 * rerollState.paidCount;
            if ((host.team.gold || 0) < cost) {
                const msg = `⚠️ 金幣不足，無法刷新獎勵 (需要 ${cost} 金幣)`;
                host.appendLog(msg, 'system');
                this.notify(scene, msg);
                return;
            }
            host.team.gold -= cost;
            rerollState.paidCount += 1;
        }

        this.renderRewardUI(scene, this.generateRewardBatch(scene));
    }
}

// ----------------------------------------------------------------
// 內部工具：過濾出「已實作」的卡片獎勵（implemented !== false）
// ----------------------------------------------------------------
function REWARD_CARD_POOL_SAFE_FILTER() {
    return REWARD_CARD_POOL.filter(c => c.implemented !== false && !c.hidden);
}