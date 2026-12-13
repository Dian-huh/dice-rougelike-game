// js/systems/MemberPanel.js
// 戰鬥畫面左欄的成員面板（S12-a）。純繪製：不改任何遊戲狀態，互動一律走 opts 回呼。
// 尺寸由設計稿比例換算（REF_*），字級由呼叫端的 cfg.font 決定（單位：實際像素）。
import { CombatSystem } from './CombatSystem.js';
import { BattleFlowSystem } from './BattleFlowSystem.js';
import { FLAGS } from '../config/flags.js';
import { StatusStrip } from './StatusStrip.js';
import { HoverTip } from './HoverTip.js';

const REF_W = 815, REF_MAIN_H = 250;   // 設計稿（不含下方圖標區）的尺寸

export const MemberPanel = {
    /**
     * cfg: { w, h, stripH, font:{ name, initial, stat, tag, hp, skill } }（stripH＝下緣預留給狀態圖標的高度）
     * opts: { isTargeted, battleOver, onClick, onSkill }
     * 回傳 container（座標原點在面板左上角），由呼叫端負責銷毀
     */
    draw(scene, member, x, y, cfg, opts = {}) {
        const { w, h, stripH, font } = cfg;
        const mainH = h - stripH;
        const rx = (v) => v * (w / REF_W);
        const ry = (v) => v * (mainH / REF_MAIN_H);
        const txt = (tx, ty, str, size, fill, extra = {}) =>
            scene.add.text(tx, ty, str, { fontSize: `${size}px`, fill, ...extra });
        const sv = (k) => (opts.shown && opts.shown[k] !== undefined) ? opts.shown[k] : member[k];   // 序列播放中以「顯示狀態」為準
        const dead = sv('hp') <= 0;
        const c = scene.add.container(x, y);
        // EX（E2）：有 EX 條且有 EX 技能的成員；充滿時頭像可點擊發動
        const exMax = member.exMax || 0;
        const exVal = Math.min(exMax, Math.max(0, sv('exGauge') || 0));
        const exReady = !dead && exMax > 0 && !!member.exSkill && exVal >= exMax - 1e-6;

        // 底板：點擊開狀態詳情；被敵人鎖定時紅框
        const bg = scene.add.rectangle(0, 0, w, h, dead ? 0x15151a : 0x111122, 0.92).setOrigin(0, 0);
        bg.setStrokeStyle(3, opts.isTargeted ? 0xff5555 : (dead ? 0x333344 : 0x2a6a4a));
        bg.setInteractive({ useHandCursor: true }).on('pointerdown', () => { if (opts.onClick) opts.onClick(); });
        c.add(bg);
        const hoverObjs = [bg];

        // 頭像（先用色塊＋首字佔位）。EX 充滿時外框轉金、閃爍，點擊＝發動 EX 技能
        const pw = rx(170), ph = ry(170);
        const portrait = scene.add.rectangle(0, 0, pw, ph, dead ? 0x222226 : 0x2b3a4a).setOrigin(0, 0)
            .setStrokeStyle(exReady ? 5 : 2, exReady ? 0xffdd55 : 0x000000);
        c.add(portrait);
        if (exReady) {
            portrait.setInteractive({ useHandCursor: true }).on('pointerdown', () => { if (opts.onEx) opts.onEx(); });
            hoverObjs.push(portrait);
            const glow = scene.add.rectangle(0, 0, pw, ph, 0xffdd55, 1).setOrigin(0, 0).setAlpha(0.3);
            c.add(glow);
            const glowTween = scene.tweens.add({ targets: glow, alpha: 0.05, yoyo: true, repeat: -1, duration: 600 });
            c.once('destroy', () => glowTween.stop());
        }
        c.add(txt(pw / 2, ph / 2 + 6, member.name.charAt(0), font.initial, dead ? '#555555' : '#ffffff').setOrigin(0.5));
        c.add(txt(4, 0, `${dead ? '💀' : ''}${opts.isTargeted ? '🎯' : ''}${member.name}`, font.name, dead ? '#777777' : '#ffcc66'));
        if (!dead && member.overrideDice != null) {
            c.add(txt(pw - 4, ph - 2, `🎲${member.overrideDice}`, font.name, '#ffff66').setOrigin(1, 1));   // 預定骰徽章
        }

        // 數值兩行
        const effArmorMax = CombatSystem.getEffectiveArmorMax(member);
        const armorLeft = Math.max(0, effArmorMax - (sv('armorHits') || 0));
        const sx0 = rx(182);
        const statFill = dead ? '#777777' : '#ffffff';
        c.add(txt(sx0, ry(14),
            `攻擊力:${CombatSystem.getEffectiveAtk(member)} 爆擊:+${CombatSystem.getEffectiveCritBonus(member)}`,
            font.stat, statFill));
        c.add(txt(sx0, ry(72),
            `格擋:${sv('block') || 0} 閃避:${sv('dodgeCount') || 0} 護甲值:${armorLeft}/${effArmorMax}${sv('isVulnerable') ? '⚠️' : ''}`,
            font.stat, statFill));

        // 角色專屬標籤（爆擊右側）：最多 3 個，其餘收成 +N；放不下的字會被截斷
        if (!dead && typeof member.getPanelTags === 'function') {
            const tags = member.getPanelTags() || [];
            if (tags.length > 0) {
                const shown = tags.slice(0, 3).join(' ') + (tags.length > 3 ? ` +${tags.length - 3}` : '');
                const tx = sx0 + font.stat * 9.5;
                c.add(txt(tx, ry(14) + 2, shown, font.tag, '#ffcc66', { wordWrap: { width: w - tx - 6 }, maxLines: 1 }));
            }
        }

        // HP 條（右端斜切）：血量變動時，從「上次畫面顯示的血量」滑到目前血量
        const bx = rx(178), by = ry(140), bw = rx(550), bh = ry(65);
        const slant = bh * 0.4;
        const g = scene.add.graphics();
        c.add(g);
        c.add(txt(bx + 8, by + bh / 2, 'HP', font.hp, '#ffffff').setOrigin(0, 0.5));
        const hpText = txt(bx + bw - slant - 8, by + bh / 2, '', font.hp, '#ffffff').setOrigin(1, 0.5);
        c.add(hpText);
        const showHp = (v) => {
            g.clear();
            g.fillStyle(0x0a0a0a, 1);
            g.fillPoints([{ x: bx, y: by }, { x: bx + bw, y: by }, { x: bx + bw - slant, y: by + bh }, { x: bx, y: by + bh }], true);
            const ratio = Phaser.Math.Clamp(member.maxHp > 0 ? v / member.maxHp : 0, 0, 1);
            if (ratio > 0) {
                const fw = bw * ratio;
                g.fillStyle(dead ? 0x444444 : 0x22cc22, 1);
                g.fillPoints([{ x: bx, y: by }, { x: bx + fw, y: by }, { x: bx + Math.max(0, fw - slant), y: by + bh }, { x: bx, y: by + bh }], true);
            }
            hpText.setText(`${Math.max(0, Math.round(v))}/${member.maxHp}`);
        };
        const hpNow = sv('hp');
        const fromHp = opts.fromHp ?? hpNow;
        showHp(fromHp);
        if (fromHp !== hpNow) {
            const hpTween = scene.tweens.addCounter({
                from: fromHp, to: hpNow, duration: opts.hpMs ?? 260, ease: 'Sine.easeOut',
                onUpdate: (t) => showHp(t.getValue())
            });
            c.once('destroy', () => hpTween.stop());   // 面板重建時停掉，避免畫到已銷毀的物件
        }

        // EX 條（E2）：有 EX 的成員才畫；滿條時轉金色
        if (!dead && exMax > 0) {
            const g2 = scene.add.graphics();
            const ey = ry(208), eh = ry(40), es = eh * 0.4;
            const ex = rx(178), ew = rx(305);
            const pts = (w) => [{ x: ex, y: ey }, { x: ex + w, y: ey }, { x: ex + w - es, y: ey + eh }, { x: ex, y: ey + eh }];
            g2.fillStyle(0x0a0a0a, 1); g2.fillPoints(pts(ew), true);
            if (exVal > 0) { g2.fillStyle(exReady ? 0xffcc33 : 0x33aaff, 1); g2.fillPoints(pts(ew * exVal / exMax), true); }
            g2.lineStyle(2, exReady ? 0xffee88 : 0x33aaff, 1); g2.strokePoints(pts(ew), true);
            c.add(g2);
            c.add(txt(ex + 6, ey + eh / 2, `EX ${Math.floor(exVal)}/${exMax}`, 14, '#ffffff').setOrigin(0, 0.5));
        }

        // AP 三格常駐顯示
        if (!dead) {
            const q = scene.add.graphics();
            const ey = ry(208), eh = ry(40), es = eh * 0.4;
            const apx = rx(487), apw = rx(70), apg = rx(1);
            const ap = Math.max(0, member.ap ?? 0);
            const para = (px, py, pw, ph, s) => [{ x: px + s, y: py }, { x: px + pw, y: py }, { x: px + pw - s, y: py + ph }, { x: px, y: py + ph }];
            for (let i = 0; i < 3; i++) {
                const points = para(apx + i * (apw + apg), ey, apw, eh, es);
                q.fillStyle(i < ap ? 0x1e78ff : 0x1b2a44, 1);
                q.fillPoints(points, true);
                if (member.ap === 0) {
                    q.lineStyle(2, 0xff5555, 1);
                    q.strokePoints(points, true);
                }
            }
            c.add(q);
        }

        // 招架鈕：準備階段可用；低 AP 時仍可點擊以顯示戰報提示
        if (!dead && !opts.battleOver) {
            const q = scene.add.graphics();
            const gy = ry(140), gh = ry(115);
            const guardPts = [{ x: rx(740), y: gy }, { x: rx(810), y: gy }, { x: rx(765), y: gy + gh }, { x: rx(695), y: gy + gh }];
            const guarding = opts.guarding === true;
            const lowAp = !guarding && member.ap < 1;
            q.fillStyle(guarding ? 0x168cff : (lowAp ? 0x3a3f4a : 0x53677f), 1); q.fillPoints(guardPts, true);
            q.lineStyle(2, 0x000000, 1); q.strokePoints(guardPts, true);

            c.add(q);
            const guardButton = scene.add.rectangle(rx(695), gy, rx(115), gh, 0xffffff, 0).setOrigin(0, 0)
                .setInteractive({ useHandCursor: true })
                .on('pointerdown', () => { if (opts.onGuard) opts.onGuard(); });
            c.add(guardButton);
            hoverObjs.push(guardButton);
            c.add(txt(rx(752), gy + gh / 2, guarding ? '招架中' : '招架', guarding ? 15 : 17,
                lowAp ? '#666666' : '#ffffff', { align: 'center', lineSpacing: 0 }).setOrigin(0.5));
            HoverTip.attach(scene, guardButton,
                () => '招架：消耗 1 AP。本回合跳過攻擊骰行動，結算開始時獲得 10 點格擋，受到的傷害減半。再按一次可取消並返還 AP。',
                () => ({ x: x + w + 12, y: y + gy }));
        }

        // 技能鈕（頭像下方）＝現有主動技能；倒下或戰鬥結束後不顯示
        // 按鈕顯示技能名稱（由角色的 getActiveSkillInfo() 提供，沒有就退回「技能」）；冷卻中多一行「冷卻 N」
        if (!dead && !opts.battleOver) {
            const canUse = BattleFlowSystem.canUseActiveSkill(member).canUse;
            const info = (typeof member.getActiveSkillInfo === 'function')
                ? member.getActiveSkillInfo() : { name: '技能', desc: '' };
            const cd = member.cdActiveSkill || 0;
            const sw = pw, sh = ry(76), sy = ry(172);
            const sb = scene.add.rectangle(0, sy, sw, sh, canUse ? 0x1f5fd0 : 0x2a2f3a).setOrigin(0, 0).setStrokeStyle(2, 0x000000);
            sb.setInteractive({ useHandCursor: true }).on('pointerdown', () => { if (opts.onSkill) opts.onSkill(); });
            hoverObjs.push(sb);
            // 名稱太長時縮小字級，確保放得進按鈕寬度
            const nameSize = Math.max(11, Math.min(cd > 0 ? font.skill - 3 : font.skill, Math.floor((sw - 8) / Math.max(1, info.name.length))));
            const label = cd > 0 ? `${info.name}\n冷卻 ${cd}` : info.name;
            c.add([sb, txt(sw / 2, sy + sh / 2, label, nameSize, canUse ? '#ffffff' : '#888888', { align: 'center', lineSpacing: 0 }).setOrigin(0.5)]);
            // 桌機 hover：提示框顯示在面板右側
            HoverTip.attach(scene, sb,
                () => `【${info.name}】${cd > 0 ? `（冷卻 ${cd}）` : ''}\n${info.desc || ''}`,
                () => ({ x: x + w + 12, y: y + sy }));
        }

        // 面板下緣：狀態效果圖標列
        const strip = StatusStrip.draw(scene, opts.statusItems, { x: 6, y: mainH + 2, w: w - 12, h: stripH - 4 }, { onClick: opts.onClick });
        c.add(strip);
        hoverObjs.push(...strip.hitObjects);
        c.hoverObjects = hoverObjs;
        return c;
    }
};