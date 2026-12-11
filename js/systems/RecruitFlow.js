// js/systems/RecruitFlow.js
// S10：招募流程（節點與事件共用）。顯示候選人 → 選擇 → 隊伍已滿則選替換對象 → 加入。
// S10-b 會在 _afterJoin 接上「加入獎勵」。
import { gameState } from '../data/gameState.js';
import { UIInteractionSystem } from './UIInteractionSystem.js';
import { fullOverlay, CX, X, Y, S, px } from '../config/layout.js';
import { RewardSystem } from './RewardSystem.js';

const DEPTH = 2200;

export const RecruitFlow = {
    /**
     * opts: onlyId(只看這位，事件用), maxCandidates(預設3), showResult(預設true，事件傳 false 由事件自己顯示結果),
     *       onDone(result)；result = { joined: { member, returning, replaced } | null }
     */
    run(scene, opts = {}) {
        let pool = gameState.getRecruitCandidates();
        if (opts.onlyId) pool = pool.filter(c => c.id === opts.onlyId);
        const candidates = Phaser.Utils.Array.Shuffle([...pool]).slice(0, opts.maxCandidates || 3);
        if (candidates.length === 0) { this._showNoCandidate(scene, opts); return; }
        this._showCandidates(scene, candidates, opts);
    },

    // 地圖上跑獎勵流程用的 host（戰鬥時 host 就是 BattleScene）；地圖沒有戰報，appendLog 留空
    makeHost() {
        return {
            party: gameState.party,
            team: gameState.team,
            deckSys: gameState.deckSys,
            hero: gameState.party[0],
            appendLog: () => {}
        };
    },

    describeJoin({ member, returning, replaced }) {
        const lines = [returning
            ? `🤝 ${member.name} 回到了隊伍（狀態與卡片保留，HP 已回滿）！`
            : `🤝 ${member.name} 加入了隊伍！`];
        if (replaced) lines.push(`${replaced.name} 暫時離隊，進入後備，之後可再招募。`);
        return lines.join('\n');
    },

    _finish(opts, result) {
        if (typeof opts.onDone === 'function') opts.onDone(result);
    },

    _showCandidates(scene, candidates, opts) {
        const container = scene.add.container(0, 0).setDepth(DEPTH);
        container.add(fullOverlay(scene, 0.95));

        const party = gameState.party;
        const full = party.length >= gameState.maxPartySize;
        container.add(scene.add.text(CX, Y(45), '🤝 招募同伴', { fontSize: px(22), fill: '#ffcc00' }).setOrigin(0.5));
        container.add(scene.add.text(CX, Y(80),
            `隊伍 ${party.length}/${gameState.maxPartySize}` + (full ? '　⚠️ 已滿，加入時需替換一名成員' : ''),
            { fontSize: px(13), fill: full ? '#ffcc66' : '#aaddff' }).setOrigin(0.5));

        const cardW = 220, cardH = 340, gap = 30;   // 舊版尺寸
        const totalW = candidates.length * cardW + (candidates.length - 1) * gap;
        const startX = 425 - totalW / 2 + cardW / 2;   // 舊版座標
        const y = 270;

        candidates.forEach((c, idx) => {
            const x = X(startX + idx * (cardW + gap));
            const src = c.entry ? c.entry.member : c.data;

            const bg = scene.add.rectangle(x, Y(y), S(cardW), S(cardH), 0x222233)
                .setStrokeStyle(S(2), c.returning ? 0xffcc66 : 0x00ffff)
                .setInteractive({ useHandCursor: true })
                .on('pointerdown', () => this._pick(scene, c, container, opts));
            const name = scene.add.text(x, Y(y - 140), `${c.data.name}${c.returning ? '（回歸）' : ''}`,
                { fontSize: px(18), fill: '#ffffff' }).setOrigin(0.5);
            const stats = scene.add.text(x, Y(y - 45),
                `HP: ${src.maxHp}\n攻擊力: ${src.atk}\n魔力: ${src.maxMana}\n爆擊增益: +${src.critBonus || 0}\n速度加值: +${src.speedBonus || 0}\n攻擊次數: ${src.atkCount || 1}\n命中: ${Math.round((src.hit ?? 1) * 100)}%${(src.exMax || 0) > 0 ? `\nEX量條: ${src.exMax}` : ''}`
                + (c.entry ? `\n📦 保留卡片 ${c.entry.cards.length} 張（HP 回滿）` : ''),
                { fontSize: px(13), fill: '#aaddff', align: 'center', lineSpacing: S(6) }).setOrigin(0.5);
            const desc = scene.add.text(x, Y(y + 85), c.data.description || '', {
                fontSize: px(12), fill: '#cccccc', align: 'center',
                wordWrap: { width: S(cardW - 30), useAdvancedWrap: true }, lineSpacing: S(4)
            }).setOrigin(0.5);
            const label = scene.add.text(x, Y(y + 152), '[ 邀請加入 ]', { fontSize: px(14), fill: '#00ffaa' }).setOrigin(0.5);
            container.add([bg, name, stats, desc, label]);
        });

        container.add(scene.add.text(CX, Y(480), '[ 🚶 婉拒離開 ]', {
            fontSize: px(15), fill: '#ff9999', backgroundColor: '#222', padding: { x: S(12), y: S(6) }
        }).setOrigin(0.5).setInteractive({ useHandCursor: true })
          .on('pointerdown', () => { container.destroy(); this._finish(opts, { joined: null }); }));
    },

    _pick(scene, cand, container, opts) {
        const party = gameState.party;
        if (party.length < gameState.maxPartySize) { this._join(scene, cand, null, container, opts); return; }

        // 隊伍已滿：選擇替換對象；取消則留在候選人畫面
        UIInteractionSystem.createAllyPickerSession(
            scene, party,
            `🔁 隊伍已滿：要由 ${cand.data.name} 替換誰？\n（被替換者進入後備，保留狀態與卡片，日後可再招募）`,
            (member) => this._join(scene, cand, member.id, container, opts),
            () => {},
            { center: true, overlay: true, depth: DEPTH + 100 }
        ).show();
    },

    _join(scene, cand, replaceId, container, opts) {
        const result = gameState.joinMember(cand.id, replaceId);
        if (!result) return;   // 防呆：失敗時留在候選人畫面（錯誤已印在 console）
        container.destroy();
        this._afterJoin(scene, result, opts);
    },

     // 全新招募：獲得 2×區域數 次獎勵；從後備回歸的成員不給獎勵
    _afterJoin(scene, result, opts) {
        const done = () => {
            if (opts.showResult === false) { this._finish(opts, { joined: result }); return; }
            this._showMessage(scene, this.describeJoin(result), () => this._finish(opts, { joined: result }));
        };
        if (result.returning) { done(); return; }
        RewardSystem.runRecruitRewards(scene, {
            host: this.makeHost(),
            member: result.member,
            rounds: 2 * ((gameState.regionsCompleted || 0) + 1),
            onDone: done
        });
    },

        // 沒有候選人：節點改給「金幣＋一次一般獎勵」；事件（onlyId）理論上不會走到，只提示
    _showNoCandidate(scene, opts) {
        if (opts.onlyId) {
            this._showMessage(scene, '對方已經不見蹤影。', () => this._finish(opts, { joined: null }));
            return;
        }
        const difficulty = opts.difficulty || 1;
        this._showMessage(scene, '這裡沒有可以招募的對象，不過旅人留下了一些謝禮。', () => {
            RewardSystem.showRewardUI(scene,
                { name: '招募同伴', rewardConfig: { baseGold: 20 + difficulty * 10 } },
                {
                    host: this.makeHost(),
                    title: '🎁 旅途的謝禮',
                    onDone: () => this._finish(opts, { joined: null })
                });
        });
    },

    _showMessage(scene, text, onContinue) {
        const container = scene.add.container(0, 0).setDepth(DEPTH);
        container.add(fullOverlay(scene, 0.95));
        container.add(scene.add.text(CX, Y(230), text, {
            fontSize: px(17), fill: '#ffffff', align: 'center', wordWrap: { width: S(650) }, lineSpacing: S(8)
        }).setOrigin(0.5));
        container.add(scene.add.text(CX, Y(340), '[ 繼續前進 ]', {
            fontSize: px(15), fill: '#00ffaa', backgroundColor: '#222', padding: { x: S(12), y: S(6) }
        }).setOrigin(0.5).setInteractive({ useHandCursor: true })
          .on('pointerdown', () => { container.destroy(); onContinue(); }));
    }
};