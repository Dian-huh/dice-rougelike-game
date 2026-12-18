import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';

const noLog = () => {};
const mk = (name, extra = {}) => ({ name, hp: 50, maxHp: 50, ap: 3, apMax: 3, speedRoll: 1, ...extra });
const foe = () => ({ name: '敵', hp: 100, maxHp: 100, atk: 3 });
const guard = { id: 'guard_stance', stacks: 1 };

// answers：依序回答每個窗口；回傳 { asked: [key], keys }
function drive(intent, party, answers = []) {
    const a = foe();
    CombatSystem.setActiveParty(party);
    CombatSystem.setActiveEnemies([a]);
    const it = CombatSystem.executeEnemyIntentSteps(a, intent, party[0], noLog, [a], true);
    const asked = [];
    let r = it.next();
    while (!r.done) {
        if (r.value && r.value.type === 'PARRY') { asked.push(r.value.executor.name); r = it.next(!!answers.shift()); }
        else r = it.next();
    }
    return asked;
}
const atk3 = (extra = {}) => ({ id: 'T', parry: 'red', effects: ['attack'], value: 3, hits: 3, ...extra });

test('三連斬全彈：不受傷、附帶狀態不給（完全彈反）', () => {
    const h = mk('甲');
    const asked = drive(atk3({ statusEffect: { type: 'bleed', stacks: 2 } }), [h], [true, true, true]);
    assert.equal(asked.length, 3);
    assert.equal(h.hp, 50);
    assert.equal(h.bleedStacks || 0, 0);
});

test('三連斬彈 2 段：只吃 1 段，沒有打斷，附帶狀態照給', () => {
    const h = mk('甲');
    drive(atk3({ statusEffect: { type: 'bleed', stacks: 2 } }), [h], [true, false, true]);
    assert.equal(h.hp, 47);
    assert.equal(h.bleedStacks, 2);
});

test('彈反成功的段不消耗閃避', () => {
    const h = mk('甲', { dodgeCount: 1 });
    drive(atk3({ hits: 1 }), [h], [true]);
    assert.equal(h.dodgeCount, 1);
    assert.equal(h.hp, 50);
});

test('突襲型：開場窗口彈到＝不破防、run 不執行；沒彈到＝照常破防與全體傷害', () => {
    const mkIntent = () => ({ id: 'A', parry: 'red', effects: ['breakArmor', 'damage'], damage: 4,
        run: (c) => c.cs.getAliveParty().forEach(m => c.cs.applyDamageToTarget(m, 1, c.log, c.enemies, c.attacker)) });
    const a = mk('甲', { armorMax: 2 });
    drive(mkIntent(), [a], [true]);
    assert.equal(a.hp, 50);
    assert.ok(!a.isVulnerable);
    const b = mk('乙', { armorMax: 2 });
    const asked = drive(mkIntent(), [b], [false]);
    assert.equal(asked.length, 1);
    assert.ok(b.isVulnerable);
    assert.ok(b.hp < 50);
});

test('全體攻擊：只開 1 個窗口，由最快且未招架者代表，彈到全隊免傷', () => {
    const a = mk('甲', { speedRoll: 2 }), b = mk('乙', { speedRoll: 5 }), c = mk('丙', { speedRoll: 6, activeEffects: [guard] });
    const asked = drive({ id: 'S', parry: 'red', scope: 'ALL', effects: ['attack'], attackTo: 'party', value: 4 }, [a, b, c], [true]);
    assert.deepEqual(asked, ['乙']);
    assert.deepEqual([a.hp, b.hp, c.hp], [50, 50, 50]);
});

test('紫光招式與招架中的單體目標：不開窗口', () => {
    const a = mk('甲');
    assert.equal(drive({ id: 'P', parry: 'purple', effects: ['attack'], value: 3 }, [a], [true]).length, 0);
    assert.equal(a.hp, 47);
    const g = mk('乙', { activeEffects: [guard] });
    assert.equal(drive(atk3({ hits: 1 }), [g], [true]).length, 0);
});

test('同步執行（compareMoves 路徑）：紅光招式不開窗口，行為與以前相同', () => {
    const a = foe(), h = mk('甲');
    CombatSystem.setActiveParty([h]);
    CombatSystem.setActiveEnemies([a]);
    CombatSystem.executeEnemyIntent(a, atk3(), h, noLog, [a]);
    assert.equal(h.hp, 41);
});

test('run 招式自行宣告窗口：彈到略過該段，全彈＝完全彈反', () => {
    const a = mk('甲');
    drive({ id: 'R', parry: 'purple', parryRun: true, run: function* (c) {
        c.parryPlan(1);
        if (!(yield* c.parry('x'))) c.cs.applyDamageToTarget(c.target, 9, c.log, c.enemies, c.attacker);
    } }, [a], [true]);
    assert.equal(a.hp, 50);
});