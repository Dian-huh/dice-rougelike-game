/**
 * UIInteractionSystem.js
 * 
 * 职责：处理 UI 交互流程（与用户输入和屏幕显示相关）
 * - 目标选择 UI 的显示/隐藏/交互
 * - 重骰确认框的显示/交互
 * - 骰子选择器的打开/交互
 * 
 * 不处理：业务逻辑决策（交给 CardPlaySystem/BattleFlowSystem）
 * 
 * 设计理念：
 * UIInteractionSystem 返回一个"UI 会话"对象，包含：
 * - show() 方法显示 UI
 * - 用户交互后自动调用回调函数
 * - 自动管理 UI 状态（创建/销毁）
 *
 * 🟢 版面（1920x1080）：全螢幕選單類（選卡器、棄牌選擇）用 X/Y/S/px 換算；
 *    疊在戰鬥畫面上的小視窗（重骰確認框、骰子選擇器）固定放在左欄的
 *    「勇者狀態/骰子面板」上方區域 (中心約 x=450, y=375)，
 *    不遮住下方的操作按鈕與右欄的敵人資訊。
 */
import { fullOverlay, CX, X, Y, S, px } from '../config/layout.js';

export class UIInteractionSystem {
    /**
     * 创建一个目标选择 UI 会话
     * 返回会话对象，调用 session.show() 来显示
     */
    static createTargetPickerSession(scene, enemies, aliveEnemies, onTargetChosen) {
        return {
            enemies: enemies,
            aliveEnemies: aliveEnemies,
            onTargetChosen: onTargetChosen,
            isActive: false,

            // 🔧 改為操作 scene.enemyDisplays（BattleScene 的持久清單），
            // 不再自行渲染一份獨立副本，避免畫面上出現重複的敵人資訊
            show() {
                // 🟢 每次都依「當下的 enemies」重建顯示，不信任可能過期的畫面物件
                scene.isPickingTarget = false;
                scene.renderEnemyUI();

                this.isActive = true;
                scene.isPickingTarget = true;   // renderEnemyUI() 的防呆：選目標期間不重繪
                scene.appendLog(`🎯 請點選要攻擊的敵人目標...`, 'system');

                let enabled = 0;
                scene.enemyDisplays.forEach(display => {
                    if (display.enemy.hp > 0 && this.aliveEnemies.includes(display.enemy)) {
                        display.pickOn(() => this._onTargetChosen(display.enemy));   // 佔位與資訊格都可點
                        enabled += 1;
                    }
                });

                // 🟢 保險：理論上不會發生；萬一沒有任何可點的目標，自動選第一個候選，避免整個流程卡死
                if (enabled === 0 && this.aliveEnemies.length > 0) {
                    scene.appendLog(`⚠️ 找不到可點選的目標，自動選定第一個候選`, 'system');
                    this._onTargetChosen(this.aliveEnemies[0]);
                }
            },

            hide() {
                if (!this.isActive || !scene.enemyDisplays) return;
                scene.enemyDisplays.forEach(display => display.pickOff());
                this.isActive = false;
                scene.isPickingTarget = false;   // 解除防呆，恢復正常重繪
                scene.renderEnemyUI();
            },

            // 🔧 不再銷毀 enemyDisplays，那是 scene 的持久狀態，session 只負責解除互動
            destroy() {
                this.hide();
            },

            _onTargetChosen(enemy) {
                this.hide();
                scene.appendLog(`🎯 選定目標：${enemy.name}`, 'system');
                this.onTargetChosen(enemy);
            }
        };
    }

