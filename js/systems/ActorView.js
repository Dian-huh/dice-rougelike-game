// js/systems/ActorView.js
// 戰鬥中角色／敵人的畫面物件（S12-b）。目前是色塊佔位，之後換成立繪時只改這個檔。
// 介面：onClick（平常點擊）、pickOn/pickOff（選目標時的高亮與點擊）、addHit（把資訊格等額外點擊區綁進來）、
// setIntent（意圖圖標＋提示）、setTargeted（被鎖定紅框）。
// playAttack / playHit / playDeath 預留給 S14 戰鬥演出，現在是空函式。
import { GAME_W } from '../config/layout.js';

export class ActorView {
    /** cfg: { kind:'member'|'enemy', x, y（中心）, w, h, scale?, depth? } */
    constructor(scene, actor, cfg) {
        this.scene = scene;
        this.actor = actor;
        this.onClick = null;
        this._pickCb = null;
        this._hits = [];
        this._destroyed = false;
        this._intent = null;
        this._tip = null;
        this._tipText = '';

        const isEnemy = cfg.kind === 'enemy';
        const dead = cfg.dead ?? (actor.hp <= 0);
        const w = cfg.w * (cfg.scale || 1), h = cfg.h * (cfg.scale || 1);
        this.w = w;
        this.h = h;
        this.baseStroke = dead ? 0x555555 : (isEnemy ? 0xff7777 : 0x66ccff);
        this.container = scene.add.container(cfg.x, cfg.y).setDepth(cfg.depth ?? 5);

        this._baseFill = dead ? 0x2a2a2e : (isEnemy ? 0x6a3434 : 0x2f4f6a);
        this._baseAlpha = dead ? 0.55 : 1;
        this.body = scene.add.rectangle(0, 0, w, h, this._baseFill, this._baseAlpha);
        const face = isEnemy ? (String(actor.name).split(' ')[0] || '?') : String(actor.name).charAt(0);
        const faceText = scene.add.text(0, -h * 0.08, face, {
            fontSize: `${Math.round(w * 0.42)}px`, fill: dead ? '#666666' : '#ffffff'
        }).setOrigin(0.5);
        const nameText = scene.add.text(0, h / 2 - 8, `${dead ? '💀 ' : ''}${actor.name}`, {
            fontSize: '20px', fill: dead ? '#777777' : '#ffffff', align: 'center', wordWrap: { width: w - 8 }
        }).setOrigin(0.5, 1);
        this.container.add([this.body, faceText, nameText]);
        this._bodyHit = this.addHit(this.body, 3, this.baseStroke);
    }

    // 額外的點擊區（例如敵人資訊格的底板）：平常觸發 onClick，選目標時觸發 pickOn 的回呼並一起高亮
    addHit(rect, baseW, baseColor) {
        const hv = { rect, base: { w: baseW, c: baseColor } };
        this._hits.push(hv);
        rect.setInteractive({ useHandCursor: true }).on('pointerdown', () => this._handleClick());
        return hv;
    }

    _handleClick() {
        if (this._destroyed) return;
        if (this._pickCb) this._pickCb();
        else if (this.onClick) this.onClick();
    }

    // 供外部（例如資訊格的圖標列）觸發與點佔位相同的行為：平常開狀態詳情，選目標時選定這個角色
    click() { this._handleClick(); }

    _refreshStroke() {
        this._hits.forEach(hv => {
            if (!hv.rect.active) return;
            if (this._pickCb) hv.rect.setStrokeStyle(5, 0xffff00);
            else hv.rect.setStrokeStyle(hv.base.w, hv.base.c);
        });
    }

    pickOn(cb) {
        if (this._destroyed) return;
        this._pickCb = cb;
        this._refreshStroke();
    }

    pickOff() {
        if (this._destroyed) return;
        this._pickCb = null;
        this._refreshStroke();
    }

    // 被敵人鎖定：紅框（多人時由場景判斷）
    setTargeted(flag) {
        if (this._destroyed || this.actor.hp <= 0) return;
        this._bodyHit.base = flag ? { w: 5, c: 0xff5555 } : { w: 3, c: this.baseStroke };
        this._refreshStroke();
    }

    setParryWarn(flag) {
        if (this._destroyed || this.actor.hp <= 0) return;
        this._bodyHit.base = flag ? { w: 5, c: 0xb05cff } : { w: 3, c: this.baseStroke };
        this._refreshStroke();
    }

    // 這個角色所有可被滑鼠指到的物件（佔位本體、資訊格底板、意圖圖標），供場景登記 hover 用
    hitObjects() {
        return [...this._hits.map(h => h.rect), ...(this._intentHit ? [this._intentHit] : [])];
    }

