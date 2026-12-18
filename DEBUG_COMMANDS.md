# DEBUG 指令索引

遊戲載入後，在瀏覽器開發者工具的 Console 中使用 `DEBUG.<指令>(...)`。例如：

```js
DEBUG.listEnemies()
```

## 資料查詢

| 指令 | 用途 | 範例 |
| --- | --- | --- |
| `DEBUG.listEnemies()` | 列出可用敵人 ID。 | `DEBUG.listEnemies()` |
| `DEBUG.listCharacters()` | 列出可用角色 ID。 | `DEBUG.listCharacters()` |
| `DEBUG.listCards()` | 列出獎池及起始牌組卡片 ID、名稱、流派、費用、是否已實作，並附「來源」欄。 | `DEBUG.listCards()` |
| `DEBUG.state()` | 取得目前的 `gameState` 物件，可繼續查閱其欄位。 | `DEBUG.state().team` |
| `DEBUG.inspectParty()` | 檢視隊伍、後備成員、隊伍資料，以及牌組中各角色的卡片數量。 | `DEBUG.inspectParty()` |

## 戰鬥測試與操作

| 指令 | 用途 | 範例 |
| --- | --- | --- |
| `DEBUG.startTestBattle(opts)` | 直接啟動測試戰鬥。可用 `party` 指定角色 ID 陣列（或用 `characterId` 指定單一角色）、`enemies` 指定敵人 ID 陣列、`scaleTier` 指定敵人強度；亦可調整 `hp`、`maxHp`、`maxMana`、`atk`、`critBonus`、`speedBonus`、`atkCount`、`armorMax`、`hit`、`gold`、`mana`、`deckCapacity` 和 `effects`。 | `DEBUG.startTestBattle({ party: ['hero', 'swordsman'], enemies: ['goblin', 'undead'], scaleTier: 1 })`<br>`DEBUG.startTestBattle({ party: ['ranger'], enemies: ['goblin'] })` |
| `DEBUG.setEx(index, value)` | 直接設定第 `index` 位成員的 EX 值，並夾在 `0` 至該成員的 EX 上限之間；戰鬥畫面會立即刷新。 | `DEBUG.setEx(0, 9999)` |
| `DEBUG.setAp(index, value)` | 直接設定第 `index` 位成員的 AP，並夾在 `0` 至該成員的 AP 上限之間；戰鬥畫面會立即刷新。 | `DEBUG.setAp(0, 0)` |
| `DEBUG.killMember(index)` | 令隊伍指定索引的成員倒下，用於測試死亡處理；索引預設為 `1`（第二位成員）。 | `DEBUG.killMember(1)` |
| `DEBUG.giveCard(cardId, opts)` | 將指定卡片加入牌組；可使用各角色起始牌組的卡片 ID（如 `YX_06`），起始牌組卡預設持有者為所屬角色；戰鬥中會直接放入手牌。`opts.count` 指定張數（預設 `1`），`opts.ownerId` 指定持有角色。 | `DEBUG.giveCard('card_id', { count: 2 })` |
| `DEBUG.setIntent(enemyIndex, intentId, opts)` | 強制指定戰鬥中敵人的招式；`opts` 可先設定敵人狀態以滿足招式條件。 | `DEBUG.setIntent(0, 'HEAT_WAVE', { ct: 4 })` |
| `DEBUG.forceStepwise` | 設為 `true` 強制採逐步攻擊流程；設回 `false` 關閉。這是屬性，不是函式。 | `DEBUG.forceStepwise = true` |
| `DEBUG.parryWindowMs` | 設為 `3000` 可將彈反視窗拉長方便手動測試；設回 `0` 則使用招式自己的彈反視窗。這是屬性，不是函式。 | `DEBUG.parryWindowMs = 3000` |

追擊視窗只要有敵人進入 Break 就會出現。測試時可用 `DEBUG.setEx(index, 9999)` 充滿劍豪的 EX，再發動劍豪 EX 讓敵人進入 Break。

## 冒險流程與節點測試