        /**
     * 🟢 S8：隊友選擇會話。onChosen(member)；onCancel() 可選
     * opts.center / opts.overlay / opts.depth：疊在全螢幕畫面（例如獎勵畫面）上時使用
     * 開啟期間 scene.isPickingTarget = true，鎖住手牌、按鈕、暫停選單
     */
    static createAllyPickerSession(scene, candidates, title, onChosen, onCancel, opts = {}) {
        const pp = scene.popupPos || { x: 450, y: 375 };   // 戰鬥場景由 BattleScene 的 L.popup 提供
        const cx = opts.center ? CX : pp.x;
        const cy = opts.center ? Y(275) : pp.y;
        return {
            container: null,

            show() {
                this.destroy();
                scene.isPickingTarget = true;
                const c = scene.add.container(0, 0).setDepth(opts.depth || 1500);
                this.container = c;

                if (opts.overlay) c.add(fullOverlay(scene, 0.85));
                const bg = scene.add.rectangle(cx, cy, 800, 230, 0x000000, 0.95).setStrokeStyle(S(2), 0x4efa7b);
                const titleText = scene.add.text(cx, cy - 67, title, {
                    fontSize: px(14), fill: '#4efa7b', align: 'center', wordWrap: { width: 740 }
                }).setOrigin(0.5);
                c.add([bg, titleText]);

                candidates.forEach((m, i) => {
                    const x = cx + (i - (candidates.length - 1) / 2) * 240;
                    const btn = scene.add.text(x, cy + 3, `${m.name}\nHP ${m.hp}/${m.maxHp}`, {
                        fontSize: px(14), fill: '#ffffff', backgroundColor: '#222', align: 'center',
                        padding: { x: S(10), y: S(6) }, lineSpacing: S(4)
                    }).setOrigin(0.5).setInteractive({ useHandCursor: true })
                      .on('pointerdown', () => { this.destroy(); onChosen(m); });
                    c.add(btn);
                });

                const cancelBtn = scene.add.text(cx, cy + 73, '[ 🚫 取消 ]', {
                    fontSize: px(13), fill: '#ff6666', backgroundColor: '#222', padding: { x: S(8), y: S(4) }
                }).setOrigin(0.5).setInteractive({ useHandCursor: true })
                  .on('pointerdown', () => { this.destroy(); if (onCancel) onCancel(); });
                c.add(cancelBtn);
            },

            destroy() {
                if (!this.container) return;
                this.container.destroy();
                this.container = null;
                scene.isPickingTarget = false;
            }
        };
    }

