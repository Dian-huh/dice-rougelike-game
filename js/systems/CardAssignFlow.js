// js/systems/CardAssignFlow.js
// 🟢 S9-b：把新卡分配給隊員。流程在「模擬牌組」上進行，全部指定完才一次寫回；中途取消不留下任何變動。
import { DeckSystem } from './DeckSystem.js';
import { UIInteractionSystem } from './UIInteractionSystem.js';

export const CardAssignFlow = {
    /**
     * opts: party, deck(實際的 originalDeck 陣列), capacity(每人上限), cardDefs([卡片定義]), depth,
     *       onDone(assigned)：已寫回 deck；assigned = [{ card, member, replaced }]
     *       onCancel()：在選對象畫面取消（單人時為替換畫面取消），沒有任何變動
     */
    run(scene, opts) {
        const { party, deck, cardDefs } = opts;
        const cap = opts.capacity ?? Infinity;
        const depth = opts.depth || 2300;
        const sim = [...deck];
        const assigned = [];
        const total = cardDefs.length;
        const owned = (m) => sim.filter(c => c.ownerId === m.id).length;

        const finish = () => {
            sim.forEach(c => { delete c._fresh; });
            deck.splice(0, deck.length, ...sim);
            opts.onDone(assigned);
        };

        const stepOwner = (i) => {
            if (i >= total) { finish(); return; }
            const def = cardDefs[i];

            const place = (member) => {
                const card = DeckSystem.instantiateCardDef(def, member.id);
                card._fresh = true;   // 本次新增：畫面標示 🆕，且不可被替換掉
                if (owned(member) < cap) {
                    sim.push(card);
                    assigned.push({ card, member, replaced: null });
                    stepOwner(i + 1);
                } else {
                    stepReplace(i, member, card);
                }
            };

            if (party.length === 1) { place(party[0]); return; }   // 單人：不用選
            UIInteractionSystem.createTeamDeckSession(scene, {
                party, deck: sim, capacity: cap, mode: 'owner', depth,
                title: `🎴 ${total > 1 ? `第 ${i + 1}/${total} 張：` : ''}要放進誰的牌組？`,
                pending: def,
                onPickOwner: place,
                onCancel: () => opts.onCancel(),
                cancelLabel: '[ 🚫 取消 ]'
            }).show();
        };

        const stepReplace = (i, member, newCard) => {
            UIInteractionSystem.createTeamDeckSession(scene, {
                party, deck: sim, capacity: cap, mode: 'card', depth,
                title: `🎴 ${member.name} 的牌組已滿 (${owned(member)}/${cap})，請選一張他的卡片替換為 [${newCard.name}]`,
                pending: cardDefs[i],
                isCardEnabled: (card, m) => m.id === member.id && !card._fresh,
                onPickCard: (idx, card) => {
                    sim.splice(idx, 1);
                    sim.push(newCard);
                    assigned.push({ card: newCard, member, replaced: card });
                    stepOwner(i + 1);
                },
                onCancel: () => { party.length > 1 ? stepOwner(i) : opts.onCancel(); },
                cancelLabel: party.length > 1 ? '[ ↩ 改選其他成員 ]' : '[ 🚫 放棄這張新卡片 ]'
            }).show();
        };

        stepOwner(0);
    }
};