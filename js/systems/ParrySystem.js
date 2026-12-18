// js/systems/ParrySystem.js
export const PARRY_LOCK_MS = 250;   // 揮空後的輸入鎖定

// window：窗口長度；gap：與上一段的間隔（第 1 段改用 lead，從招式宣告起算）
// warn：驚嘆號出現到窗口開啟的延遲（>0＝慢刀；這段期間按鍵算揮空）
export const PARRY_PRESETS = {
    fast:     { window: 350, gap: 250, lead: 0,   warn: 0 },
    standard: { window: 500, gap: 350, lead: 0,   warn: 0 },
    heavy:    { window: 600, gap: 500, lead: 400, warn: 0 }
};

export const ParrySystem = {
    // intent.parryTiming = { preset?, window?, gap?, lead?, warn?, windows?[], gaps?[], warns?[] }
    // 陣列依段序取值（gaps[0]＝第 1、2 段之間），不夠長沿用最後一個
    timingFor(intent, idx = 0) {
        const t = (intent && intent.parryTiming) || {};
        const base = PARRY_PRESETS[t.preset] || PARRY_PRESETS.standard;
        const pick = (arr, one, dflt, i) =>
            (Array.isArray(arr) && arr.length) ? arr[Math.min(i, arr.length - 1)] : (one ?? dflt);
        return {
            window: pick(t.windows, t.window, base.window, idx),
            gap: idx === 0 ? (t.lead ?? base.lead) : pick(t.gaps, t.gap, base.gap, idx - 1),
            warn: pick(t.warns, t.warn, base.warn, idx)
        };
    }
};

// 防連打：窗口外按（含提早、warn 期間、鎖定中）＝揮空並重新計 250ms 鎖定；窗口開啟不重置鎖定
export class ParryGate {
    constructor() { this.lockUntil = 0; }
    // win：{ openAt, closeAt } 或 null。回傳 'parry' | 'whiff'
    press(now, win) {
        const locked = now < this.lockUntil;
        if (win && !locked && now >= win.openAt && now < win.closeAt) return 'parry';
        this.lockUntil = now + PARRY_LOCK_MS;
        return 'whiff';
    }
}