    /**
     * 🟢 Q2：破防追擊限時選人。cfg: { stage, cost, targets, party, candidates, windowMs, onChosen({follower,target}), onSkip() }
     * 滑鼠點成員或按 1/2/3 選人；時間到、空白鍵、Esc、「放棄」＝放棄（不扣 AP）。倒數用真實時間。
     * 多個 Break 目標時，上方列出敵人按鈕可切換追擊目標（預設第一個）
     */
    static createFollowUpSession(scene, cfg) {
        const pp = scene.popupPos || { x: 960, y: 540 };
        const party = cfg.party || [];
        const eligible = new Set(cfg.candidates || []);
        const multiTarget = cfg.targets.length > 1;
        const W = 960, H = multiTarget ? 440 : 340;
        const reasonOf = (m) => m.hp <= 0 ? '倒下'
            : (eligible.has(m) ? '' : ((m.ap ?? 0) < cfg.cost ? 'AP不足' : '招架中'));
        return {
            container: null, _update: null, _handlers: [], _done: false, _target: null,

            show() {
                this.destroy();
                this._done = false;
                this._target = cfg.targets[0];
                scene.isPickingTarget = true;
                const c = scene.add.container(0, 0).setDepth(1600);
                this.container = c;
                const top = pp.y - H / 2;

                c.add(scene.add.rectangle(pp.x, pp.y, W, H, 0x000000, 0.95).setStrokeStyle(S(2), 0xffcc00));
                c.add(scene.add.text(pp.x, top + 36,
                    cfg.title || `⚔️ 破防追擊！${cfg.stage === 2 ? '（追加）' : ''}消耗 ${cfg.cost} AP`,
                    { fontSize: px(17), fill: '#ffcc00' }).setOrigin(0.5));

                // 倒數條
                const barW = W - 80;
                c.add(scene.add.rectangle(pp.x - barW / 2, top + 78, barW, 14, 0x333333).setOrigin(0, 0.5));
                const bar = scene.add.rectangle(pp.x - barW / 2, top + 78, barW, 14, 0xffcc00).setOrigin(0, 0.5);
                c.add(bar);

                let y = top + 120;
                if (multiTarget) {
                    c.add(scene.add.text(pp.x, y, '選擇追擊目標：', { fontSize: px(13), fill: '#ffaaaa' }).setOrigin(0.5));
                    const btns = [];
                    cfg.targets.forEach((t, i) => {
                        const x = pp.x + (i - (cfg.targets.length - 1) / 2) * 230;
                        const b = scene.add.text(x, y + 44, t.name, {
                            fontSize: px(13), fill: '#ffffff', backgroundColor: i === 0 ? '#aa4444' : '#442222',
                            padding: { x: S(8), y: S(5) }
                        }).setOrigin(0.5).setInteractive({ useHandCursor: true });
                        b.on('pointerdown', () => {
                            this._target = t;
                            btns.forEach(o => o.b.setBackgroundColor(o.t === t ? '#aa4444' : '#442222'));
                        });
                        btns.push({ b, t });
                        c.add(b);
                    });
                    y += 100;
                }

                const n = Math.max(1, party.length);
                party.forEach((m, i) => {
                    const ok = eligible.has(m);
                    const why = reasonOf(m);
                    const x = pp.x + (i - (n - 1) / 2) * 280;
                    const btn = scene.add.text(x, y + 60,
                        `[${i + 1}] ${m.name}\nHP ${m.hp}/${m.maxHp}　AP ${m.ap ?? 0}/${m.apMax ?? 3}${why ? `\n(${why})` : ''}`, {
                            fontSize: px(13), fill: ok ? '#ffffff' : '#666666', backgroundColor: ok ? '#1a382b' : '#1a1a1a',
                            align: 'center', padding: { x: S(10), y: S(6) }, lineSpacing: S(4)
                        }).setOrigin(0.5);
                    if (ok) btn.setInteractive({ useHandCursor: true }).on('pointerdown', () => this._choose(m));
                    c.add(btn);
                });

                c.add(scene.add.text(pp.x, top + H - 36, '[ 🚫 放棄 (空白鍵) ]', {
                    fontSize: px(13), fill: '#ff6666', backgroundColor: '#222', padding: { x: S(8), y: S(4) }
                }).setOrigin(0.5).setInteractive({ useHandCursor: true }).on('pointerdown', () => this._skip()));

                const t0 = performance.now();
                this._update = () => {
                    const left = Math.max(0, cfg.windowMs - (performance.now() - t0));
                    bar.setScale(left / cfg.windowMs, 1);
                    if (left <= 0) this._skip();
                };
                scene.events.on('update', this._update);

                const kb = scene.input.keyboard;
                if (kb) {
                    const add = (ev, fn) => { kb.on(ev, fn); this._handlers.push([ev, fn]); };
                    ['ONE', 'TWO', 'THREE'].forEach((k, i) => add(`keydown-${k}`, () => { if (party[i]) this._choose(party[i]); }));
                    add('keydown-SPACE', () => this._skip());
                    add('keydown-ESC', () => this._skip());
                }
            },

            _choose(m) {
                if (this._done || !eligible.has(m)) return;
                this._done = true;
                this.destroy();
                cfg.onChosen({ follower: m, target: this._target });
            },

            _skip() {
                if (this._done) return;
                this._done = true;
                this.destroy();
                cfg.onSkip();
            },

            destroy() {
                if (this._update) { scene.events.off('update', this._update); this._update = null; }
                const kb = scene.input.keyboard;
                if (kb) this._handlers.forEach(([ev, fn]) => kb.off(ev, fn));
                this._handlers = [];
                if (!this.container) return;
                this.container.destroy();
                this.container = null;
                scene.isPickingTarget = false;
            }
        };
    }

    /**
     * 戰鬥中選隊友：直接點我方佔位（S12-b）。介面與 createAllyPickerSession 相同：onChosen(member)、onCancel()
     * 需要 scene.partyViews / scene.renderPartyActors()（BattleScene 提供）
     */
    static createAllyActorPickerSession(scene, candidates, title, onChosen, onCancel) {
        return {
            container: null,
            _views: [],

            show() {
                this.destroy();
                scene.renderPartyActors();   // 依最新狀態重建（此時 isPickingTarget 仍是 false）
                scene.isPickingTarget = true;

                const pp = scene.popupPos || { x: 960, y: 540 };
                const c = scene.add.container(0, 0).setDepth(1500);
                this.container = c;
                c.add(scene.add.rectangle(pp.x, pp.y, 560, 150, 0x000000, 0.9).setStrokeStyle(S(2), 0x4efa7b));
                c.add(scene.add.text(pp.x, pp.y - 30, `${title}\n（點選我方角色）`, {
                    fontSize: px(13), fill: '#4efa7b', align: 'center', wordWrap: { width: 520 }, lineSpacing: S(3)
                }).setOrigin(0.5));
                c.add(scene.add.text(pp.x, pp.y + 45, '[ 🚫 取消 ]', {
                    fontSize: px(13), fill: '#ff6666', backgroundColor: '#222', padding: { x: S(8), y: S(4) }
                }).setOrigin(0.5).setInteractive({ useHandCursor: true })
                  .on('pointerdown', () => { this.destroy(); if (onCancel) onCancel(); }));

                candidates.forEach(m => {
                    const view = (scene.partyViews || []).find(v => v.actor === m);
                    if (!view) return;
                    view.pickOn(() => { this.destroy(); onChosen(m); });
                    this._views.push(view);
                });

                // 保險：找不到任何可點的佔位時自動選第一位，避免卡死
                if (this._views.length === 0 && candidates.length > 0) {
                    this.destroy();
                    onChosen(candidates[0]);
                }
            },

            destroy() {
                this._views.forEach(v => v.pickOff());
                this._views = [];
                if (!this.container) return;
                this.container.destroy();
                this.container = null;
                scene.isPickingTarget = false;
            }
        };
    }

