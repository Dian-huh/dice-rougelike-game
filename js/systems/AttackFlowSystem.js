// js/systems/AttackFlowSystem.js
// S5：統一行動時間軸。每名存活成員與每隻存活敵人依速度排進佇列，輪到才行動。
//   平手規則：敵人先於玩家方；同為玩家依站位(party 順序)，同為敵人依 enemies 順序。
//   行動者：ctx._flow.actor（主流程）/ ctx._solo.actor（偷打流程），不再讀 ctx.hero。
import { CombatSystem } from './CombatSystem.js';
import { EffectEngine } from './EffectEngine.js';
import { MoveRunner } from './MoveRunner.js';
import { GuardSystem } from './GuardSystem.js';
import { FollowUpSystem, FOLLOWUP_WINDOW_MS, FOLLOWUP_COSTS, SWITCH_COST } from './FollowUpSystem.js';


export const AttackFlowSystem = {
    // ============================================================
    // 時間軸
    // ============================================================
    _buildTimeline(ctx) {
        const party = ctx.party || [ctx.hero];
        const members = party
            .map((m, slot) => ({ kind: 'member', who: m, speed: CombatSystem.getMemberSpeed(m), order: slot }))
            .filter(e => e.who.hp > 0);
        const foes = ctx.enemies
            .map((e, i) => ({ kind: 'enemy', who: e, speed: e.speedDice || 0, order: i }))
            .filter(e => e.who.hp > 0);
        return [...members, ...foes].sort((a, b) => {
            if (b.speed !== a.speed) return b.speed - a.speed;
            if (a.kind !== b.kind) return a.kind === 'member' ? -1 : 1;
            return a.order - b.order;
        });
    },

    // 行動序預覽（準備階段）：與結算時完全相同的排序，供畫面顯示
    getTimeline(ctx) {
        return this._buildTimeline(ctx).map(e => ({ who: e.who, kind: e.kind, speed: e.speed }));
    },

    // 通知畫面「行動序」：目前輪到誰、之後還有誰（含目前這位）。
    // ctx.mark 會把它排進戰報佇列，播到這一則時畫面才更新（沒有 mark 的環境，例如 DEBUG 對照測試，直接略過）
    _markOrder(ctx, flow, done) {
        if (typeof ctx.mark !== 'function') return;
        const list = done ? [] : flow.queue.slice(flow.cursor - 1)
            .filter(e => e.who.hp > 0)
            .map(e => ({ who: e.who, kind: e.kind, speed: e.speed }));
        ctx.mark({ type: 'TURN_ORDER', done, list });
    },

    begin(ctx) {
        GuardSystem.grantStartBlock(ctx.party || [ctx.hero], ctx.log);   // 招架者結算開始時獲得格擋
        CombatSystem.clearBreakLog();
        ctx._flow = { queue: this._buildTimeline(ctx), cursor: 0, actor: null, pendingReattacks: 0, enemyRun: null };
        return this._nextActor(ctx);
    },

    // 取下一個行動者：敵人直接執行，成員則進入該成員的攻擊骰行動
    // 戰鬥中途召喚的敵人不在佇列內，下回合才會行動
    _nextActor(ctx) {
        const flow = ctx._flow;
        while (true) {
            const over = ctx.enemies.every(e => e.hp <= 0) || ctx.party.every(m => m.hp <= 0);
            if (over || flow.cursor >= flow.queue.length) {
                this._markOrder(ctx, flow, true);
                CombatSystem.closeFirstStrikeWindow(CombatSystem.getLead());
                CombatSystem.setActingMember(null);
                GuardSystem.clearAll(ctx.party || [ctx.hero]);
                ctx._flow = null;
                return { type: 'DONE' };
            }

            const entry = flow.queue[flow.cursor++];
            if (entry.who.hp <= 0) continue;   // 輪到前已死亡（含同速被先打死）：跳過
            if (entry.kind === 'member' && GuardSystem.isGuarding(entry.who)) {
                ctx.log(`🛡️ ${entry.who.name} 正在招架，跳過本回合的攻擊骰行動`, 'player');
                continue;
            }
            this._markOrder(ctx, flow, false);

            if (entry.kind === 'enemy') {
                const step = this._executeEnemyAction(ctx, entry.who);
                if (step) return step;
                continue;
            }

            flow.actor = entry.who;
            flow.pendingReattacks = 0;
            flow.totalTimes = entry.who.atkCount || 1;
            flow.timesRemaining = flow.totalTimes;
            if (ctx.party.length > 1) ctx.log(`▶ 輪到 ${entry.who.name} 行動`, 'system');
            CombatSystem.setActingMember(entry.who);
            return this._startAction(ctx);
        }
    },

    resume(ctx, payload = {}) {
        const flow = ctx._flow;
        if (!flow) return { type: 'DONE' };

        if (flow.stage === 'WAIT_REROLL') return this._afterRerollDecision(ctx, payload);
        if (flow.stage === 'WAIT_TARGET') return this._afterTargetChosen(ctx, payload);
        if (flow.stage === 'WAIT_SOLO_TARGET' || flow.stage === 'WAIT_SOLO_REROLL') {
            return this._handleEmbeddedSoloResult(ctx, this.resumeSolo(ctx, payload));
        }
        if (flow.stage === 'WAIT_ENEMY_STEP') return this._advanceEnemyRun(ctx) || this._nextActor(ctx);
        if (flow.stage === 'WAIT_PARRY') return this._advanceEnemyRun(ctx, !!(payload && payload.parried)) || this._nextActor(ctx);
        if (flow.stage === 'WAIT_SWITCH') return this._afterSwitch(ctx, payload) || this._nextActor(ctx);
        if (flow.stage === 'WAIT_ENEMY_FOLLOWUP') {
            const r = this.resumeFollowUp(ctx, payload);
            if (r.type === 'NEED_FOLLOWUP') return r;
            return this._finishEnemyAction(ctx) || this._nextActor(ctx);
        }
        if (flow.stage === 'WAIT_FOLLOWUP') return this._handleEmbeddedFollowUpResult(ctx, this.resumeFollowUp(ctx, payload));
        if (flow.stage === 'WAIT_UPDATE') return this._startAction(ctx);
        return { type: 'DONE' };
    },

    _startAction(ctx) {
        const flow = ctx._flow;
        const hero = flow.actor;

        if (ctx.enemies.every(e => e.hp <= 0) || hero.hp <= 0 || flow.timesRemaining <= 0) {
            CombatSystem.closeFirstStrikeWindow(CombatSystem.getLead());
            return this._nextActor(ctx);
        }

        flow.timesRemaining -= 1;
        flow.actionIndex = flow.totalTimes - flow.timesRemaining;   // 1=第1次行動，2=第2次...
        return this._rollAndProceed(ctx);
    },

    // ============================================================
    // 偷打流程（瞬・連擊、再攻擊）：不比速度、敵方不反應
    // ============================================================
    beginSolo(ctx) {
        // 主流程內嵌時沿用目前行動者；卡片觸發時為出牌者（finalizeCardPlay 設定的 acting member）
        const actor = (ctx._flow && ctx._flow.actor) || CombatSystem.getActingMember() || ctx.hero;
        ctx._solo = { pendingReattacks: 0, actor };
        return this._soloRoll(ctx);
    },

    _endSolo(ctx) {
        ctx._solo = null;
        CombatSystem.setActingMember(ctx._flow ? ctx._flow.actor : null);
    },

    resumeSolo(ctx, payload = {}) {
        const solo = ctx._solo;
        if (!solo) return { type: 'DONE' };
        if (solo.stage === 'WAIT_REROLL') return this._soloAfterRerollDecision(ctx, payload);
        if (solo.stage === 'WAIT_TARGET') return this._soloAfterTarget(ctx, payload);
        return { type: 'DONE' };
    },

    // 🟢 加權版本：可依需求調整每個骰值的相對權重
    _rollMainActionDice(actionIndex) {
        if (actionIndex > 1) {
            const weightedPool = [
                { value: 1, weight: 3 },   // 普攻
                { value: 3, weight: 2 },   // 爆擊
                { value: 5, weight: 1 }    // 閃避
            ];
            const totalWeight = weightedPool.reduce((sum, e) => sum + e.weight, 0);
            let r = Math.random() * totalWeight;
            for (const entry of weightedPool) {
                r -= entry.weight;
                if (r <= 0) return entry.value;
            }
            return weightedPool[weightedPool.length - 1].value;
        }
        return Phaser.Math.Between(1, 6);
    },

    // 共用：威壓/指定骰覆蓋判定 + 擲骰。flowState = ctx._flow 或 ctx._solo（取其 actor）
    _rollActionDice(ctx, flowState, actionIndex) {
        const hero = flowState.actor;
        let actionDice;
        let allowReroll = true;
        const pressureFx = EffectEngine.getEntry(hero, 'debuff_pressure');
        if (hero.isPressured || (pressureFx && pressureFx.stacks > 0)) {
            actionDice = 1;
            hero.overrideDice = null;
            hero.isPressured = false;   // 舊一次性旗標照舊消耗；新效果由回合倒數解除
            ctx.log(`😱 【威壓】效果發動，攻擊骰被強制鎖定為 1 點！`, 'system');
            allowReroll = false;
        } else if (hero.overrideDice !== null) {
            actionDice = hero.overrideDice;
            hero.overrideDice = null;
            allowReroll = false;
        } else {
            actionDice = this._rollMainActionDice(actionIndex);
        }
        ctx.lastActionDice = actionDice;
        return { actionDice, allowReroll };
    },

    // 共用：查詢剩餘重骰次數（目前仍掛在 ctx.hero，S9 搬到 team.activeEffects）
    _checkRerollStep(ctx, actionDice, allowReroll) {
        const rerollsLeft = EffectEngine.getCounterRemaining(ctx.team || ctx.hero, 'reroll_attack_dice');
        if (allowReroll && rerollsLeft > 0) {
            return { type: 'NEED_REROLL_CONFIRM', actionDice, rerollsLeft };
        }
        return null;
    },

    // 共用：消耗一次重骰次數、重新擲骰、寫入log，回傳新骰值
    _consumeRerollAndReroll(ctx, actionIndex) {
        EffectEngine.consumeCounter(ctx.team || ctx.hero, 'reroll_attack_dice');
        const newDice = this._rollMainActionDice(actionIndex);
        ctx.lastActionDice = newDice;
        ctx.log(`🔄 重骰攻擊骰：新結果 [ ${newDice} ] 點`, 'system');
        return newDice;
    },

    // 共用：依骰值取得技能範圍，處理嘲諷鎖定與「僅剩一隻敵人不用選」的情況
    _resolveScopeAndTarget(ctx, hero, actionDice) {
        const { enemies } = ctx;
        const skill = hero.diceSkills[actionDice];
        // scope 可為字串，或 (hero) => 字串（技能隨狀態改變是否需要選目標時使用）
        const rawScope = skill && skill.scope;
        const scope = (typeof rawScope === 'function' ? rawScope(hero) : rawScope) || 'SINGLE_ENEMY';
        const aliveEnemies = enemies.filter(e => e.hp > 0);

        if (scope === 'SINGLE_ENEMY') {
            const targetable = CombatSystem.getTargetableEnemies(enemies);
            const tauntTarget = CombatSystem.getTauntTarget(targetable);
            if (tauntTarget) {
                return { skill, scope, aliveEnemies: targetable, target: tauntTarget, needsTarget: false };
            }
            if (targetable.length > 1) {
                return { skill, scope, aliveEnemies: targetable, target: null, needsTarget: true };
            }
            return { skill, scope, aliveEnemies: targetable, target: targetable[0] || null, needsTarget: false };
        }

        const target = aliveEnemies.length > 0 ? aliveEnemies[0] : null;
        return { skill, scope, aliveEnemies, target, needsTarget: false };
    },

    // 共用：主流程與偷打流程實際執行一次骰子技能，flowState 傳 ctx._flow 或 ctx._solo
    _executePlayerDiceActionCore(ctx, dice, targetEnemy, flowState, savedFlyingState = null) {
        const hero = flowState.actor;
        const skill = hero.diceSkills[dice];
        if (!skill) return;

        CombatSystem.setActingMember(hero);   // 擊殺歸屬、凍傷來源算在行動者身上
        const checkFlyingState = savedFlyingState !== null ? savedFlyingState : (targetEnemy ? targetEnemy.isFlying : false);
        // 🟢 E1：遠程技能可打到飛翔中的敵人。ranged 可為布林或 (hero) => 布林
        const isRanged = typeof skill.ranged === 'function' ? skill.ranged(hero) : !!skill.ranged;
        const flyingTargets = isRanged ? [] : targetEnemy
            ? (checkFlyingState ? [targetEnemy] : [])
            : ctx.enemies.filter(enemy => enemy.hp > 0 && enemy.isFlying);
        CombatSystem.beginFx(hero, skill.hitFx);
        const restoreFlyingMissTargets = CombatSystem.pushFlyingMissTargets(flyingTargets);
        try {
            skill.execute(hero, targetEnemy, CombatSystem, (m) => ctx.log(m, 'player'), flowState, ctx.enemies);
        } finally {
            try {
                CombatSystem.endFx();
            } finally {
                restoreFlyingMissTargets();
            }
        }
        CombatSystem.tickActionDOT(hero, (m) => ctx.log(m, 'player'));
    },

    _soloRoll(ctx) {
        const { enemies } = ctx;
        const solo = ctx._solo;
        const hero = solo.actor;
        if (enemies.every(e => e.hp <= 0) || hero.hp <= 0) {
            this._endSolo(ctx);
            return { type: 'DONE' };
        }

        const { actionDice, allowReroll } = this._rollActionDice(ctx, solo);
        solo.actionDice = actionDice;

        const rerollStep = this._checkRerollStep(ctx, actionDice, allowReroll);
        if (rerollStep) {
            solo.stage = 'WAIT_REROLL';
            return rerollStep;
        }

        return this._soloContinue(ctx, actionDice);
    },

    _soloAfterRerollDecision(ctx, payload) {
        const solo = ctx._solo;
        if (!solo) return { type: 'DONE' };

        if (payload && payload.reroll) {
            const newDice = this._consumeRerollAndReroll(ctx);
            solo.actionDice = newDice;

            const rerollStep = this._checkRerollStep(ctx, newDice, true);
            if (rerollStep) {
                solo.stage = 'WAIT_REROLL';
                return rerollStep;
            }
            return this._soloContinue(ctx, newDice);
        }

        return this._soloContinue(ctx, solo.actionDice);
    },

    _soloContinue(ctx, actionDice) {
        const solo = ctx._solo;
        const { scope, aliveEnemies, target, needsTarget } = this._resolveScopeAndTarget(ctx, solo.actor, actionDice);

        if (needsTarget) {
            solo.stage = 'WAIT_TARGET';
            solo.pendingScope = scope;
            solo.pendingDice = actionDice;
            return { type: 'NEED_TARGET', candidates: aliveEnemies };
        }

        return this._soloExecute(ctx, actionDice, scope, target);
    },

    _soloAfterTarget(ctx, payload) {
        const solo = ctx._solo;
        return this._soloExecute(ctx, solo.pendingDice, solo.pendingScope, payload && payload.target);
    },

    _soloExecute(ctx, actionDice, scope, chosenTarget) {
        const { enemies } = ctx;
        const hero = ctx._solo.actor;
        const repeatCount = CombatSystem.getRepeatCount(hero);

        if (scope === 'SELF' || scope === 'ALL_ENEMIES') {
            for (let r = 0; r < repeatCount; r++) {
                if (hero.hp <= 0) break;
                if (scope === 'ALL_ENEMIES' && enemies.every(e => e.hp <= 0)) break;
                this._executePlayerDiceActionSolo(ctx, actionDice, null);
            }
        } else if (chosenTarget && chosenTarget.hp > 0) {
            const wasFlying = chosenTarget.isFlying;
            for (let r = 0; r < repeatCount; r++) {
                if (hero.hp > 0 && chosenTarget.hp > 0) this._executePlayerDiceActionSolo(ctx, actionDice, chosenTarget, wasFlying);
            }
        }

        CombatSystem.closeFirstStrikeWindow(CombatSystem.getLead());

        if (ctx._solo.pendingReattacks > 0) {
            ctx._solo.pendingReattacks -= 1;
            return this._soloRoll(ctx);
        }
        this._endSolo(ctx);
        return { type: 'DONE' };
    },

    _executePlayerDiceActionSolo(ctx, dice, targetEnemy, savedFlyingState = null) {
        this._executePlayerDiceActionCore(ctx, dice, targetEnemy, ctx._solo, savedFlyingState);
    },

    // ============================================================
    // 主流程：目前行動者的一次攻擊骰行動
    // ============================================================
    _rollAndProceed(ctx) {
        const flow = ctx._flow;
        const { actionDice, allowReroll } = this._rollActionDice(ctx, flow, flow.actionIndex);
        flow.actionDice = actionDice;

        const rerollStep = this._checkRerollStep(ctx, actionDice, allowReroll);
        if (rerollStep) {
            flow.stage = 'WAIT_REROLL';
            return rerollStep;
        }

        return this._continueWithDice(ctx, actionDice);
    },

    _afterRerollDecision(ctx, payload) {
        const flow = ctx._flow;
        if (!flow) return { type: 'DONE' };

        if (payload && payload.reroll) {
            const newDice = this._consumeRerollAndReroll(ctx, flow.actionIndex);
            flow.actionDice = newDice;

            const rerollStep = this._checkRerollStep(ctx, newDice, true);
            if (rerollStep) {
                flow.stage = 'WAIT_REROLL';
                return rerollStep;
            }
            return this._continueWithDice(ctx, newDice);
        }

        return this._continueWithDice(ctx, flow.actionDice);
    },

    _continueWithDice(ctx, actionDice) {
        const flow = ctx._flow;
        const { scope, aliveEnemies, target, needsTarget } = this._resolveScopeAndTarget(ctx, flow.actor, actionDice);

        if (needsTarget) {
            flow.stage = 'WAIT_TARGET';
            flow.pendingScope = scope;
            flow.pendingDice = actionDice;
            return { type: 'NEED_TARGET', candidates: aliveEnemies };
        }

        return this._executeAction(ctx, actionDice, scope, target);
    },

    _afterTargetChosen(ctx, payload) {
        const flow = ctx._flow;
        const target = payload && payload.target;
        return this._executeAction(ctx, flow.pendingDice, flow.pendingScope, target);
    },

    // 行動順序已由時間軸決定，這裡只管「在自己的位置把這次行動打完」
    _executeAction(ctx, actionDice, scope, chosenTarget) {
        const { enemies } = ctx;
        const hero = ctx._flow.actor;
        const wasDouble = hero.doubleNextAction;
        const repeatCount = CombatSystem.getRepeatCount(hero);
        if (wasDouble) {
            ctx.log(`⚡ 連打算計生效：[${actionDice}點] 連發 2 次！`, 'player');
        }

        if (scope === 'SELF' || scope === 'ALL_ENEMIES') {
            // 只呼叫 execute 一次；ALL_ENEMIES 由技能自己處理 enemies
            for (let r = 0; r < repeatCount; r++) {
                if (hero.hp <= 0) break;
                if (scope === 'ALL_ENEMIES' && enemies.every(e => e.hp <= 0)) break;
                this._executePlayerDiceAction(ctx, actionDice, null);
            }
        } else if (chosenTarget && chosenTarget.hp > 0) {
            const wasFlying = chosenTarget.isFlying;
            for (let r = 0; r < repeatCount; r++) {
                if (hero.hp > 0 && chosenTarget.hp > 0) this._executePlayerDiceAction(ctx, actionDice, chosenTarget, wasFlying);
            }
        }

        CombatSystem.closeFirstStrikeWindow(CombatSystem.getLead());

        return this._finishActionSegment(ctx);
    },

    _finishActionSegment(ctx) {
        const flow = ctx._flow;
        if (flow.pendingReattacks > 0) {
            flow.pendingReattacks -= 1;
            const soloStep = this.beginSolo(ctx);
            return this._handleEmbeddedSoloResult(ctx, soloStep);
        }
        return this._handleEmbeddedFollowUpResult(ctx, this.beginFollowUp(ctx));
    },

    _handleEmbeddedSoloResult(ctx, soloResult) {
        const flow = ctx._flow;
        if (soloResult.type === 'NEED_TARGET') {
            flow.stage = 'WAIT_SOLO_TARGET';
            return soloResult;
        }
        if (soloResult.type === 'NEED_REROLL_CONFIRM') {
            flow.stage = 'WAIT_SOLO_REROLL';
            return soloResult;
        }
        return this._finishActionSegment(ctx);
    },

    _handleEmbeddedFollowUpResult(ctx, r) {
        const flow = ctx._flow;
        if (r.type === 'NEED_FOLLOWUP') {
            flow.stage = 'WAIT_FOLLOWUP';
            return r;
        }
        flow.stage = 'WAIT_UPDATE';
        return { type: 'ACTION_UPDATE' };
    },

    // ============================================================
    // 破防追擊（Q2）：這次行動內進入 Break 的敵人，玩家限時選一位隊友追擊（1AP → 2AP 階梯）
    // 準備階段（卡片、主動技、EX、偷打）由 BattleScene 在行動結束時呼叫；結算階段嵌在 _finishActionSegment
    // ============================================================
    beginFollowUp(ctx) {
        const broken = CombatSystem.drainBreakLog().filter(e => e.hp > 0 && e.isBreak);
        ctx._fu = broken.length > 0 ? { stage: 1, broken, target: null } : null;
        return this._followUpNext(ctx);
    },

    _followUpNext(ctx) {
        const fu = ctx._fu;
        if (!fu || ctx.enemies.every(e => e.hp <= 0)) { ctx._fu = null; return { type: 'DONE' }; }
        const cost = FOLLOWUP_COSTS[fu.stage - 1];
        const targets = fu.stage === 1
            ? fu.broken.filter(e => e.hp > 0 && e.isBreak)
            : (fu.target && fu.target.hp > 0 ? [fu.target] : []);
        const candidates = CombatSystem.getParty().filter(m => FollowUpSystem.isEligible(m, cost));
        if (targets.length === 0 || candidates.length === 0) { ctx._fu = null; return { type: 'DONE' }; }
        return { type: 'NEED_FOLLOWUP', stage: fu.stage, cost, targets, candidates, windowMs: FOLLOWUP_WINDOW_MS };
    },

    // payload: { follower, target } 或 { skip: true }（放棄／逾時，不扣 AP）
    resumeFollowUp(ctx, payload = {}) {
        const fu = ctx._fu;
        if (!fu) return { type: 'DONE' };
        const follower = payload && payload.follower;
        const target = payload && (payload.target || fu.target || fu.broken[0]);
        const cost = FOLLOWUP_COSTS[fu.stage - 1];
        if (!follower || (payload && payload.skip) || !target || target.hp <= 0
            || !FollowUpSystem.isEligible(follower, cost)) {
            ctx._fu = null;
            return { type: 'DONE' };
        }
        CombatSystem.spendAp(follower, cost, (m, s) => ctx.log(m, s));
        this.runFollowUp(ctx, follower, target, fu.stage);
        fu.target = target;
        fu.stage += 1;
        if (fu.stage > FOLLOWUP_COSTS.length) { ctx._fu = null; return { type: 'DONE' }; }
        return this._followUpNext(ctx);
    },

        // 優先用角色專屬招式；沒有則等機率擲一個攻擊型骰面。不吃指定骰／連打／威壓／重骰，不觸發再攻擊
    // opts: { source: 'followup' | 'switch', stage }。追擊造成的 Break 不再觸發新追擊，Switch 造成的會
    runAssault(ctx, follower, target, opts = {}) {
        const { source = 'followup', stage = 1 } = opts;
        const isSwitch = source === 'switch';
        const label = isSwitch ? '【Switch 突襲】' : '【破防追擊】';
        const move = FollowUpSystem.assaultMove(follower, stage);
        if (!isSwitch) CombatSystem._followUpActive = true;
        try {
            if (move) {
                ctx.log(`⚔️ ${follower.name} 發動${label}→ ${target.name}！${move.name}`, 'player');
                this._executeAssaultMove(ctx, follower, target, move, { source, stage });
            } else {
                const face = FollowUpSystem.rollFace(follower);
                const skill = face && follower.diceSkills[face];
                if (!skill) { ctx.log(`⚠️ ${follower.name} 沒有可用的攻擊型骰面，${isSwitch ? '突襲' : '追擊'}落空`, 'system'); return; }
                const rawScope = skill.scope;
                const scope = (typeof rawScope === 'function' ? rawScope(follower) : rawScope) || 'SINGLE_ENEMY';
                ctx.log(`⚔️ ${follower.name} 發動${label}→ ${target.name}！擲出 [${face}] 點：${skill.name}`, 'player');
                const flowState = { actor: follower, pendingReattacks: 0 };
                if (scope === 'SINGLE_ENEMY') this._executePlayerDiceActionCore(ctx, face, target, flowState, !!target.isFlying);
                else this._executePlayerDiceActionCore(ctx, face, null, flowState);
            }
        } finally {
            if (!isSwitch) CombatSystem._followUpActive = false;
            CombatSystem.closeFirstStrikeWindow(CombatSystem.getLead());
        }
    },

    runFollowUp(ctx, follower, target, stage = 1) {
        this.runAssault(ctx, follower, target, { source: 'followup', stage });
    },

    _executeAssaultMove(ctx, hero, target, move, opts) {
        CombatSystem.setActingMember(hero);
        const isRanged = typeof move.ranged === 'function' ? move.ranged(hero) : !!move.ranged;
        const flyingTargets = (!isRanged && target.isFlying) ? [target] : [];
        CombatSystem.beginFx(hero, move.hitFx);
        const restore = CombatSystem.pushFlyingMissTargets(flyingTargets);
        try {
            move.execute(hero, target, CombatSystem, (m) => ctx.log(m, 'player'),
                { actor: hero, pendingReattacks: 0 }, ctx.enemies, opts);
        } finally {
            try { CombatSystem.endFx(); } finally { restore(); }
        }
        CombatSystem.tickActionDOT(hero, (m) => ctx.log(m, 'player'));
    },

    _executePlayerDiceAction(ctx, dice, targetEnemy, savedFlyingState = null) {
        this._executePlayerDiceActionCore(ctx, dice, targetEnemy, ctx._flow, savedFlyingState);
    },

    // 回傳 null＝已執行完；回傳 step＝招式在中途暫停，等待 resume
    _executeEnemyAction(ctx, enemy) {
        if (!enemy || enemy.hp <= 0) return null;
        CombatSystem.setActingMember(null);
        let intent = CombatSystem.resolveEnemyIntent(enemy);
        const target = CombatSystem.resolveIntentTarget(intent, (m) => ctx.log(m, 'enemy'));
        if (!target) return null;
        const forced = typeof window !== 'undefined' && !!(window.DEBUG && window.DEBUG.forceStepwise);
        if (intent && (forced || MoveRunner.isStepwise(intent))) {
            // 注意：此路徑直接走 executeEnemyIntentSteps，繞過 enemy.executeAction（目前沒有敵人覆寫它）
            if (forced && intent.stepwise !== true) intent = { ...intent, stepwise: true };
            ctx._flow.enemyActor = enemy;   // 逐段招式跑完後（_advanceEnemyRun）要結算 DOT
            ctx._flow.enemyRun = CombatSystem.executeEnemyIntentSteps(
                enemy, intent, target, (m) => ctx.log(m, 'enemy'), ctx.enemies, true);
            return this._advanceEnemyRun(ctx);
        }
        enemy.executeAction(enemy, intent, target, CombatSystem, (m) => ctx.log(m, 'enemy'), ctx.enemies);
        CombatSystem.tickEnemyDOT(enemy, (m) => ctx.log(m, 'enemy'));
        CombatSystem.closeFirstStrikeWindow(CombatSystem.getLead());
        return null;
    },

    _advanceEnemyRun(ctx, resumeValue) {
        const flow = ctx._flow;
        const r = flow.enemyRun.next(resumeValue);
        if (!r.done) {
            const v = r.value || {};
            if (v.type === 'PARRY') {
                flow.stage = 'WAIT_PARRY';
                return { type: 'NEED_PARRY', executor: v.executor, key: v.key, idx: v.idx, intentId: v.intentId,
                         windowMs: v.windowMs, gapMs: v.gapMs, warnMs: v.warnMs, attacker: flow.enemyActor };
            }
            flow.stage = 'WAIT_ENEMY_STEP';
            return { type: 'WAIT_DELAY', ms: v.ms || 0 };
        }
        flow.enemyRun = null;
        const result = r.value;   // executeSteps 的回傳值
        if (result && result.fullParry) {
            if (typeof ctx.mark === 'function') ctx.mark({ type: 'PARRY_FULL', attacker: flow.enemyActor });
            const sw = this._beginSwitch(ctx, flow.enemyActor);
            if (sw) return sw;
        }
        return this._finishEnemyAction(ctx);
    },

    // 敵方這次行動的收尾：持續傷害 → 先發制人視窗 → 清除行動者
    _finishEnemyAction(ctx) {
        const flow = ctx._flow;
        CombatSystem.setActingMember(null);
        CombatSystem.tickEnemyDOT(flow.enemyActor, (m) => ctx.log(m, 'enemy'));
        flow.enemyActor = null;
        CombatSystem.closeFirstStrikeWindow(CombatSystem.getLead());
        return null;
    },

    // 完全彈反後的 Switch：敵人該招已被打斷結束，所以不會與敵方行動範圍交錯
    _beginSwitch(ctx, attacker) {
        if (!attacker || attacker.hp <= 0) return null;
        const candidates = CombatSystem.getParty().filter(m => FollowUpSystem.isEligible(m, SWITCH_COST));
        if (candidates.length === 0) return null;
        ctx._sw = { target: attacker };
        ctx._flow.stage = 'WAIT_SWITCH';
        return { type: 'NEED_SWITCH', cost: SWITCH_COST, target: attacker, candidates, windowMs: FOLLOWUP_WINDOW_MS };
    },

    // payload: { follower } 或 { skip: true }（放棄、逾時、無人可選皆不扣 AP）
    _afterSwitch(ctx, payload = {}) {
        const sw = ctx._sw;
        ctx._sw = null;
        const follower = payload && payload.follower;
        if (sw && follower && !payload.skip && sw.target.hp > 0 && FollowUpSystem.isEligible(follower, SWITCH_COST)) {
            CombatSystem.spendAp(follower, SWITCH_COST, (m, s) => ctx.log(m, s));
            CombatSystem.clearBreakLog();
            this.runAssault(ctx, follower, sw.target, { source: 'switch', stage: 1 });
            const fu = this.beginFollowUp(ctx);   // 突襲打進 Break → 立刻跳追擊視窗
            if (fu.type === 'NEED_FOLLOWUP') { ctx._flow.stage = 'WAIT_ENEMY_FOLLOWUP'; return fu; }
        }
        return this._finishEnemyAction(ctx);
    },
    
};