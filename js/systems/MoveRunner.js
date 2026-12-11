// js/systems/MoveRunner.js
//
// 宣告式招式執行器。CombatSystem.executeEnemyIntent 完成前置處理後，
// 若 intent 帶 effects（或 run），就交給這裡；其餘仍走舊 if 鏈。
// MoveRunner 不 import CombatSystem（由呼叫端傳入 cs），避免循環依賴。

// handler 簽名：(ctx, intent) => void
//   ctx = { cs, attacker, target, intent, log, enemies, hero, targets, to, halt }
//   ctx.targets：本次 effect 依 `to` 解析出的目標陣列
//   ctx.halt = true：handler 可要求中止後續 effects（自爆、逃亡用）
//   handler.defaultTo：該 handler 未指定 to 時的預設目標（例如 selfBuff 可設 'self'）
// Step 2 才會往這裡填 damage / status / heal ...
export const STEPWISE_DELAY_MS = 300;
export const MOVE_HANDLERS = {};
// 🟢 「打到才給」：這些對我方的效果，只給預判會被主要傷害打中的成員
const GATED_EFFECTS = new Set(['status', 'effect', 'breakArmor']);
export class MoveRunner {
    // 函式型欄位：在「執行當下」才計算
    static resolve(v, ctx) {
        return typeof v === 'function' ? v(ctx) : v;
    }

    // 邏輯是否在每一擊之間真正暫停。畫面演出已改由戰報標記驅動，所以預設不暫停；
    // 只有需要「停下來等玩家輸入」的招式（日後的 QTE 彈反）才明確寫 stepwise: true
    static isStepwise(intent) {
        return !!(intent && intent.stepwise === true);
    }

    // 這個招式是否有「對玩家方」的效果（決定要不要鎖定目標）。intent.lockTarget 可明確覆寫
    static targetsHero(intent) {
        if (!intent) return false;
        if (intent.lockTarget !== undefined) return !!intent.lockTarget;
        const effectHit = (intent.effects || []).some(name => {
            const h = MOVE_HANDLERS[name];
            const to = intent[`${name}To`] || intent.to || (h && h.defaultTo) || 'hero';
            return to === 'hero';
        });
        return effectHit || typeof intent.run === 'function';
    }

    // 預判本招式的「主要傷害」會不會打中各個我方成員（只看閃避；多段：段數 > 閃避次數 才算打中）
    // 帶 [effect]When 條件的傷害不算主要傷害；真實傷害必中。回傳 Map<成員, 是否打中>
    static buildHitPlan(intent, ctx) {
        const plan = new Map();
        const cs = ctx.cs;
        const trueDmg = !!(intent.trueDamage || intent.unblockable);
        const hitsOn = new Map();
        (intent.effects || []).forEach(name => {
            if (name !== 'attack' && name !== 'damage') return;
            if (typeof intent[`${name}When`] === 'function') return;
            const h = MOVE_HANDLERS[name];
            const to = intent[`${name}To`] || intent.to || (h && h.defaultTo) || 'hero';
            if (to !== 'hero' && to !== 'party') return;
            const hits = this.resolve(intent.hits, ctx) || 1;
            const per = name === 'attack' ? hits : hits * (Array.isArray(intent.damage) ? intent.damage.length : 1);
            this.resolveTargets(to, ctx).forEach(t => {
                if (cs.isPartyMember(t)) hitsOn.set(t, (hitsOn.get(t) || 0) + per);
            });
        });
        hitsOn.forEach((n, t) => plan.set(t, trueDmg || n > (t.dodgeCount || 0)));
        return plan;
    }

    // to：'hero'(預設) / 'self' / 'allies'(含自己) / 'otherAllies' / 'randomAlly'(其他友軍) / 'lowestAlly'/ 'party'
    static resolveTargets(to, ctx) {
        const { cs, attacker, target, enemies } = ctx;
        const alive = (enemies || []).filter(e => e && e.hp > 0);
        const others = alive.filter(e => e !== attacker);
        switch (to) {
            case 'self': return [attacker];
            case 'allies': return alive;
            case 'otherAllies': return others;
            case 'randomAlly':   // 沿用舊程式的 Math.random 寫法，測試固定種子時抽法一致
                return others.length ? [others[Math.floor(Math.random() * others.length)]] : [];
            case 'selfAndRandomAlly': {   // 自己 + 隨機一位其他友軍（沒有其他友軍時只有自己）
                const r = others.length ? [others[Math.floor(Math.random() * others.length)]] : [];
                return [attacker, ...r];
            }
            case 'lowestAlly': {
                const t = cs.getLowestHpPercentAlly(alive);
                return t ? [t] : [];
            }
            case 'party': return cs.getAliveParty();   // 全隊存活成員（S7 起全體招式改標這個）
            case 'hero':
            default:
                return target ? [target] : [];
        }
    }