    /**
     * 创建一个重骰确认框 UI 会话
     */
    static createRerollConfirmSession(scene, actionDice, rerollsLeft, onResolved) {
        return {
            actionDice: actionDice,
            rerollsLeft: rerollsLeft,
            onResolved: onResolved,
            container: null,

            show() {
                if (this.container) this.container.destroy();

                this.container = scene.add.container(0, 0).setDepth(1500);
                const pp = scene.popupPos || { x: 450, y: 375 };
                const bg = scene.add.rectangle(pp.x, pp.y, 700, 180, 0x000000, 0.95).setStrokeStyle(S(2), 0x66ccff);
                const text = scene.add.text(pp.x, pp.y - 45, `🎲 攻擊骰結果：[ ${this.actionDice} ] 點`, { fontSize: px(15), fill: '#ffffff' })
                    .setOrigin(0.5);
                const confirmBtn = scene.add.text(pp.x, pp.y + 3, '[ ✅ 確定使用 ]', { fontSize: px(14), fill: '#00ffaa' })
                    .setOrigin(0.5).setInteractive({ useHandCursor: true });
                const rerollBtn = scene.add.text(pp.x, pp.y + 49, `[ 🔄 重骰 (剩餘${this.rerollsLeft}次) ]`, { fontSize: px(14), fill: '#66ccff' })
                    .setOrigin(0.5).setInteractive({ useHandCursor: true });

                this.container.add([bg, text, confirmBtn, rerollBtn]);

                confirmBtn.on('pointerdown', () => {
                    this.hide();
                    this.onResolved({ reroll: false });
                });

                rerollBtn.on('pointerdown', () => {
                    this.hide();
                    this.onResolved({ reroll: true });
                });
            },

            hide() {
                if (this.container) {
                    this.container.destroy();
                    this.container = null;
                }
            }
        };
    }

