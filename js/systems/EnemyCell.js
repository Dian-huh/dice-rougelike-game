// js/systems/EnemyCell.js
// 右欄敵人資訊格（S12-b）。純繪製；底板的點擊區註冊到該敵人的 ActorView。
// 下緣 stripH 高度預留給狀態效果圖標（S12-d）。
import { CombatSystem } from './CombatSystem.js';
import { StatusStrip } from './StatusStrip.js';

export const EnemyCell = {
    /** cfg: { w, h, stripH, font:{ name, bar, stat, tag, face, statusItems, onStatusClick } }；回傳 container（原點在左上角） */
    draw(scene, enemy, x, y, cfg, view) {
        const { w, h, stripH, font } = cfg;
        const mainH = h - stripH;
        const c = scene.add.container(x, y);
        const T = (tx, ty, str, size, fill, extra = {}) =>
            scene.add.text(tx, ty, str, { fontSize: `${size}px`, fill, padding: { x: 0, y: 2 }, ...extra });

        const bg = scene.add.rectangle(0, 0, w, h, 0x1f1118, 0.92).setOrigin(0, 0).setStrokeStyle(3, 0x883333);
        c.add(bg);
        view.addHit(bg, 3, 0x883333);

        // 頭像（先用色塊＋emoji 佔位）
        const pic = Math.min(mainH - 8, 96);
        c.add(scene.add.rectangle(4, 4, pic, pic, 0x6a3434).setOrigin(0, 0).setStrokeStyle(2, 0x000000));
        c.add(scene.add.text(4 + pic / 2, 4 + pic / 2, String(enemy.name).split(' ')[0] || '?', { fontSize: `${font.face}px` }).setOrigin(0.5));

        // 狀態標籤蓋在頭像下緣
        const tags = [];
        if (enemy.isOD) tags.push('🔥OD狂暴');
        if (enemy.isBreak) tags.push('💫Break');
        if (enemy.isFlying) tags.push('🦅飛行');
        if (tags.length > 0) {
            c.add(scene.add.text(8, 4 + pic - 2, tags.join('\n'), {
                fontSize: `${font.tag}px`, fill: '#ffffff', backgroundColor: 'rgba(0,0,0,0.65)', padding: { x: 2, y: 1 }
            }).setOrigin(0, 1));
        }

        // 文字區：名稱 → HP 條 → 格擋/攻 → CT/OD
        const tx = 4 + pic + 10, tw = w - tx - 8;
        let cy = 2;
        const nameT = T(tx, cy, enemy.name, font.name, '#ff9999', { wordWrap: { width: tw }, maxLines: 1 });
        c.add(nameT);
        cy += nameT.height + 2;

        const bh = 22;
        c.add(scene.add.rectangle(tx, cy, tw, bh, 0x0a0a0a).setOrigin(0, 0).setStrokeStyle(1, 0x444444));
        const ratio = Phaser.Math.Clamp(enemy.maxHp > 0 ? enemy.hp / enemy.maxHp : 0, 0, 1);
        if (ratio > 0) c.add(scene.add.rectangle(tx, cy, tw * ratio, bh, 0xcc3333).setOrigin(0, 0));
        c.add(scene.add.text(tx + tw / 2, cy + bh / 2, `${enemy.hp}/${enemy.maxHp}`, {
            fontSize: `${font.bar}px`, fill: '#ffffff'
        }).setOrigin(0.5));
        cy += bh + 3;

        const r1 = T(tx, cy, `格擋 ${enemy.block || 0}　攻 ${CombatSystem.getEffectiveEnemyAtk(enemy)}`, font.stat, '#ffcccc');
        c.add(r1);
        cy += r1.height;

        const res = [];
        if (enemy.maxCt > 0) res.push(`CT ${enemy.ct || 0}/${enemy.maxCt}`);
        if (enemy.maxOd > 0) res.push(`OD ${enemy.od || 0}/${enemy.maxOd}`);
        if (res.length > 0) c.add(T(tx, cy, res.join('　'), font.stat, '#aaccff'));

        // 下緣：狀態效果圖標列（格擋、Break、OD、飛翔已在上方顯示，由呼叫端濾掉）
        const strip = StatusStrip.draw(scene, cfg.statusItems, { x: 6, y: mainH + 2, w: w - 12, h: stripH - 4 }, { onClick: cfg.onStatusClick });
        c.add(strip);
        c.hoverObjects = strip.hitObjects;

        return c;
    }
};