以下地圖節點指令需先用 `DEBUG.startTestRun()` 啟動測試冒險，並在地圖畫面選好區域。

| 指令 | 用途 | 範例 |
| --- | --- | --- |
| `DEBUG.startTestRun(opts)` | 啟動測試冒險。`opts.party` 指定隊伍角色 ID；`opts.gold`、`opts.deckCapacity` 調整金幣與牌組上限；`opts.effects` 設定隊伍效果。 | `DEBUG.startTestRun({ party: ['hero', 'swordsman'], gold: 500, deckCapacity: 15 })` |
| `DEBUG.jumpToFinalRegion(regionId)` | 將目前冒險跳至指定的壓軸區域；預設為 `region_deadcity`。需先開始遊戲。 | `DEBUG.jumpToFinalRegion('region_deadcity')` |
| `DEBUG.openShop()` | 在目前區域直接開啟休息區商店。 | `DEBUG.openShop()` |
| `DEBUG.openRecruit()` | 在目前區域直接開啟招募流程。 | `DEBUG.openRecruit()` |
| `DEBUG.openEvent(eventId)` | 強制開啟指定事件；觸發時不檢查事件條件。 | `DEBUG.openEvent('abandoned_pack')` |
| `DEBUG.recruit(characterId, replaceId)` | 直接招募角色；隊伍已滿時可用 `replaceId` 指定替換成員。 | `DEBUG.recruit('swordsman')` |

## 自動測試與回歸比對

| 指令 | 用途 | 範例 |
| --- | --- | --- |
| `DEBUG.checkEnemies()` | 對敵人可到達的招式做煙霧測試，檢查招式欄位、執行錯誤及 `console.error`。 | `DEBUG.checkEnemies()` |
| `DEBUG.testMoveRunner()` | 執行 MoveRunner 的骨架測試，涵蓋目標解析、條件、效果順序及中止行為。 | `DEBUG.testMoveRunner()` |
| `DEBUG.listLegacyMoves()` | 列出尚未遷移為 `effects` 或 `run` 寫法的敵人招式。 | `DEBUG.listLegacyMoves()` |
| `DEBUG.listParry()` | 列出每隻敵人每個招式的 `parry` 標記，並自動檢查一般小怪（非 `isBoss`、非四門衛）不得有任何標記。 | `DEBUG.listParry()` |
| `DEBUG.compareMoves(opts)` | 以固定隨機種子執行敵人招式測試，並可存快照或與快照比對。`opts.enemyId` 可限縮敵人；`opts.save` 儲存快照；`opts.against` 指定比對快照。 | `DEBUG.compareMoves({ save: 'baseline' })`<br>`DEBUG.compareMoves({ against: 'baseline', enemyId: 'goblin' })` |
| `DEBUG.compareBattle(opts)` | 以固定隨機種子執行整場戰鬥對照。`opts.save` 儲存快照；`opts.against` 指定比對快照；`opts.caseId` 限定案例；`opts.multi: true` 加入多人案例；`opts.hit: true` 只執行「命中案例組」（成員命中小於 1，含擲命中的隨機消耗，與一般案例分開，需使用獨立基準，建議 `post_e6_hit`）。`opts.parry: 'never'` 執行不彈反案例並以原案例 ID／種子對照舊快照；`opts.parry: 'always'` 執行 Boss 與四門衛彈反案例，只檢查例外及流程是否完成，不比舊基準。案例可使用 `hit`（成員命中，預設 `1`）與 `dodgeCount`（開局閃避次數）。 | `DEBUG.compareBattle({ save: 'baseline', multi: true })`<br>`DEBUG.compareBattle({ against: 'post_q3a', parry: 'never' })`<br>`DEBUG.compareBattle({ parry: 'always' })`<br>`DEBUG.compareBattle({ save: 'post_e6_hit', hit: true })` |

`compareMoves` 與 `compareBattle` 的快照存在瀏覽器 `localStorage`，不同快照名稱互不覆蓋。這些對照測試可能執行大量案例，請預留執行時間。