        /**
     * 🟢 S9-b：全隊牌組畫面，依所屬成員分欄顯示（每欄標題 張數/上限）。
     * cfg: party, deck, capacity, title, mode('view'|'owner'|'card'), depth,
     *   pending(待分配的卡片定義，顯示在上方), costLabel(card)=>字串,
     *   mode 'owner'：點成員欄標題 → onPickOwner(member)
     *   mode 'card' ：點 isCardEnabled(card, member) 為 true 的卡 → onPickCard(idx, card, member)（idx 為 deck 內索引）
     *   onCancel / cancelLabel：底部按鈕（view 模式用來關閉）
     * 內容比畫面高時可用滾輪或 ▲▼ 捲動
     */
    static createTeamDeckSession(scene, cfg) {
        const party = cfg.party || [];
        const mode = cfg.mode || 'view';
        const cap = cfg.capacity ?? Infinity;
        const capText = cap === Infinity ? '∞' : cap;
        const CARD_W = 170, CARD_H = 140, GAP = 10, HEADER_H = 76;
        const defaultCost = (card) => (typeof card.getCost === 'function') ? `${card.cost}費(浮動)` : `${card.cost}費`;
        const costLabel = cfg.costLabel || defaultCost;

        return {
            container: null,
            _wheel: null,
            _mask: null,

            show() {
                this.destroy();
                scene.isPickingTarget = true;
                const c = scene.add.container(0, 0).setDepth(cfg.depth || 2200);
                this.container = c;
                c.add(fullOverlay(scene, 0.94));
                c.add(scene.add.text(CX, 40, cfg.title || '', {
                    fontSize: px(16), fill: '#ffcc00', align: 'center', wordWrap: { width: 1700 }
                }).setOrigin(0.5));

                let vy = 100;
                if (cfg.pending) {
                    const p = cfg.pending;
                    c.add(scene.add.rectangle(CX, 150, 1000, 100, 0x1a382b, 1).setStrokeStyle(S(2), 0x4efa7b));
                    c.add(scene.add.text(CX, 150, `🆕 ${p.name} (${costLabel(p)})\n${p.desc || ''}`, {
                        fontSize: px(12), fill: '#ffffff', align: 'center', wordWrap: { width: 960 }, lineSpacing: S(3)
                    }).setOrigin(0.5));
                    vy = 220;
                }
                const vh = 1000 - vy;
                const inView = (p) => p.y >= vy && p.y <= vy + vh;

                const grid = scene.add.container(0, vy);
                c.add(grid);

                const n = Math.max(1, party.length);
                const colW = 1840 / n;
                const perRow = Math.max(1, Math.floor((colW - 20) / (CARD_W + GAP)));
                let contentH = HEADER_H;

                party.forEach((m, i) => {
                    const x0 = 40 + i * colW;
                    const mid = x0 + colW / 2;
                    const owned = cfg.deck.filter(card => card.ownerId === m.id);
                    const full = owned.length >= cap;
                    const head = `${m.hp <= 0 ? '💀 ' : ''}${m.name}　${owned.length}/${capText}`;

                    if (mode === 'owner') {
                        const hb = scene.add.rectangle(mid, 30, colW - 20, 60, 0x1a382b)
                            .setStrokeStyle(S(2), 0x4efa7b).setInteractive({ useHandCursor: true })
                            .on('pointerdown', (p) => { if (!inView(p)) return; this.destroy(); cfg.onPickOwner(m); });
                        const ht = scene.add.text(mid, 30, `[ 給 ${head} ]${full ? ' 已滿，需替換' : ''}`, {
                            fontSize: px(13), fill: full ? '#ffcc66' : '#4efa7b'
                        }).setOrigin(0.5);
                        grid.add([hb, ht]);
                    } else {
                        grid.add(scene.add.text(mid, 30, head, { fontSize: px(15), fill: '#66ccff' }).setOrigin(0.5));
                    }

                    owned.forEach((card, idx) => {
                        const col = idx % perRow, row = Math.floor(idx / perRow);
                        const cx = x0 + 10 + col * (CARD_W + GAP) + CARD_W / 2;
                        const cy = HEADER_H + row * (CARD_H + GAP) + CARD_H / 2;
                        const enabled = mode === 'card' && (!cfg.isCardEnabled || cfg.isCardEnabled(card, m));
                        const dim = mode === 'card' && !enabled;

                        const bg = scene.add.rectangle(cx, cy, CARD_W, CARD_H, dim ? 0x181820 : 0x222233)
                            .setStrokeStyle(S(2), enabled ? 0xffff00 : (dim ? 0x444444 : 0x00ffff));
                        const left = cx - CARD_W / 2 + 8, top = cy - CARD_H / 2 + 4;
                        const color = dim ? '#666666' : '#ffffff';
                        const name = scene.add.text(left, top, `${card.name}${card._fresh ? ' 🆕' : ''}`, {
                            fontSize: px(11), fill: color, wordWrap: { width: CARD_W - 16 }
                        });
                        const cost = scene.add.text(left, top + 36, costLabel(card, m), { fontSize: px(9), fill: dim ? '#555555' : '#66ccff' });
                        const desc = scene.add.text(left, top + 64, card.desc || '', {
                            fontSize: px(8), fill: dim ? '#555555' : '#aaaaaa', wordWrap: { width: CARD_W - 16, useAdvancedWrap: true }
                        });
                        if (enabled) {
                            bg.setInteractive({ useHandCursor: true })
                              .on('pointerdown', (p) => { if (!inView(p)) return; this.destroy(); cfg.onPickCard(cfg.deck.indexOf(card), card, m); });
                        }
                        grid.add([bg, name, cost, desc]);
                        contentH = Math.max(contentH, cy + CARD_H / 2 + GAP);
                    });
                });

                // 捲動：遮罩只顯示可視範圍
                const maxScroll = Math.max(0, contentH - vh);
                let scroll = 0;
                const setScroll = (v) => { scroll = Phaser.Math.Clamp(v, 0, maxScroll); grid.y = vy - scroll; };
                const mask = scene.make.graphics({ x: 0, y: 0, add: false });
                mask.fillStyle(0xffffff);
                mask.fillRect(40, vy, 1840, vh);
                grid.setMask(mask.createGeometryMask());
                this._mask = mask;
                this._wheel = (pointer, over, dx, dy) => setScroll(scroll + dy * 0.5);
                scene.input.on('wheel', this._wheel);

                if (maxScroll > 0) {
                    const mk = (y, label, d) => c.add(scene.add.text(1885, y, label, {
                        fontSize: px(20), fill: '#66ccff', backgroundColor: '#222', padding: { x: S(6), y: S(4) }
                    }).setOrigin(0.5).setInteractive({ useHandCursor: true }).on('pointerdown', () => setScroll(scroll + d)));
                    mk(vy + 30, '▲', -(CARD_H + GAP));
                    mk(vy + vh - 30, '▼', CARD_H + GAP);
                }

                if (cfg.onCancel) {
                    c.add(scene.add.text(CX, 1040, cfg.cancelLabel || '[ 🚫 取消 ]', {
                        fontSize: px(14), fill: '#ff6666', backgroundColor: '#222', padding: { x: S(10), y: S(5) }
                    }).setOrigin(0.5).setInteractive({ useHandCursor: true })
                      .on('pointerdown', () => { this.destroy(); cfg.onCancel(); }));
                }
            },

            destroy() {
                if (this._wheel) { scene.input.off('wheel', this._wheel); this._wheel = null; }
                if (this._mask) { this._mask.destroy(); this._mask = null; }
                if (!this.container) return;
                this.container.destroy();
                this.container = null;
                scene.isPickingTarget = false;
            }
        };
    }

