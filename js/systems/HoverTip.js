// js/systems/HoverTip.js
// 通用滑鼠懸停提示框（桌機）。觸控裝置沒有 hover，整組略過（說明改看成員狀態詳情）。
// getText()：提示文字；getPos()：提示框左上角的畫面座標 { x, y }，會夾在畫面內
import { GAME_W, GAME_H } from '../config/layout.js';

export const HoverTip = {
    attach(scene, obj, getText, getPos) {
        if (scene.sys.game.device.input.touch) return;
        let tip = null;
        const hide = () => { if (tip) { tip.destroy(); tip = null; } };
        const show = () => {
            hide();
            const str = getText();
            if (!str) return;
            const t = scene.add.text(12, 8, str, { fontSize: '22px', fill: '#ffffff', wordWrap: { width: 420 }, lineSpacing: 4 });
            const bw = Math.ceil(t.width) + 24, bh = Math.ceil(t.height) + 16;
            const bg = scene.add.rectangle(0, 0, bw, bh, 0x111122, 0.97).setOrigin(0, 0).setStrokeStyle(2, 0x66ccff);
            const p = getPos();
            const x = Phaser.Math.Clamp(p.x, 8, GAME_W - bw - 8);
            const y = Phaser.Math.Clamp(p.y, 8, GAME_H - bh - 8);
            tip = scene.add.container(x, y, [bg, t]).setDepth(1350);
        };
        obj.on('pointerover', show);
        obj.on('pointerout', hide);
        obj.once('destroy', hide);   // 畫面重建時不要留下殘影
    }
};