// js/systems/FollowUpSystem.js
// 破防追擊（Q2）的規則 helper：資格判定與攻擊型骰面。不 import CombatSystem（避免循環依賴）。
import { GuardSystem } from './GuardSystem.js';

export const FOLLOWUP_WINDOW_MS = 3000;   // 限時選人（真實時間）
export const FOLLOWUP_COSTS = [1, 2];      // 第一段／第二段追擊的 AP 代價
export const SWITCH_COST = 1;   // Switch 突襲的 AP 代價

export const FollowUpSystem = {
    // 存活、未招架、AP 足夠（資格於選定當下會再檢查一次）
    isEligible(member, cost) {
        return !!member && member.hp > 0 && !GuardSystem.isGuarding(member) && (member.ap ?? 0) >= cost;
    },

    // diceSkills[n].attack 可為布林或 (member) => 布林；沒標記的骰面不算攻擊型
    attackFaces(member) {
        const skills = member.diceSkills || {};
        return [1, 2, 3, 4, 5, 6].filter(f => {
            const a = skills[f] && skills[f].attack;
            return typeof a === 'function' ? !!a(member) : !!a;
        });
    },

    // 等機率擲出一個攻擊型骰面；沒有則回傳 null
    rollFace(member) {
        const faces = this.attackFaces(member);
        return faces.length ? faces[Math.floor(Math.random() * faces.length)] : null;
    },

    // 專屬突襲招式：member.assaultMoves 為 [一段, 二段]（只有 1 個時兩段共用）；沒有則回傳 null，退回隨機攻擊型骰面
    assaultMove(member, stage = 1) {
        const m = member.assaultMoves;
        if (!m) return null;
        if (Array.isArray(m)) return m[Math.min(stage, m.length) - 1] || null;   // 測試用；正式資料請用物件
        return m[stage] || m[1] || null;   // 沒有第 2 段時沿用第 1 段
    },
};