    /**
     * 通用「從牌組選一張」選卡器
     * deck：要顯示的卡片陣列；onPick(idx, card)：選定；onCancel()：按取消
     * 版面每列 6 張（舊版座標），約 30 張以內不會超出畫面
     */
    static createDeckPickerSession(scene, deck, title, onPick, onCancel, cancelLabel = '[ 🚫 取消 ]') {
        return {
            container: null,

            show() {
                this.destroy();
                const container = scene.add.container(0, 0).setDepth(2200);
                this.container = container;

                const overlay = fullOverlay(scene, 0.94);
                const titleText = scene.add.text(CX, Y(30), title, {
                    fontSize: px(14), fill: '#ffcc00', align: 'center', wordWrap: { width: S(760) }
                }).setOrigin(0.5);
                container.add([overlay, titleText]);

                const perRow = 6;
                deck.forEach((card, idx) => {
                    const col = idx % perRow, row = Math.floor(idx / perRow);
                    const x = 85 + col * 136, y = 100 + row * 82;   // 舊版座標

                    const bg = scene.add.rectangle(X(x), Y(y), S(124), S(70), 0x222233)
                        .setStrokeStyle(S(2), 0x00ffff)
                        .setInteractive({ useHandCursor: true });
                    const nameText = scene.add.text(X(x - 57), Y(y - 30), card.name, {
                        fontSize: px(12), fill: '#fff', wordWrap: { width: S(114) }
                    });
                    const descText = scene.add.text(X(x - 57), Y(y - 10), card.desc || '', {
                        fontSize: px(9), fill: '#aaaaaa', wordWrap: { width: S(114), useAdvancedWrap: true }
                    });

                    bg.on('pointerdown', () => { this.destroy(); onPick(idx, card); });
                    container.add([bg, nameText, descText]);
                });

                const cancelBtn = scene.add.text(CX, Y(510), cancelLabel, {
                    fontSize: px(13), fill: '#ff6666', backgroundColor: '#222', padding: { x: S(10), y: S(5) }
                }).setOrigin(0.5).setInteractive({ useHandCursor: true })
                  .on('pointerdown', () => { this.destroy(); if (onCancel) onCancel(); });
                container.add(cancelBtn);
            },

            destroy() {
                if (this.container) { this.container.destroy(); this.container = null; }
            }
        };
    }

