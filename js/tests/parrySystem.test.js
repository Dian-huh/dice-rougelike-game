import test from 'node:test';
import assert from 'node:assert/strict';
import { CombatSystem } from '../systems/CombatSystem.js';
import { ParrySystem, ParryGate } from '../systems/ParrySystem.js';

test('節奏：預設標準、預設組、逐段陣列、第 1 段用 lead', () => {
    assert.deepEqual(ParrySystem.timingFor({}, 0), { window: 500, gap: 0, warn: 0 });
    assert.deepEqual(ParrySystem.timingFor({}, 1), { window: 500, gap: 350, warn: 0 });
    assert.deepEqual(ParrySystem.timingFor({ parryTiming: { preset: 'heavy' } }, 0), { window: 600, gap: 400, warn: 0 });
    const t = { parryTiming: { preset: 'fast', gaps: [300, 450], warns: [0, 0, 500] } };
    assert.equal(ParrySystem.timingFor(t, 1).gap, 300);
    assert.equal(ParrySystem.timingFor(t, 3).gap, 450);   // 不夠長沿用最後一個
    assert.equal(ParrySystem.timingFor(t, 2).warn, 500);
    assert.equal(ParrySystem.timingFor(t, 0).window, 350);
});

test('防連打：只按一次且時機對＝成功；提早按一下鎖 250ms 後仍可成功；連打全失敗', () => {
    const win = { openAt: 300, closeAt: 800 };
    assert.equal(new ParryGate().press(350, win), 'parry');
    const b = new ParryGate();
    assert.equal(b.press(0, win), 'whiff');
    assert.equal(b.press(300, win), 'parry');
    const c = new ParryGate();
    for (let t = 0; t <= 1000; t += 100) assert.equal(c.press(t, win), 'whiff');
});

test('鎖定不被窗口開啟重置：鎖定中窗口內的按鍵無效', () => {
    const win = { openAt: 300, closeAt: 800 };
    const g = new ParryGate();
    assert.equal(g.press(200, win), 'whiff');   // 鎖到 450
    assert.equal(g.press(400, win), 'whiff');   // 窗口已開但仍鎖定（並延長到 650）
    assert.equal(g.press(700, win), 'parry');
});

test('引擎發出的 PARRY 步驟帶招式自己的節奏與段序', () => {
    const h = { name: '甲', hp: 50, maxHp: 50, ap: 3, speedRoll: 1 };
    const a = { name: '敵', hp: 100, maxHp: 100, atk: 3 };
    CombatSystem.setActiveParty([h]);
    CombatSystem.setActiveEnemies([a]);
    const intent = { id: 'T', parry: 'red', effects: ['attack'], value: 3, hits: 2,
        parryTiming: { preset: 'fast', gaps: [700], warns: [0, 400] } };
    const it = CombatSystem.executeEnemyIntentSteps(a, intent, h, () => {}, [a], true);
    const seen = [];
    let r = it.next();
    while (!r.done) {
        if (r.value && r.value.type === 'PARRY') { seen.push(r.value); r = it.next(false); } else r = it.next();
    }
    assert.deepEqual(seen.map(s => [s.idx, s.windowMs, s.gapMs, s.warnMs]), [[0, 350, 0, 0], [1, 350, 700, 400]]);
});