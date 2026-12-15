// js/systems/IntentIcon.js
// 敵人意圖 → 圖標與傷害數字（S12-b）。由 intent.type / effects 自動推算，
// 個別招式可用 intent.icon 覆寫。純函式，不改任何狀態。
import { EffectEngine } from './EffectEngine.js';

const num = (v) => (typeof v === 'number' && isFinite(v)) ? v : null;
const targetOf = (it, name, fallback) => it[`${name}To`] || it.to || fallback;

function pickIcon(it, eff) {
    if (eff.has('summon')) return '📢';
    if (eff.has('selfDestruct')) return '💥';
    if (eff.has('escape')) return '🏃';

    const attacking = eff.has('attack') || eff.has('damage') || it.type === 'ATTACK';
    if (attacking || (typeof it.run === 'function' && it.scope === 'ALL')) {
        return it.scope === 'ALL' ? '🌀' : '⚔️';
    }
    if (eff.has('steal')) return '💰';
    if (eff.has('breakArmor')) return '🔨';

    // 對我方施加負面狀態：status 預設打玩家；effect 預設是自己，只有明確指向 hero/party 才算負面
    const debuff = ['status', 'effect'].some(n =>
        eff.has(n) && ['hero', 'party'].includes(targetOf(it, n, n === 'status' ? 'hero' : 'self')));
    if (debuff || it.type === 'DEBUFF') return '☠️';

    if (eff.has('heal')) return '💚';
    if (eff.has('block') || eff.has('dodge')) return '🛡️';
    if (['buff', 'selfBuff', 'setFlag', 'ct', 'effect'].some(n => eff.has(n))
        || it.type === 'BUFF' || it.type === 'ALLY_BUFF') return '⬆️';
    return '❓';
}

// 只在「可以靠資料算出來」時回傳數字；函式型傷害（critDamage 等）與 run 招式不標。
// 數字是單次傷害（已含區域倍率與即時攻擊加成，不含機率爆擊），多段顯示成「單次×段數」
function damageNumber(enemy, it, eff) {
    let per = null;
    if (eff.has('attack')) {
        if (typeof it.value === 'function') return null;
        const v = num(it.value) || num(enemy.atk);
        if (v == null) return null;
        per = v + EffectEngine.getLiveStatBonus(enemy, 'atk');
        if (enemy.isOD) per += (enemy.critBonus || 2) + EffectEngine.getLiveStatBonus(enemy, 'crit');   // OD 必定爆擊
    } else if (eff.has('damage')) {
        per = num(it.damage !== undefined ? it.damage : it.value);
    }
    if (per == null || per <= 0) return null;
    const one = Math.round(per * (enemy.dmgMul || 1));
    const hits = num(it.hits) || 1;
    return hits > 1 ? `${one}×${hits}` : `${one}`;
}

// 回傳 { icon, number } 或 null（沒有意圖）
export function getIntentIcon(enemy) {
    const it = enemy && enemy.currentIntent;
    if (!it) return null;
    if (it.type === 'STUNNED') return { icon: '💫', number: null, parry: null };
    const eff = new Set(it.effects || []);
    return { icon: it.icon || pickIcon(it, eff), number: damageNumber(enemy, it, eff), parry: it.parry || null };
}