    // 同步版：整段跑完，暫停點直接略過（DEBUG、compareMoves、舊流程用）
    static execute(cs, attacker, target, intent, log, enemies) {
        const it = this.executeSteps(cs, attacker, target, intent, log, enemies, false);
        while (!it.next().done) { /* 暫停點略過 */ }
    }

    // 可暫停版（generator）：handler 可回傳 generator，yield { type:'PAUSE', ms } 把控制權交回流程
    static *executeSteps(cs, attacker, target, intent, log, enemies, pausable = false) {
        const safeLog = typeof log === 'function' ? log : console.log;
        const ctx = {
            cs, attacker, target, intent, enemies,
            log: safeLog,
            hero: cs.getLead() || target,
            party: cs.getAliveParty(),
            targets: [], to: 'hero', halt: false,
            stepwise: pausable && this.isStepwise(intent)
        };
        // 供 run 寫成 generator 時使用：`yield* c.step();` 逐段模式下暫停一下，其餘情況什麼都不做
        ctx.step = function* () {
            if (ctx.stepwise) yield { type: 'PAUSE', ms: STEPWISE_DELAY_MS };
        };

        // capture：出手當下把狀態存進 ctx（例如 { spent: c => c.attacker.ct }），供後續函式型欄位讀取
        if (intent.capture) {
            Object.keys(intent.capture).forEach(k => { ctx[k] = this.resolve(intent.capture[k], ctx); });
        }
        ctx.hitPlan = this.buildHitPlan(intent, ctx);

        // 開場文字（舊分支多半以「發動【招式名】」開頭）
        if (intent.openMsg) {
            const m = this.resolve(intent.openMsg, ctx);
            if (m) safeLog(m);
        }

        // consumeCt 時機：預設 after；烈焰琉璃的 ct setter 有副作用，必要時可指定 'before'
        const timing = intent.consumeCtTiming === 'before' ? 'before' : 'after';
        const consume = () => {
            const n = this.resolve(intent.consumeCt, ctx);
            if (n) attacker.ct = Math.max(0, attacker.ct - n);
        };
        if (timing === 'before') consume();

        for (const name of (intent.effects || [])) {
            if (ctx.halt) break;

            const handler = MOVE_HANDLERS[name];
            if (typeof handler !== 'function') {
                console.error(`⚠️ [MoveRunner] 未知的 effect: ${name}（招式 ${intent.id}）`);
                continue;
            }

            // 目標優先序：`${effect}To` > intent.to > handler.defaultTo > 'hero'
            const to = intent[`${name}To`] || intent.to || handler.defaultTo || 'hero';

            // 防呆：對玩家的 effect 在玩家已死時略過；自身/友軍類 effect 不受影響
            if (to === 'hero' && (!target || target.hp <= 0)) continue;
            if (to === 'party' && cs.getAliveParty().length === 0) continue;

            // 條件：`${effect}When`
            const when = intent[`${name}When`];
            if (typeof when === 'function' && !when(ctx)) continue;

            ctx.to = to;
            ctx.targets = this.resolveTargets(to, ctx);
            // 打到才給：被預判閃避的成員不給附帶效果；全員都被擋掉就整個效果（含戰報）略過
           if (ctx.hitPlan.size > 0 && GATED_EFFECTS.has(name)) {
               const kept = ctx.targets.filter(t => ctx.hitPlan.get(t) !== false);
               if (ctx.targets.length > 0 && kept.length === 0) continue;
               ctx.targets = kept;
           }
            const r = handler(ctx, intent);
            if (r && typeof r.next === 'function') yield* r;
        }

        // 保底：所有 effects 之後執行；只寫 run 的招式 effects 可省略
        if (typeof intent.run === 'function') {
            const r = intent.run(ctx);
            if (r && typeof r.next === 'function') yield* r;
        }

        if (timing === 'after') consume();

        // 取代舊分支各自呼叫的 applyBossHealOnSpecial，招式宣告 bossHeal: true 即可
        if (intent.bossHeal) {
           // 回血依「實際打到的目標」：run 招式自行填 ctx.healTargets；全體招式取預判打中的成員
           let basis = ctx.healTargets;
           if (!basis && intent.scope === 'ALL') basis = cs.getAliveParty().filter(m => ctx.hitPlan.get(m) !== false);
           cs.applyBossHealOnSpecial(attacker, basis || target, safeLog);
       }
    }
}