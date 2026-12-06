// js/systems/StatusStrip.js
// 狀態效果圖標列（S12-d）：成員面板與敵人資訊格的下緣共用。
// items: [{ icon, count, text }]；area: { x, y, w, h }（父 container 內的座標）；opts: { onClick }
// 桌機：滑鼠移上去顯示說明；觸控：沒有 hover，點圖標等於點面板（開狀態詳情）。回傳的 container 有 hitObjects 供 hover 登記
import { GAME_W } from '../config/layout.js';

const BOX = 28, GAP = 4;

export const StatusStrip = {
    draw(scene, items, area, opts = {}) {
        const c = scene.add.container(area.x, area.y);
        c.hitObjects = [];
        if (!items || items.length === 0) return c;

        const touch = scene.sys.game.device.input.touch;
        const slots = Math.max(1, Math.floor((area.w + GAP) / (BOX + GAP)));
        const overflow = items.length > slots;
        const shown = overflow ? items.slice(0, slots - 1) : items;
        const rest = overflow ? items.slice(slots - 1) : [];

        let tip = null;
        const hideTip = () => { if (tip) { tip.destroy(); tip = null; } };
        const showTip = (text, anchor) => {
            hideTip();
            const t = scene.add.text(12, 8, text, { fontSize: '22px', fill: '#ffffff', wordWrap: { width: 480 }, lineSpacing: 4 });
            const bw = Math.ceil(t.width) + 24, bh = Math.ceil(t.height) + 16;
            const bg = scene.add.rectangle(0, 0, bw, bh, 0x111122, 0.97).setOrigin(0, 0).setStrokeStyle(2, 0x66ccff);
            const m = anchor.getWorldTransformMatrix();
            const px = Phaser.Math.Clamp(m.tx - 4, 8, GAME_W - bw - 8);
            let py = m.ty - 8 - bh;
            if (py < 8) py = m.ty + area.h + 8;
            tip = scene.add.container(px, py, [bg, t]).setDepth(1350);
        };
        c.once('destroy', hideTip);   // 畫面重建時不要留下殘影

        const addSlot = (i, icon, countText, tipText) => {
            const x = i * (BOX + GAP);
            const bg = scene.add.rectangle(x, 0, BOX, area.h, 0x222233, 1).setOrigin(0, 0).setStrokeStyle(1, 0x555577);
            const t = scene.add.text(x + BOX / 2, area.h / 2, icon, { fontSize: '20px' }).setOrigin(0.5);
            c.add([bg, t]);
            if (countText) {
                c.add(scene.add.text(x + BOX - 1, area.h - 1, countText, {
                    fontSize: '12px', fill: '#ffffff', stroke: '#000000', strokeThickness: 3, padding: { x: 0, y: 0 }
                }).setOrigin(1, 1));
            }
            bg.setInteractive({ useHandCursor: true });
            bg.on('pointerdown', () => { hideTip(); if (opts.onClick) opts.onClick(); });
            if (!touch) {
                bg.on('pointerover', () => showTip(tipText, bg));
                bg.on('pointerout', hideTip);
            }
            c.hitObjects.push(bg);
        };

        const clean = (s) => String(s || '').replace(/^•\s*/, '');
        shown.forEach((it, i) => {
            const n = typeof it.count === 'number' ? (it.count > 99 ? '99+' : String(it.count)) : '';
            addSlot(i, it.icon, n, clean(it.text));
        });
        if (overflow) {
            addSlot(shown.length, `+${rest.length}`, '', rest.map(it => clean(it.text)).join('\n'));
        }
        return c;
    }
};