    /**
     * 🟢 階段4新增：法典專用的棄牌選擇會話
     * 點一張立刻棄置，達 minCount 後可按「完成」，達 maxCount 自動結束
     */
    static createDiscardPickerSession(scene, deckSys, minCount, maxCount, onComplete) {
        return {
            discardedCount: 0,
            container: null,

            show() {
                this.render();
            },

            render() {
                if (this.container) this.container.destroy();
                this.container = scene.add.container(0, 0).setDepth(1900);
                const overlay = fullOverlay(scene, 0.92);
                const title = scene.add.text(CX, Y(40),
                    `🗑️ 法典：請選擇要棄置的卡片 (已棄 ${this.discardedCount}/${maxCount}，至少 ${minCount} 張)`,
                    { fontSize: px(15), fill: '#ffcc00' }).setOrigin(0.5);
                this.container.add([overlay, title]);

                deckSys.hand.forEach((card, idx) => {
                    const col = idx % 5, row = Math.floor(idx / 5);
                    const x = 90 + col * 150, y = 100 + row * 90;   // 舊版座標
                    const cardBg = scene.add.rectangle(X(x), Y(y), S(130), S(70), 0x222233)
                        .setStrokeStyle(S(2), 0xff6666)
                        .setInteractive({ useHandCursor: true });
                    const nameText = scene.add.text(X(x - 60), Y(y - 30), card.name, {
                        fontSize: px(12), fill: '#fff', wordWrap: { width: S(120) }
                    });
                    cardBg.on('pointerdown', () => this._onDiscard(idx));
                    this.container.add([cardBg, nameText]);
                });

                if (this.discardedCount >= minCount) {
                    const doneBtn = scene.add.text(CX, Y(480), '[ ✅ 完成選擇 ]', {
                        fontSize: px(15), fill: '#00ffaa', backgroundColor: '#222', padding: { x: S(12), y: S(6) }
                    }).setOrigin(0.5).setInteractive({ useHandCursor: true })
                      .on('pointerdown', () => this._finish());
                    this.container.add(doneBtn);
                }
            },

            _onDiscard(idx) {
                const card = deckSys.discardFromHand(idx);
                this.discardedCount += 1;
                scene.appendLog(`🗑️ 棄置了 [${card.name}]${card.burnout ? '（燃盡，已銷毀）' : ''}`, 'system');
                if (this.discardedCount >= maxCount) {
                    this._finish();
                } else {
                    this.render();
                }
            },

            _finish() {
                if (this.container) { this.container.destroy(); this.container = null; }
                onComplete(this.discardedCount);
            },

            destroy() {
                if (this.container) { this.container.destroy(); this.container = null; }
            }
        };
    }

    /**
     * 创建一个骰子选择器 UI 会话
     */
    static createDicePickerSession(scene, title, onChosen) {
        return {
            title: title,
            onChosen: onChosen,
            container: null,
            pickerTitleText: null,

            show() {
                if (this.container) {
                    this.container.setVisible(true);
                    return;
                }

                const pp = scene.popupPos || { x: 450, y: 375 };
                this.container = scene.add.container(0, 0);
                let bg = scene.add.rectangle(pp.x, pp.y, 800, 180, 0x000000, 0.95).setStrokeStyle(S(2), 0xffcc00);
                this.pickerTitleText = scene.add.text(pp.x, pp.y - 50, this.title, { fontSize: px(14), fill: '#ffcc00' }).setOrigin(0.5);
                this.container.add([bg, this.pickerTitleText]);

                for (let i = 1; i <= 6; i++) {
                    let btn = scene.add.text(pp.x + (i - 3.5) * 120, pp.y + 17, `[ ${i} ]`, {
                        fontSize: px(20), fill: '#ffffff', backgroundColor: '#333', padding: { x: S(6), y: S(4) }
                    })
                        .setOrigin(0.5)
                        .setInteractive({ useHandCursor: true })
                        .on('pointerdown', () => {
                            this.hide();
                            this.onChosen(i);
                        });
                    this.container.add(btn);
                }

                this.container.setDepth(1400);
            },

            hide() {
                if (this.container) {
                    this.container.setVisible(false);
                }
            },

            destroy() {
                if (this.container) {
                    this.container.destroy();
                    this.container = null;
                }
            },

            setTitle(newTitle) {
                this.title = newTitle;
                if (this.pickerTitleText) {
                    this.pickerTitleText.setText(newTitle);
                }
            }
        };
    }
}