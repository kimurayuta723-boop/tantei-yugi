// 話の約束の自動検査：node tools/check-story.mjs で、人数ごとに事件を作り、約束が破れていないかを数える
import { generateCase, checkStory } from '../js/engine/engine.js';
let ok = 0, tot = 0; const fails = {};
for (const k of [4, 5, 6, 7]) for (let s = 1; s <= 100; s++) {   // 容疑者の人数（探偵を除く）
  const c = generateCase({ seed: s * 131 + k, players: k }); tot++;
  if (!c) { fails['事件を作れなかった'] = (fails['事件を作れなかった'] || 0) + 1; continue; }
  const r = checkStory(c); if (!r.length) ok++; else r.forEach((x) => { fails[x] = (fails[x] || 0) + 1; });
}
console.log(`約束をすべて守った事件：${ok}／${tot}`);
for (const [k, v] of Object.entries(fails)) console.log(`  ${k}：${v}件`);
