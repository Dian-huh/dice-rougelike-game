// js/systems/ParryInput.js
// 彈反輸入：結算階段全程接收右鍵（觸控＝任何點擊）。時間一律用真實時間，不受戰報速度影響
import { GAME_W, GAME_H, CX, CY } from '../config/layout.js';
import { ParryGate } from './ParrySystem.js';

export class ParryInput {
    constructor(scene) {
        this.scene = scene;
        this.gate = new ParryGate();
        this.win = null;       // 目前這一段：{ openAt, closeAt, done, executor }
        this.lastEnd = 0;      // 上一個窗口結束時間（算 gap 用）
        this._tick = null;
        this._catcher = null;
        this._onDown = (pointer) => this._press(pointer);
    }

    attach() {
        this.scene.input.on('pointerdown', this._onDown);
        if (this.scene.input.mouse) this.scene.input.mouse.disableContextMenu();   // 否則右鍵會跳瀏覽器選單
    }

    detach() {
        this.scene.input.off('pointerdown', this._onDown);
        this._cleanup();
        this.win = null;
    }

    _press(pointer) {
        if (!this.scene._attackFlowRunning) return;   // 只在結算階段計入
        if (!(pointer.rightButtonDown() || pointer.wasTouch)) return;   // 桌機只認右鍵；觸控任何點擊
        const r = this.gate.press(performance.now(), this.win);
        if (r === 'parry') this._finish(true);
        else this.scene._parryFx('whiff', {});
    }

    // step：NEED_PARRY 步驟；done(parried) 在彈到或逾時時呼叫
    open(step, done) {
        const now = performance.now();
        const dbg = (typeof window !== 'undefined' && window.DEBUG && window.DEBUG.parryWindowMs) || 0;
        const start = (step.idx > 0 && this.lastEnd) ? this.lastEnd : now;   // 第 1 段從宣告起算
        const showAt = Math.max(now, start + (step.gapMs || 0));
        const openAt = showAt + (step.warnMs || 0);
        const closeAt = openAt + (dbg || step.windowMs);
        this.win = { openAt, closeAt, done, executor: step.executor };
        // 透明攔截層：避免右鍵同時點到底下的手牌或面板
        this._catcher = this.scene.add.rectangle(CX, CY, GAME_W, GAME_H, 0x000000, 0.001)
            .setInteractive().setDepth(1700);
        let shown = false, opened = false;
        this._tick = () => {
            const t = performance.now();
            if (!shown && t >= showAt) {
                shown = true;
                this.scene._parryFx('cue', { executor: step.executor, warn: (step.warnMs || 0) > 0 });
            }
            if (!opened && t >= openAt) {
                opened = true;
                this.scene._parryFx('open', { executor: step.executor });
            }
            if (t >= closeAt) this._finish(false);
        };
        this.scene.events.on('update', this._tick);
    }

    _finish(parried) {
        const w = this.win;
        if (!w) return;
        this.win = null;
        this._cleanup();
        this.lastEnd = performance.now();
        this.scene._parryFx(parried ? 'success' : 'timeout', { executor: w.executor });
        this.scene._parryFx('close', { executor: w.executor });
        w.done(parried);
    }

    _cleanup() {
        if (this._tick) { this.scene.events.off('update', this._tick); this._tick = null; }
        if (this._catcher) { this._catcher.destroy(); this._catcher = null; }
    }
}