    // 白色外框疊層（hover 高亮）：不改原本的邊框，所以黃框／紅框都不受影響
    setHighlight(flag) {
        if (this._destroyed) return;
        this._hits.forEach(hv => {
            const r = hv.rect;
            if (flag && !hv.ov && r.parentContainer) {
                const left = r.x - r.width * r.originX, top = r.y - r.height * r.originY;
                hv.ov = this.scene.add.rectangle(left - 4, top - 4, r.width + 8, r.height + 8)
                    .setOrigin(0, 0).setFillStyle(0xffffff, 0).setStrokeStyle(6, 0xffffff);
                r.parentContainer.add(hv.ov);
            }
            if (hv.ov) hv.ov.setVisible(!!flag);
        });
    }

    // 意圖圖標（頭上）＋傷害數字；桌機滑鼠移上去、觸控點一下顯示提示
    setIntent(info, desc) {
        if (this._destroyed) return;
        if (this._intent) { this._intent.destroy(); this._intent = null; this._intentHit = null; }
        this._hideTip();
        if (!info) return;
        this._tipText = desc || '';

        const s = this.scene;
        const g = s.add.container(0, -this.h / 2 - 42);
        g.add(s.add.circle(0, 0, 34, 0x1a1a24).setStrokeStyle(3, 0xffcc00));
        g.add(s.add.text(0, 0, info.icon, { fontSize: '38px' }).setOrigin(0.5));
        let extra = 0;
        if (info.number) {
            const n = s.add.text(42, 0, String(info.number), {
                fontSize: '30px', fill: '#ffdddd', stroke: '#000000', strokeThickness: 4
            }).setOrigin(0, 0.5);
            g.add(n);
            extra = 8 + n.width;
        }
        const hit = s.add.rectangle((extra - 0) / 2, 0, 68 + extra, 68, 0xffffff, 0.001).setInteractive();
        this._intentHit = hit;
        g.add(hit);
        if (s.sys.game.device.input.touch) {
            hit.on('pointerdown', () => (this._tip ? this._hideTip() : this._showTip()));
        } else {
            hit.on('pointerover', () => this._showTip());
            hit.on('pointerout', () => this._hideTip());
        }
        this.container.add(g);
        this._intent = g;
    }

    _showTip() {
        if (this._destroyed || this._tip || !this._tipText) return;
        const s = this.scene;
        const t = s.add.text(12, 8, this._tipText, { fontSize: '24px', fill: '#ffffff', wordWrap: { width: 520 }, lineSpacing: 4 });
        const bw = Math.ceil(t.width) + 24, bh = Math.ceil(t.height) + 16;
        const bg = s.add.rectangle(0, 0, bw, bh, 0x111122, 0.97).setOrigin(0, 0).setStrokeStyle(2, 0xffcc00);
        const wx = this.container.x, wy = this.container.y - this.h / 2 - 42;
        const px = Phaser.Math.Clamp(wx - bw / 2, 8, GAME_W - bw - 8);
        let py = wy - 44 - bh;
        if (py < 8) py = wy + 44;   // 上方放不下就放到圖標下方
        this._tip = s.add.container(px, py, [bg, t]).setDepth(1350);
    }

    _hideTip() {
        if (this._tip) { this._tip.destroy(); this._tip = null; }
    }

    // ---- 預留給 S14 戰鬥演出（目前不做事）----
    playAttack(targetView) {}
    // 受擊：白閃 90ms＋左右小幅抖動
    playHit() {
        if (this._destroyed) return;
        const s = this.scene;
        this.body.setFillStyle(0xffffff, 1);
        s.time.delayedCall(90, () => {
            if (!this._destroyed) this.body.setFillStyle(this._baseFill, this._baseAlpha);
        });
        if (this._shake) this._shake.stop();
        const baseX = this.container.x;
        this._shake = s.tweens.add({
            targets: this.container, x: baseX + 8, duration: 40, yoyo: true, repeat: 2,
            onComplete: () => { if (!this._destroyed) this.container.x = baseX; }
        });
    }
    playDeath() {}

    // 之後攻擊移動、特效定位用：'head' | 'center' | 'feet'
    getAnchor(name = 'center') {
        const { x, y } = this.container;
        if (name === 'head') return { x, y: y - this.h / 2 };
        if (name === 'feet') return { x, y: y + this.h / 2 };
        return { x, y };
    }

    destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        if (this._shake) this._shake.stop();
        this._hideTip();
        this.container.destroy();
    }
}