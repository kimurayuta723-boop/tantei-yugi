// 探偵遊戯 — 事件の生成・検算・捜査・CPU
// 画面に依存しない純粋な関数だけを置く。ブラウザでも node でも動く。
import { TIMES, ROOMS, ROOM_IDS, CRIME_ROOMS, CRIME_TIMES, CHARACTERS, CHAR_IDS,
         SECRETS, TRICKS, DIFFICULTY, MOTIVES, MID_EVENTS } from './data.js';

// ---------- 乱数（種を指定すれば同じ事件を再現できる） ----------
export function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n) => Math.floor(next() * n),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    shuffle: (arr) => { const b = arr.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; },
    weighted: (entries) => { // [[value, weight], ...]
      const total = entries.reduce((s, e) => s + e[1], 0);
      if (total <= 0) return null;
      let r = next() * total;
      for (const [v, w] of entries) { r -= w; if (r < 0) return v; }
      return entries[entries.length - 1][0];
    },
  };
}

const habitEntries = (cid, exclude = [], H = null) =>
  Object.entries((H || {})[cid] || CHARACTERS[cid].habits).filter(([r]) => !exclude.includes(r));

// 居場所の癖を毎回少し揺らす（各部屋の重みを -1〜+1。いちばん好きな部屋は変えない）
function jitterHabits(rng) {
  const H = {};
  for (const cid of CHAR_IDS) {
    const base = CHARACTERS[cid].habits;
    const top = Math.max(...Object.values(base));
    H[cid] = Object.fromEntries(Object.entries(base).map(([r, w]) => [r, w === top ? w : Math.max(1, w + rng.int(3) - 1)]));
  }
  return H;
}

// ---------- 生成 ----------
export function generateCase({ players = 8, difficulty = 'normal', seed = Date.now(), maxTries = 400, cpuCulpritAllowed = true, cpuIds = [], practice = true } = {}) {
  const base = makeRng(seed);
  for (let attempt = 0; attempt < maxTries; attempt++) {
    const s = (seed + attempt * 7919) >>> 0;
    // 事件の型：二人の落とし物／身代わり二人／凶器の目撃（やさしいは目撃の型を使わない）
    const types = (DIFFICULTY[difficulty] || DIFFICULTY.normal).types;
    const caseType = types[(s >>> 3) % types.length];
    const c = tryGenerate({ players, difficulty, rng: makeRng(s), cpuCulpritAllowed, cpuIds, practice, caseType });
    if (!c) continue;
    c.seed = s;
    c.attempts = attempt + 1;
    const v = verify(c);
    c.verification = v;
    if (v.ok) { c.trickOptions = trickOptions(c, makeRng(s ^ 0x2545f491)); delete c.preTrick; return c; }
  }
  return null;
}

function tryGenerate({ players, difficulty, rng, cpuCulpritAllowed, cpuIds, practice = true, caseType = 'two' }) {
  const D = DIFFICULTY[difficulty];
  const nT = D.times;
  const H = jitterHabits(rng);
  const cast = rng.shuffle(CHAR_IDS).slice(0, players);
  const absent = CHAR_IDS.filter((c) => !cast.includes(c));

  // 1. 犯人・犯行
  const culpritPool = cpuCulpritAllowed ? cast : cast.filter((c) => !cpuIds.includes(c));
  const culprit = rng.pick(culpritPool);
  const crimeRoom = rng.pick(Object.keys(CRIME_ROOMS));
  // 犯行は最後の時刻より前（犯行のあとに凶器を隠す時刻と、犯行のあとの捜査を確保する）
  const crimeTime = rng.pick(CRIME_TIMES.filter((t) => t < nT - 1));
  const minute = 15 * crimeTime + 1 + rng.int(13); // 例：21:15 の枠なら 21:16〜21:28
  const wp = rng.pick(CRIME_ROOMS[crimeRoom].weapons);
  const crime = { room: crimeRoom, time: crimeTime, minute, weapon: wp.name, weaponShort: wp.short };
  // 動機：全員に A か B を振る。遺言書の一行が変わり、犯人は自分の動機の独白を話す
  const motives = Object.fromEntries(CHAR_IDS.map((p) => [p, rng.next() < 0.5 ? 'A' : 'B']));
  const innocents = cast.filter((c) => c !== culprit);
  const accomplice = players >= D.accompliceFrom ? rng.pick(innocents) : null;

  // 2. 道（未確定は null）
  const paths = Object.fromEntries(cast.map((c) => [c, Array(nT).fill(null)]));
  paths[culprit][crimeTime] = crimeRoom;
  // 犯行の直後に向かう部屋（凶器を隠す部屋）
  let hideRoom = null;
  if (D.oneLie) hideRoom = crimeRoom;
  else if (crimeTime + 1 < nT) {
    hideRoom = rng.weighted(habitEntries(culprit, [crimeRoom, 'hall'], H));
    paths[culprit][crimeTime + 1] = hideRoom;
  } else {
    hideRoom = rng.weighted(habitEntries(culprit, [crimeRoom, 'hall'], H));
  }

  // 3. 秘密
  const secrets = {};
  if (D.secrets) {
    const free = new Set(innocents.filter((c) => c !== accomplice));
    let pairsLeft = D.pairs;
    // 2人組
    for (const sec of rng.shuffle(SECRETS.filter((s) => s.pair))) {
      if (pairsLeft <= 0) break;
      const opts = rng.shuffle(sec.who.filter(([a, b]) => free.has(a) && free.has(b)));
      if (!opts.length) continue;
      const [a, b] = opts[0];
      const t = pickSecretTime(rng, nT, sec.room, crime, [a, b], paths);
      if (t == null) continue;
      paths[a][t] = sec.room; paths[b][t] = sec.room;
      secrets[a] = { id: sec.id, partner: b, time: t, room: sec.room, lieKind: sec.lieKind };
      secrets[b] = { id: sec.id, partner: a, time: t, room: sec.room, lieKind: sec.lieKind };
      free.delete(a); free.delete(b); pairsLeft--;
    }
    // 1人ずつ（身代わり役から先に、犯行の時刻に置く）
    const decoyCands = rng.shuffle([...free]);
    for (const cid of decoyCands) {
      const opts = rng.shuffle(SECRETS.filter((s) => !s.pair && s.who.includes(cid) && (!s.need || !s.need[cid] || s.need[cid] === motives[cid]) && !Object.values(secrets).some((x) => x.id === s.id)));
      let placed = false;
      for (const sec of opts) {
        const t = pickSecretTime(rng, nT, sec.room, crime, [cid], paths);
        if (t == null) continue;
        paths[cid][t] = sec.room;
        secrets[cid] = { id: sec.id, partner: null, time: t, room: sec.room, lieKind: sec.lieKind };
        placed = true; break;
      }
      if (!placed) free.delete(cid);
    }
    // 犯人と共犯にも、一人で抱える秘密を持たせる（秘密のない人＝犯人、と見抜かれないように）
    for (const cid of [...(D.oneLie ? [] : [culprit]), ...(accomplice ? [accomplice] : [])]) {
      const opts = rng.shuffle(SECRETS.filter((s) => !s.pair && s.who.includes(cid) && (!s.need || !s.need[cid] || s.need[cid] === motives[cid]) && !Object.values(secrets).some((x) => x.id === s.id)));
      for (const sec of opts) {
        const t = pickSecretTime(rng, nT, sec.room, crime, [cid], paths);
        if (t == null) continue;
        paths[cid][t] = sec.room;
        secrets[cid] = { id: sec.id, partner: null, time: t, room: sec.room, lieKind: sec.lieKind };
        break;
      }
      if (!secrets[cid]) return null;
    }
    // 秘密のない人が出ないようにする（秘密の有無で役が透けないように）
    if (cast.some((p) => !secrets[p] && !(D.oneLie && p === culprit))) return null;
  }
  // 身代わり役：犯行の時刻に、居場所を偽る秘密を持つ無実の人。いなければ作る
  const isInn = (c) => c !== culprit && c !== accomplice;
  let decoy = Object.keys(secrets).find((c) => isInn(c) && secrets[c].time === crimeTime && secrets[c].lieKind === 'location') || null;
  if (!decoy && D.secrets) {
    const cand = Object.keys(secrets).filter((c) => isInn(c) && !secrets[c].partner && secrets[c].lieKind === 'location' && secrets[c].room !== crimeRoom);
    if (cand.length) {
      decoy = rng.pick(cand);
      const old = secrets[decoy].time;
      if (paths[decoy][crimeTime] == null || old === crimeTime) {
        paths[decoy][old] = null;
        paths[decoy][crimeTime] = secrets[decoy].room;
        secrets[decoy].time = crimeTime;
      }
    }
  }
  if (!decoy) decoy = rng.pick(innocents);
  const decoys = [decoy];
  // 身代わり二人の型：もう一人、犯行の時刻に居場所を偽る秘密を持つ無実の人を置く
  if (caseType === 'double') {
    let d2 = null;
    if (D.secrets) {
      const cand = Object.keys(secrets).filter((c) => isInn(c) && c !== decoy && secrets[c].partner !== decoy && !secrets[c].partner && secrets[c].lieKind === 'location' && secrets[c].room !== crimeRoom);
      for (const c of rng.shuffle(cand)) {
        const old = secrets[c].time;
        if (old === crimeTime || paths[c][crimeTime] == null) { paths[c][old] = null; paths[c][crimeTime] = secrets[c].room; secrets[c].time = crimeTime; d2 = c; break; }
      }
    } else d2 = rng.pick(innocents.filter((c) => c !== decoy && c !== accomplice));
    if (!d2) return null;
    decoys.push(d2);
  }

  // 3b. 惑わしの落とし物：身代わり役が、犯行より前の時刻に現場へ立ち寄っていたことにする
  // （現場を調べたとき、最初から落とし物が複数並ぶように）
  const visits = {};
  let decoyVisit = null;
  if (D.decoyVisit) {
    for (const d of decoys) {
      const slots = [...Array(nT).keys()].filter((t) => t < crimeTime && paths[d][t] == null);
      if (!slots.length) return null;
      visits[d] = rng.pick(slots); paths[d][visits[d]] = crimeRoom;
    }
    decoyVisit = visits[decoy];
  }

  // 4. 残りの道を習慣で埋める（犯行の時刻の現場には犯人しかいない）
  for (const c of cast) {
    for (let t = 0; t < nT; t++) {
      if (paths[c][t] != null) continue;
      const ex = (t >= crimeTime) ? [crimeRoom] : [];
      // 標準：秘密の部屋には、その時刻ほかの人を入れない（人前で秘密のことや密会をする不自然さをなくす）
      if (D.aloneSecrets) for (const s of Object.values(secrets)) if (s.time === t) ex.push(s.room);
      paths[c][t] = rng.weighted(habitEntries(c, ex, H));
    }
  }
  if (cast.some((c) => c !== culprit && paths[c][crimeTime] === crimeRoom)) return null;
  if (cast.some((c) => paths[c].some((r, t) => t > crimeTime && r === crimeRoom))) return null;
  if (D.aloneSecrets && Object.entries(secrets).some(([p, s]) => cast.some((c) => c !== p && c !== s.partner && paths[c][s.time] === s.room))) return null;
  // 凶器の目撃の型：凶器を隠した時刻、その部屋に無実の人が一人以上いる（犯人を見ている）
  if (caseType === 'witness' && !cast.some((c) => c !== culprit && paths[c][crimeTime + 1] === hideRoom)) return null;

  // 5. 本当の記録（同じ部屋にいた人）
  const records = {};
  for (const c of cast) {
    records[c] = paths[c].map((room, t) => ({ room, saw: cast.filter((o) => o !== c && paths[o][t] === room) }));
  }

  // 6. 手がかり
  const clues = [];
  const add = (o) => clues.push({ id: `c${clues.length + 1}`, ...o });
  // 凶器の目撃の型では、犯人は現場に何も落としていない
  if (caseType !== 'witness' && !D.oneLie) add({ room: crimeRoom, kind: 'item', owner: culprit, text: itemText(culprit), points: culprit, time: crimeTime });
  const weaponRoom = hideRoom;
  // 凶器には持ち主の痕跡を残さない（名前が出ると、見つけた時点で決着してしまう）。見つかった部屋と時刻で絞る
  if (D.oneLie) add({ room: crimeRoom, kind: 'weapon', owner: null, text: `${crime.weapon}は、現場に残されていた。指紋は拭き取られている`, points: null, time: crimeTime });
  else add({ room: weaponRoom, kind: 'weapon', owner: culprit, text: weaponText(crime.weapon, crimeTime + 1), points: culprit, time: crimeTime + 1 });
  for (const d of decoys) if (visits[d] != null) add({ room: crimeRoom, kind: 'item', owner: d, text: itemText(d), points: `visit:${d}`, time: visits[d] });
  add({ room: 'hall', kind: 'clock', text: `大時計が ${fmtMinute(minute)} で止まっている`, minute, time: crimeTime });
  for (const c of Object.keys(secrets)) {
    const s = secrets[c];
    if (s.partner && c > s.partner) continue;
    const def = SECRETS.find((x) => x.id === s.id);
    add({ room: s.room, kind: 'secret', owner: c, partner: s.partner, secret: s.id,
          text: secretClueText(def, c, s.partner) + (D.oneLie ? `（${TIMES[s.time]} ごろのものらしい）` : ''), points: `secret:${c}`, time: s.time });
  }
  // 足跡（廊下を除く）。一人一回の嘘では作らない（夜全体の人数は推理にほぼ効かず、数える手間だけが重いため）
  for (const r of ROOM_IDS.filter((r) => r !== 'hall' && !D.oneLie)) {
    const n = new Set(cast.filter((c) => paths[c].includes(r))).size;
    // 現場の足跡は人数ちょうど（偽の痕跡を見抜く材料）
    const exact = r === 'greenhouse' || (D.oneLie && r === crimeRoom);
    const lo = exact ? n : Math.max(0, n - (rng.next() < 0.5 ? 1 : 0));
    add({ room: r, kind: 'footprints', count: n, range: exact ? [n, n] : [lo, lo + 1], text: '' });
  }
  // 部屋の匂い（本当にいた人のうち1人の痕跡を、その部屋に残す。犯行の部屋は除く）
  for (const r of ROOM_IDS.filter((r) => r !== 'hall' && r !== crimeRoom)) {
    const visitors = cast.filter((c) => paths[c].includes(r));
    if (visitors.length && rng.next() < 0.5) {
      const who = rng.pick(visitors);
      add({ room: r, kind: 'smell', owner: who, text: `${CHARACTERS[who].short}の${CHARACTERS[who].trace}がかすかに残っている`, points: `visit:${who}`, time: paths[who].indexOf(r) });
    }
  }
  // 外部犯ではない証拠（固定）
  add({ room: 'greenhouse', kind: 'fixed', text: '外への扉は内側から閂がかかり、扉の外の泥に足跡はない' });

  const c = { difficulty, oneLie: !!D.oneLie, players, cast, absent, culprit, accomplice, decoy, decoys, caseType, crime, hideRoom, paths, records, secrets, clues, trick: null, nT,
              habits: H, motives, motive: motives[culprit], motiveName: MOTIVES[culprit][motives[culprit]] };
  c.clues.forEach((cl) => { if (cl.kind === 'footprints') cl.text = footText(cl); });

  // 7. トリック（犯人があとで選び直せるように、仕掛ける前の手がかりを控えておく）
  if (D.trick) { c.preTrick = JSON.parse(JSON.stringify(c.clues)); applyTrick(c, rng); }

  // 8. 既定の証言（CPU と検算に使う）
  c.testimony = defaultTestimony(c, rng);

  // 9. 練習の回（21:00）：犯人の関わらない矛盾を必ず一つ作る
  // 2回目以降は練習の嘘を作らない（21:00 は全員が本当の証言）
  if (practice) { if (!setupPractice(c, rng)) return null; } else c.practice = null;
  // やさしい（秘密なし）：無実の人が嘘をつかないと「矛盾＝犯人」になってしまうので、本番の時刻にも小さな嘘を一つ足す
  if (!D.secrets && players >= 7 && !addSmallLie(c, rng)) return null;
  // 共犯者は犯人の名前だけを知っている。本当の記録はそのまま。犯人をかばう嘘をついてよい
  if (c.accomplice) c.accompliceKnows = c.culprit;

  // 10. 停電で現れる手がかりを一つ取り置く
  c.blackout = pickBlackout(c, rng);
  c.midEvent = rng.pick(MID_EVENTS).id;   // 停電・駐在の到着・電話・物音のどれか

  return c;
}

// 練習の回。21:00 の証言は全員、画面の示すとおりに言う（既定の証言で固定）。
// 秘密の嘘で矛盾ができなければ、同じ部屋にいた無実の二人のうち一人に小さな嘘をつかせる。
// 部屋に関係なく通る理由だけにする（その部屋にいなかったことになる理由は使わない）
const PRACTICE_REASONS = ['二人で内緒の話をしていたのを、知られたくない', '二人で口げんかをしていたのを、知られたくない', '二人で夕食の残りをつまんでいたのを、知られたくない'];
function setupPractice(c, rng) {
  const ok = (k) => k.time === 0 && !k.people.includes(c.culprit);
  let k = findConflicts(c).find(ok);
  if (!k) {
    const inn = c.cast.filter((p) => p !== c.culprit && p !== c.accomplice && !(c.secrets[p] && c.secrets[p].time === 0));
    const pairs = [];
    for (const p of inn) for (const q of inn) if (p < q && c.paths[p][0] === c.paths[q][0] && c.paths[p][0] !== 'hall') pairs.push([p, q]);
    if (!pairs.length) return false;
    const [a, b] = rng.pick(pairs);
    const [liar, other] = rng.next() < 0.5 ? [a, b] : [b, a];
    c.testimony[liar][0].saw = c.testimony[liar][0].saw.filter((o) => o !== other);
    c.practiceLie = { person: liar, partner: other, reason: rng.pick(PRACTICE_REASONS) };
    k = findConflicts(c).find(ok);
    if (!k) return false;
  }
  c.practice = { time: 0, people: k.people, rooms: k.rooms };
  return true;
}

function addSmallLie(c, rng) {
  const inn = c.cast.filter((p) => p !== c.culprit && p !== c.accomplice && !(c.practiceLie && c.practiceLie.person === p));
  const pairs = [];
  for (let t = 1; t < c.nT; t++) for (const p of inn) for (const q of c.cast)
    if (p !== q && q !== c.culprit && c.paths[p][t] === c.paths[q][t] && c.paths[p][t] !== 'hall') pairs.push([p, q, t]);
  if (!pairs.length) return false;
  const [p, q, t] = rng.pick(pairs);
  c.testimony[p][t].saw = c.testimony[p][t].saw.filter((o) => o !== q);
  c.smallLie = { person: p, partner: q, time: t, reason: rng.pick(PRACTICE_REASONS) };
  return true;
}

// 停電：始めは隠しておき、停電のあとで部屋に現れる手がかり。解くのに欠かせないものは選ばない
function pickBlackout(c, rng) {
  // 立ち寄りの落とし物は取り置かない（現場に最初から二人分並んでいないと、犯人の落とし物だけで決着してしまう）
  const cands = c.clues.filter((cl) => cl.kind === 'secret' || cl.kind === 'smell');
  const pool = cands.length ? cands : c.clues.filter((cl) => cl.kind === 'footprints' && cl.room !== c.crime.room);
  const cl = rng.pick(pool);
  cl.held = true;
  return { clue: cl.id, room: cl.room };
}

function pickSecretTime(rng, nT, room, crime, people, paths) {
  // 21:00 は練習の回で証言が決まっているので、秘密の時刻にしない（嘘を自分で選べないため）
  const ts = rng.shuffle([...Array(nT).keys()]).filter((t) => t > 0 &&
    !(room === crime.room && t >= crime.time) && people.every((p) => paths[p][t] == null));
  return ts.length ? ts[0] : null;
}

// 凶器には持ち主の名前を出さない代わりに、隠されたおおよその時刻を出す（その時刻にその部屋にいた人が絞れる）
const weaponText = (w, t) => `${w}が隠されていた。埃の乱れ方からすると、${TIMES[t]} ごろに置かれたらしい`;
// 落とし物は持ち主の名前つき（館の者どうしは、互いの持ち物を知っている）
const itemText = (p) => `${CHARACTERS[p].short}の${CHARACTERS[p].item}が落ちていた`;
// 秘密の痕跡には、持ち主の残す痕跡を必ず添える（人物帳と照らし合わせれば、持ち主の見当がつく）
function secretClueText(def, p, partner) {
  const nm = (x) => `${CHARACTERS[x].short}の${CHARACTERS[x].trace}`;
  if (def.clue.includes('{trace}')) return def.clue.replace('{trace}', nm(p));
  const tr = partner ? `${nm(p)}と${nm(partner)}` : nm(p);
  return `${def.clue}。${tr}が残っている`;
}
export const fmtMinute = (m) => `21:${String(m).padStart(2, '0')}`;
const footText = (cl) => (cl.range[0] === cl.range[1] ? `足跡は ${cl.count} 人分` : `足跡は ${cl.range[0]}〜${cl.range[1]} 人分`) + '（夜全体）';

function applyTrick(c, rng, forced = null) {
  const options = TRICKS.map((t) => t.id).filter((id) => {
    if (id === 'witness') return false;   // 人が遊ぶと成り立たないので使わない
    if (id === 'move') return c.caseType !== 'witness' && moveTarget(c) != null;
    if (id === 'swap') return c.clues.some((x) => x.kind === 'item' && x.owner === c.culprit);
    return true;
  });
  const id = forced ? forced.id : rng.pick(options);
  const def = TRICKS.find((t) => t.id === id);
  const trace = CHARACTERS[c.culprit].trace;
  const t = { id, name: def.name, flaw: def.flaw.replace('{trace}', trace) };
  if (id === 'clock') {
    const clock = c.clues.find((x) => x.kind === 'clock');
    const shift = c.crime.time === 1 ? 15 : -15;
    clock.minute = c.crime.minute + shift; clock.text = `大時計が ${fmtMinute(clock.minute)} で止まっている`; clock.tampered = true;
    c.clues.push({ id: `c${c.clues.length + 1}`, room: 'hall', kind: 'flaw', trick: id, text: t.flaw, time: c.nT - 1 });
  } else if (id === 'swap') {
    const item = c.clues.find((x) => x.kind === 'item' && x.owner === c.culprit);
    // 罪を着せる相手は、現場に落とし物のない人から（同じ品が二つ並ばないように）
    const pool = c.cast.filter((x) => x !== c.culprit && x !== c.accomplice && !(c.decoys || [c.decoy]).includes(x));
    const victim = forced?.victim || rng.pick(pool.length ? pool : c.cast.filter((x) => x !== c.culprit));
    item.owner = victim; item.points = victim; item.tampered = true;
    item.text = itemText(victim);
    c.clues.push({ id: `c${c.clues.length + 1}`, room: c.crime.room, kind: 'flaw', trick: id, text: `${CHARACTERS[victim].short}の${CHARACTERS[victim].item}だけが乾いている。ほかの物は窓からの吹き込みで湿っている`, time: c.nT - 1 });
    t.framed = victim;
  } else if (id === 'wipe') {
    const fp = c.clues.find((x) => x.kind === 'footprints' && x.room === c.crime.room);
    fp.count = Math.max(0, fp.count - 1); fp.range = fp.range.map((v) => Math.max(0, v - 1)); fp.text = footText(fp); fp.tampered = true;
    c.clues.push({ id: `c${c.clues.length + 1}`, room: c.crime.room, kind: 'flaw', trick: id, text: t.flaw, time: c.nT - 1 });
  } else if (id === 'move') {
    const w = c.clues.find((x) => x.kind === 'weapon');
    const mv = moveTarget(c);
    w.room = mv.room; w.time = mv.time; w.text = weaponText(c.crime.weapon, mv.time); w.tampered = true;
    t.to = mv.room; t.toTime = mv.time;
  } else if (id === 'witness') {
    const x = witnessTarget(c);
    c.records[x].fake = { time: c.crime.time, add: c.culprit };
    t.target = x;
  }
  c.trick = t;
}

// 犯人が選べる工作の候補（最大3つ）。どれも、仕掛けたあとで「解ける事件か」を確かめたものだけ。
// 一つ目は、最初に仕掛けたもの（選ばなかったときはこれになる）
export function trickOptions(c, rng) {
  if (!c.trick || !c.preTrick) return [];
  const key = (t) => t.id === 'swap' ? `swap:${t.framed}` : t.id;
  const out = [{ key: key(c.trick), clues: c.clues, trick: c.trick }];
  const specs = [];
  if (c.caseType !== 'witness' && moveTarget(c)) specs.push({ id: 'move' });
  specs.push({ id: 'clock' }, { id: 'wipe' });
  if (c.preTrick.some((x) => x.kind === 'item' && x.owner === c.culprit)) {
    const victims = rng.shuffle(c.cast.filter((x) => x !== c.culprit && x !== c.accomplice && !(c.decoys || []).includes(x)));
    victims.slice(0, 2).forEach((v) => specs.push({ id: 'swap', victim: v }));
  }
  for (const sp of rng.shuffle(specs)) {
    if (out.length >= 3) break;
    const v = { ...c, clues: JSON.parse(JSON.stringify(c.preTrick)), trick: null };
    applyTrick(v, rng, sp);
    // 停電で現れる手がかりは、どの候補でも同じものを取り置く
    if (c.blackout) { const h = v.clues.find((x) => x.id === c.blackout.clue); if (h) h.held = true; }
    if (out.some((o) => o.key === key(v.trick))) continue;
    // 同じ工作を二つ並べない（すり替えは相手違いで一つまで）
    if (out.some((o) => o.trick.id === v.trick.id)) continue;
    if (verify(v).ok) out.push({ key: key(v.trick), clues: v.clues, trick: v.trick });
  }
  return out;
}

// 凶器を移す先：犯行の二つ後の時刻より後に、犯人が本当にいた部屋（廊下・現場・最初の隠し場所は除く）
function moveTarget(c) {
  for (let t = c.crime.time + 2; t < c.nT; t++) {
    const r = c.paths[c.culprit][t];
    if (r !== 'hall' && r !== c.crime.room && r !== c.hideRoom) return { room: r, time: t };
  }
  return null;
}
function witnessTarget(c) {
  // 犯行の時刻に、ほかの人と同じ部屋にいた無実の人
  return c.cast.find((x) => x !== c.culprit && c.records[x][c.crime.time].saw.length > 0) || null;
}

// ---------- 既定の証言 ----------
export function defaultTestimony(c, rng) {
  const T = {};
  for (const p of c.cast) {
    T[p] = c.records[p].map((r, t) => ({ room: r.room, saw: r.saw.slice() }));
    // 秘密の嘘
    const s = c.secrets[p];
    if (s) {
      if (s.lieKind === 'company') {
        T[p][s.time].saw = T[p][s.time].saw.filter((o) => o !== s.partner);
      } else {
        const room = rng.weighted(habitEntries(p, [s.room, ...(s.time >= c.crime.time ? [c.crime.room] : [])], c.habits));
        T[p][s.time] = { room, saw: [] };
      }
    }
  }
  // 犯人の嘘：犯行の時刻は、誰も本当にはいなかった部屋を選ぶ（嘘が下手なら人のいる部屋を選ぶこともある）
  const ct = c.crime.time;
  const occupied = new Set(c.cast.map((p) => c.paths[p][ct]));
  const skill = CHARACTERS[c.culprit].lie;
  const empty = ROOM_IDS.filter((r) => r !== c.crime.room && !occupied.has(r));
  const pool = (empty.length && rng.next() < 0.5 + 0.25 * skill) ? empty : ROOM_IDS.filter((r) => r !== c.crime.room);
  const claim = rng.weighted(pool.map((r) => [r, (c.habits || {})[c.culprit]?.[r] || CHARACTERS[c.culprit].habits[r] || 1]));
  T[c.culprit][ct] = { room: claim, saw: [] };
  // 証人を作るトリック：目撃記録に犯人が書き加えられた人は、それを証言する
  if (c.trick && c.trick.id === 'witness') {
    const x = c.trick.target;
    T[x][ct].saw = [...T[x][ct].saw, c.culprit];
    T[c.culprit][ct] = { room: c.paths[x][ct], saw: [x] };
  }
  return T;
}

// ---------- 矛盾（テレビに赤丸で出るもの） ----------
export function findConflicts(c, T = c.testimony) {
  const out = [];
  for (let t = 0; t < c.nT; t++) {
    for (const p of c.cast) {
      for (const q of c.cast) {
        if (p >= q) continue;
        const a = T[p][t], b = T[q][t];
        const sameRoom = a.room === b.room;
        const pSawQ = a.saw.includes(q), qSawP = b.saw.includes(p);
        let bad = false;
        if (sameRoom && (!pSawQ || !qSawP)) bad = true;          // 同じ部屋と言うのに見ていない
        if (!sameRoom && (pSawQ || qSawP) && a.room !== b.room) bad = true; // 見たと言う相手が別の部屋にいると言う
        if (bad) {
          const liars = [p, q].filter((x) => T[x][t].room !== c.paths[x][t] ||
            JSON.stringify([...T[x][t].saw].sort()) !== JSON.stringify([...c.records[x][t].saw].sort()));
          out.push({ time: t, rooms: [...new Set([a.room, b.room])], people: [p, q], liars });
        }
      }
    }
  }
  return out;
}

// ---------- 検算 ----------
export function verify(c) {
  const D = DIFFICULTY[c.difficulty];
  if (D.oneLie) return verifyOneLie(c);
  const reasons = [];
  // 犯人を指す筋（トリック前）
  const lines = [];
  const item = c.clues.find((x) => x.kind === 'item' && (x.owner === c.culprit || x.tampered));
  const weapon = c.clues.find((x) => x.kind === 'weapon');
  const fp = c.clues.find((x) => x.kind === 'footprints' && x.room === c.crime.room);
  if (item && (item.points === c.culprit || item.tampered)) lines.push('item');
  if (weapon && weapon.points === c.culprit) lines.push('trace');
  const visitorsOfScene = c.cast.filter((p) => c.paths[p].includes(c.crime.room));
  if (visitorsOfScene.length === 1) lines.push('footprints');
  lines.push('inquiry'); // 照会で犯行の時刻の嘘が崩れる（いつでも使える筋）
  const needed = D.lines;
  if (lines.length < needed) reasons.push(`犯人を指す筋が足りない（${lines.length}/${needed}）`);

  // 1. 手がかりで犯人が1人に絞れる（トリックの綻びを見抜いた前提）
  const pointing = new Set();
  for (const cl of c.clues) {
    if (cl.kind === 'item' && cl.tampered) continue; // 綻び（乾いている）で無効と分かる
    if ((cl.kind === 'item' || cl.kind === 'weapon') && cl.points && !String(cl.points).startsWith('visit:')) pointing.add(cl.points);
  }
  if (!(pointing.size === 1 && pointing.has(c.culprit))) reasons.push('手がかりが犯人1人を指さない');

  // 2. トリックを使われても、照会以外に筋が1本以上残る
  const physical = lines.filter((l) => l !== 'inquiry');
  const broken = c.trick ? ({ swap: 'item', wipe: 'footprints' })[c.trick.id] : null;
  const remain = physical.filter((l) => l !== broken);
  if (remain.length < 1) reasons.push('トリックで物の手がかりが消える');

  // 3. 証言だけでは解けない：怪しい人が3人以上
  const conflicts = findConflicts(c);
  const sus = new Set();
  conflicts.forEach((k) => k.people.forEach((p) => sus.add(p)));
  const ct = c.crime.time;
  for (const p of c.cast) {
    const tt = c.testimony[p][ct];
    const alone = tt.saw.length === 0 && !c.cast.some((q) => q !== p && c.testimony[q][ct].room === tt.room);
    if (alone) sus.add(p);
    if (c.testimony[p].some((x) => x.room === c.crime.room)) sus.add(p);
  }
  if (sus.size < 3) reasons.push(`証言だけで怪しい人が少なすぎる（${sus.size}人）`);
  // 犯行の時刻に本当に一人だった無実の人が2人以上（犯人だけが「一人だった」と目立たないように）
  const aloneInn = c.cast.filter((p) => p !== c.culprit && c.records[p][ct].saw.length === 0).length;
  if (aloneInn < 2) reasons.push(`犯行の時刻に一人だった無実の人が少ない（${aloneInn}人）`);
  if (!sus.has(c.culprit)) reasons.push('犯人が証言の段階で一度も怪しく見えない');

  // 4. 嘘が犯人だけに偏らない
  const minConf = c.difficulty === 'easy' ? 0 : 2;
  const culpritConf = conflicts.filter((k) => k.liars.includes(c.culprit)).length;
  if (conflicts.length < minConf) reasons.push(`矛盾が少ない（${conflicts.length}）`);
  if (culpritConf > 1) reasons.push(`犯人の矛盾が多すぎる（${culpritConf}）`);

  // 5. 時刻ごとの捜査：1周目（21:15）までの手がかりだけで、犯人を指す筋が2本以上そろわない
  const early = c.clues.filter((cl) => cl.time != null && cl.time <= 1 && !cl.tampered &&
    ((cl.kind === 'item' && cl.points === c.culprit) || cl.kind === 'weapon')).length;
  if (c.nT > 3 && early >= 2) reasons.push('1周目で決め手がそろう');
  return { ok: reasons.length === 0, reasons, lines, conflicts: conflicts.length, culpritConflicts: culpritConf, suspects: [...sus] };
}

// ---------- 一人一回の嘘の推理（検算と、テレビの「嘘の表」に使う） ----------
// 全員、夜のうち一度だけ嘘をつく（犯人は犯行の時刻）。痕跡は本当の居場所。
// r 周目まで（その時刻までの証言と、見つかった手がかり）で、犯人としてありうる人を返す。
// 偽の痕跡（犯人が置く）は、現場・犯行の時刻のものだけ、置かれた数まで偽物とみなしてよい
export function deduce(c, T, r, { clues = null, maxFakes = 0 } = {}) {
  const n = c.cast, ct = c.crime.time, cr = c.crime.room, TT = [1, 2, 3].filter((t) => t < c.nT);
  const shown = (cl) => cl.from != null ? cl.from : cl.kind === 'secret' ? Math.min(cl.time + 1, c.nT - 1) : (cl.time ?? 0);
  const vis = (clues || c.clues).filter((cl) => shown(cl) <= r);
  const traces = vis.filter((cl) => cl.kind === 'secret').map((cl) => ({ who: [cl.owner, cl.partner].filter(Boolean), room: cl.room, t: cl.time }));
  const items = vis.filter((cl) => cl.kind === 'item' && !cl.tampered).map((cl) => cl.owner);
  const fp = vis.find((cl) => cl.kind === 'footprints' && cl.room === cr);
  const footN = fp ? fp.range[1] : 99;
  // 食い違う二人（どちらかがその時刻に嘘）
  const conf = {};
  for (let t = 1; t <= Math.min(r, c.nT - 1); t++) {
    conf[t] = [];
    for (let i = 0; i < n.length; i++) for (let j = i + 1; j < n.length; j++) {
      const p = n[i], q = n[j], A = T[p][t], B = T[q][t];
      if ((A.room === B.room) !== A.saw.includes(q) || (A.room === B.room) !== B.saw.includes(p)) conf[t].push([p, q]);
    }
  }
  const cand = new Set();
  for (const cul of n) {
    const others = n.filter((p) => p !== cul);
    const total = TT.length ** others.length;
    for (let code = 0; code < total; code++) {
      const L = { [cul]: ct }; let x = code;
      for (const p of others) { L[p] = TT[x % TT.length]; x = Math.floor(x / TT.length); }
      const tr = (p, t) => t === 0 || L[p] !== t;
      let bad = false;
      for (const t in conf) { for (const [p, q] of conf[t]) if (tr(p, +t) && tr(q, +t)) { bad = true; break; } if (bad) break; }
      if (bad) continue;
      if (ct <= r) for (const p of others) if (tr(p, ct) && (T[p][ct].room === cr || T[p][ct].saw.includes(cul))) { bad = true; break; }
      if (bad) continue;
      for (const p of n) { for (let t = ct + 1; t <= Math.min(r, c.nT - 1); t++) if (tr(p, t) && T[p][t].room === cr) { bad = true; break; } if (bad) break; }
      if (bad) continue;
      let fakes = 0; const inScene = new Set();
      for (const tc of traces) {
        const viol = tc.who.some((o) => tc.t <= r && tr(o, tc.t) && (T[o][tc.t].room !== tc.room || (tc.who.length === 2 && !T[o][tc.t].saw.includes(tc.who.find((z) => z !== o)))));
        const physical = tc.t === ct && ((tc.who.includes(cul) && tc.room !== cr) || (tc.room === cr && tc.who.some((o) => o !== cul)));
        if (viol || physical) { if (tc.room === cr && tc.t === ct && fakes < maxFakes) { fakes++; continue; } bad = true; break; }
        if (tc.room === cr) tc.who.forEach((o) => inScene.add(o));
      }
      if (bad) continue;
      const base = new Set([cul, ...inScene, ...items]);
      for (const p of n) for (let t = 0; t <= Math.min(r, ct); t++) if (tr(p, t) && T[p][t].room === cr) base.add(p);
      if (base.size > footN) continue;
      for (const o of items) if (!TT.concat([0]).some((t) => t > r || t > ct || !tr(o, t) || T[o][t].room === cr)) { bad = true; break; }
      if (bad) continue;
      cand.add(cul); break;
    }
  }
  return cand;
}

// ---------- 話の約束の自動検査（一人一回の嘘） ----------
// これまでに直した話の破綻が戻らないように、作った事件ごとに確かめる。破れていれば作り直す
export function checkStory(c) {
  const out = [], n = c.cast, ct = c.crime.time, cr = c.crime.room, TT = [...Array(c.nT).keys()];
  const sm = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  const lieT = (p) => (p === c.culprit ? ct : c.secrets[p]?.time);
  // 1 犯行の時刻、現場にいたのは犯人だけ。犯行のあと、現場に入った者はいない
  if (c.paths[c.culprit][ct] !== cr) out.push('犯人が犯行の時刻に現場にいない');
  for (const p of n) for (const t of TT) {
    if (p !== c.culprit && t === ct && c.paths[p][t] === cr) out.push(`${p} が犯行の時刻に現場にいる`);
    if (t > ct && c.paths[p][t] === cr) out.push(`${p} が犯行のあと現場にいる`);
  }
  // 2 秘密：無実の人は全員一つ、犯人はなし。時刻は21:15以降、現場でない部屋。一人の秘密はその部屋に一人、二人の秘密は二人だけ
  if (c.secrets[c.culprit]) out.push('犯人に秘密がある');
  for (const p of n.filter((x) => x !== c.culprit)) {
    const s = c.secrets[p]; if (!s) { out.push(`${p} に秘密がない`); continue; }
    if (!(s.time >= 1 && s.time < c.nT)) out.push(`${p} の秘密の時刻が練習の回`);
    if (s.room === cr && s.time >= ct) out.push(`${p} の秘密が犯行後の現場`);
    if (c.paths[p][s.time] !== s.room) out.push(`${p} の秘密の部屋と行動が合わない`);
    const there = n.filter((q) => c.paths[q][s.time] === s.room && s.room !== 'hall');
    if (!sm(there, [p, ...(s.partner ? [s.partner] : [])]) && s.room !== 'hall') out.push(`${p} の秘密の部屋にほかの人がいる`);
    const def = SECRETS.find((x) => x.id === s.id);
    if (def?.need && def.need[p] && def.need[p] !== c.motives[p]) out.push(`${p} の秘密が動機と合わない`);
    // 痕跡は秘密の部屋・時刻に、時刻付きで一つ
    const tr = c.clues.filter((x) => x.kind === 'secret' && !x.fake && (x.owner === p || x.partner === p));
    if (tr.length !== 1 || tr[0].room !== s.room || tr[0].time !== s.time || !tr[0].text.includes(`（${TIMES[s.time]} ごろのものらしい）`)) out.push(`${p} の秘密の痕跡が合わない`);
  }
  // 3 嘘は一人一回、決まった時刻に（部屋か、見た人を偽る）。犯行のあとに現場にいたと言う嘘はない
  for (const p of n) {
    const lies = TT.filter((t) => t >= 1 && (c.testimony[p][t].room !== c.paths[p][t] || !sm(c.testimony[p][t].saw, c.records[p][t].saw)));
    if (lies.length !== 1 || lies[0] !== lieT(p)) out.push(`${p} の嘘が一人一回になっていない`);
    for (const t of TT) if (t > ct && c.testimony[p][t].room === cr) out.push(`${p} が犯行のあと現場にいたと証言する`);
  }
  if (n.filter((p) => lieT(p) === ct).length < 2) out.push('犯行の時刻に嘘をつくのが犯人だけ');
  // 4 見た・見ないの記録：同じ部屋（廊下を除く）にいた二人は互いを見ている
  for (const t of TT) for (const p of n) for (const q of n) {
    if (p === q) continue;
    const same = c.paths[p][t] === c.paths[q][t] && c.paths[p][t] !== 'hall';
    if (same && !c.records[p][t].saw.includes(q)) out.push(`${p} が同室の ${q} を見ていない（${TIMES[t]}）`);
  }
  // 5 手がかり：凶器は現場に残る。足跡と綻びは作らない。落とし物と匂いは、持ち主が本当にその部屋へ入った時刻のもの
  const w = c.clues.filter((x) => x.kind === 'weapon');
  if (w.length !== 1 || w[0].room !== cr || !w[0].text.includes('現場に残されていた')) out.push('凶器が現場に残されていない');
  if (c.clues.some((x) => x.kind === 'footprints' || x.kind === 'flaw')) out.push('足跡か綻びが残っている');
  for (const x of c.clues.filter((x) => (x.kind === 'item' || x.kind === 'smell') && x.owner)) {
    if (x.owner === c.culprit && x.room === cr) out.push('現場に犯人の落とし物がある');
    if (c.paths[x.owner][x.time] !== x.room) out.push(`${x.owner} の${x.kind === 'item' ? '落とし物' : '匂い'}の部屋と行動が合わない`);
  }
  // 6 練習の嘘：犯人でない人が、21:00 に同じ部屋にいた相手を「見ていない」と言うだけ
  const pl = c.practiceLie;
  if (pl) {
    if (pl.person === c.culprit || pl.partner === c.culprit) out.push('練習の嘘に犯人が関わる');
    if (c.paths[pl.person][0] !== c.paths[pl.partner][0]) out.push('練習の嘘の二人が同じ部屋にいない');
  }
  return [...new Set(out)];
}

function verifyOneLie(c) {
  const reasons = [];
  // 21:00 は練習のあと本当の証言に直るので、検算でも本当の記録で見る
  const T = JSON.parse(JSON.stringify(c.testimony));
  for (const p of c.cast) T[p][0] = JSON.parse(JSON.stringify(c.records[p][0]));
  const sm = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  const lies = (p) => [1, 2, 3].filter((t) => t < c.nT && (T[p][t].room !== c.records[p][t].room || !sm(T[p][t].saw, c.records[p][t].saw)));
  if (c.cast.some((p) => lies(p).length !== 1)) reasons.push('一人一回の嘘になっていない');
  if (lies(c.culprit)[0] !== c.crime.time) reasons.push('犯人の嘘が犯行の時刻でない');
  const liarsAtCrime = c.cast.filter((p) => lies(p)[0] === c.crime.time).length;
  if (liarsAtCrime < 2) reasons.push('犯行の時刻に嘘をつく人が犯人だけ');
  if (!globalThis.TY_SKIP_STORY) reasons.push(...checkStory(c).map((x) => `話の約束：${x}`));
  const steps = [];
  if (!reasons.length) {
    for (let r = 1; r < c.nT; r++) steps.push(deduce(c, T, r).size);
    const last = deduce(c, T, c.nT - 1);
    if (!(last.size === 1 && last.has(c.culprit))) reasons.push('最後まで手がかりがそろっても、犯人一人に絞れない');
    if (steps[0] < Math.min(3, c.cast.length - 1)) reasons.push(`1周目で絞れすぎる（${steps[0]}人）`);
    if (steps[1] != null && steps[1] < 2 && c.nT > 3) reasons.push('2周目で決まってしまう');
  }
  return { ok: reasons.length === 0, reasons, steps, conflicts: findConflicts(c).length };
}

// 犯人の偽装：一度だけ、現場に誰か一人の名前入りの痕跡を置く（犯行の時刻のもの）。綻びも一つ残る
export function forgeTrace(c, victim, round) {
  if (c.forged || victim === c.culprit || !c.cast.includes(victim)) return null;
  const cr = c.crime.room, ct = c.crime.time, C = CHARACTERS[victim];
  const id = `c${c.clues.length + 1}`;
  c.clues.push({ id, room: cr, kind: 'secret', owner: victim, partner: null, fake: true, from: round,
    text: `倒れた椅子のそばに、${C.short}の${C.trace}が残っている（${TIMES[ct]} ごろのものらしい）`, points: 'forged', time: ct });
  c.forged = { victim, round, clue: id };
  return c.forged;
}

// ---------- 捜査（ゲーム中に使う） ----------
export function searchRoom(c, room, { afterBlackout = false, upto = 99 } = {}) {
  // 部屋を調べたときに見つかるもの。足跡・落とし物・匂い・凶器・秘密の手がかり・綻び
  // 停電で現れる手がかりは、停電のあとでなければ見つからない
  // 時刻ごとの捜査：その時刻までに残った手がかりだけ（足跡と外への扉は夜全体のもの）
  // 秘密の痕跡は、その時刻の次の周から見つかる（身代わりの嘘が、犯行の周のうちに晴れてしまわないように）
  const shown = (cl) => cl.from != null ? cl.from : cl.kind === 'secret' ? Math.min(cl.time + 1, c.nT - 1) : cl.time;
  return c.clues.filter((cl) => cl.room === room && (afterBlackout || !cl.held) && (cl.time == null || shown(cl) <= upto))
    .map((cl) => ({ id: cl.id, kind: cl.kind, text: cl.text }));
}

// 隠蔽工作：犯人が一度だけ、手がかりを一つ別の部屋へ移す。持ち主は変わらないので解けなくはならず、
// 元の部屋には動かした跡が残る。
export const CONCEALABLE = ['item', 'weapon', 'smell', 'secret'];
export function conceal(c, clueId, toRoom) {
  if (c.concealed) return { ok: false, reason: '隠蔽工作は一度だけ' };
  const cl = c.clues.find((x) => x.id === clueId);
  if (!cl || !CONCEALABLE.includes(cl.kind)) return { ok: false, reason: 'この手がかりは動かせない' };
  if (!ROOMS[toRoom] || toRoom === cl.room) return { ok: false, reason: '移す先の部屋が正しくない' };
  const from = cl.room;
  cl.room = toRoom; cl.moved = from;
  c.clues.push({ id: `c${c.clues.length + 1}`, room: from, kind: 'drag', text: '床に、何かを引きずって動かした跡がある', time: null });
  c.concealed = { clue: clueId, from, to: toRoom };
  if (c.blackout && c.blackout.clue === clueId) c.blackout.room = toRoom;
  return { ok: true, from, to: toRoom };
}

// 証言が嘘かどうか（異議ありの判定に使う）
export function isLie(c, T, person, time) {
  const t = T[person][time], r = c.records[person][time];
  return t.room !== c.paths[person][time] ||
    JSON.stringify([...t.saw].sort()) !== JSON.stringify([...r.saw].sort());
}

// 開票の順：票の少ない人から開け、最後に上位二人を残す。同数の並びはくじで決める
export function revealOrder(votes, rng = makeRng(Date.now())) {
  const tally = {};
  Object.values(votes).forEach((s) => { tally[s] = (tally[s] || 0) + 1; });
  const people = rng.shuffle(Object.keys(tally)).sort((a, b) => tally[a] - tally[b]);
  const ballots = [];
  for (const p of people) for (let i = 0; i < tally[p]; i++) ballots.push(p);
  // 上位二人の票は、最後に交互に開ける
  if (people.length >= 2) {
    const [x, y] = people.slice(-2);
    const rest = ballots.filter((b) => b !== x && b !== y);
    const tail = []; let nx = tally[x], ny = tally[y];
    while (nx || ny) { if (nx) { tail.push(x); nx--; } if (ny) { tail.push(y); ny--; } }
    return { tally, ballots: [...rest, ...tail] };
  }
  return { tally, ballots };
}

// 終わったあと、各自のスマホに出す「見落とした瞬間」
export function hindsight(c, T = c.testimony, { searches = [], votes = {}, afterBlackout = true } = {}) {
  const N = (p) => CHARACTERS[p].short, R = (r) => ROOMS[r].name;
  const cul = c.culprit, out = {};
  const pointing = c.clues.filter((cl) => (cl.kind === 'item' && cl.owner === cul && !cl.tampered) || cl.kind === 'weapon');
  for (const p of c.cast) {
    const good = votes[p] === cul;
    if (p === cul) {
      const k = findConflicts(c, T).find((x) => x.liars.includes(cul));
      out[p] = k
        ? { kind: 'culprit', text: `あなたの嘘がほころんだのは ${TIMES[k.time]}。${N(k.people.find((x) => x !== cul))}の証言と食い違っていた。` }
        : { kind: 'culprit', text: 'あなたの嘘は、最後まで誰の証言とも食い違わなかった。' };
      continue;
    }
    let msg = null;
    for (let t = 0; t < c.nT && !msg; t++) {
      if (c.records[p][t].saw.includes(cul) && T[cul][t].room !== c.paths[cul][t]) {
        msg = { kind: 'together', text: `あなたは ${TIMES[t]}、${R(c.paths[p][t])}で${N(cul)}と一緒だった。${N(cul)}は「${R(T[cul][t].room)}にいた」と言っていた。` };
      }
    }
    // 一人一回の嘘：決め手は、犯行の時刻に嘘をついた身代わりを外す痕跡
    if (!msg && c.oneLie) {
      const ct = c.crime.time;
      const dTr = c.clues.filter((cl) => cl.kind === 'secret' && !cl.fake && cl.time === ct && cl.owner !== cul);
      const s = searches.find((x) => x.by === p && dTr.some((cl) => cl.room === x.room));
      const cl = s ? dTr.find((x) => x.room === s.room) : dTr[0];
      const who = cl ? [cl.owner, cl.partner].filter(Boolean).map(N).join('と') : null;
      const mine = dTr.find((x) => x.owner === p || x.partner === p);
      if (mine) msg = { kind: 'own', text: `あなたも ${TIMES[ct]} に嘘をついていた。${R(mine.room)}に残ったあなたの痕跡が、あなたを犯人の候補から外す決め手だった。` };
      else msg = s ? { kind: 'searched', text: `あなたは${R(s.room)}を調べ、${who}の痕跡を見つけていた。${who}の ${TIMES[ct]} の嘘は秘密のためで、外れなかったのは${N(cul)}だけだった。` }
        : who ? { kind: 'key', text: `決め手は、${R(cl.room)}に残っていた${who}の痕跡（${TIMES[ct]} ごろ）。犯行の時刻に嘘をついた者のうち、痕跡で外れなかったのは誰だったか。` }
        : { kind: 'key', text: `決め手は、${TIMES[ct]} に嘘をついた者。嘘は一人一回。ほかの時刻に嘘が分かった者は、犯人ではない。` };
    }
    if (!msg) {
      const s = searches.find((x) => x.by === p && pointing.some((cl) => cl.room === x.room));
      if (s) {
        const cl = pointing.find((x) => x.room === s.room);
        msg = { kind: 'searched', text: `あなたは${R(s.room)}を調べ、「${cl.text}」を見つけていた。` };
      }
    }
    if (!msg) {
      const w = c.clues.find((x) => x.kind === 'weapon');
      msg = { kind: 'key', text: `決め手は、${R(w.room)}に隠された${c.crime.weapon}。その時刻、${R(w.room)}にいたのは誰だったか。` };
    }
    msg.text = (good ? '見事でした。' : '') + msg.text;
    out[p] = msg;
  }
  return out;
}
export function inquire(c, person, time) {
  // 部屋ではなく「一緒にいた人」を返す（部屋を返すと、犯行の時刻を照会するだけで犯人が確定してしまう）
  return { person, time, saw: c.records[person][time].saw.slice() };
}
// 勝ち負け（点数は付けない）
// votes: {voter: suspect}、published: 公開された手がかりの id、objections: [{by, target, time}]（異議あり。点は付けず当否だけ返す）
// 無実の人：犯人が逮捕されれば勝ち。犯人・共犯：逃げ切れば勝ち（同数の票は逮捕なし）
// 秘密の判子：自分の秘密の手がかりが最後まで公開されなければ「秘密を守った」、公開されたら「醜聞」
export function judgeGame(c, votes, { exposed = [], objections = [], T = c.testimony } = {}) {
  const tally = {};
  Object.values(votes).forEach((s) => { tally[s] = (tally[s] || 0) + 1; });
  const max = Math.max(0, ...Object.values(tally));
  const top = Object.keys(tally).filter((k) => tally[k] === max);
  const arrested = top.length === 1 ? top[0] : null;
  const solved = arrested === c.culprit;
  const result = {};
  for (const p of c.cast) {
    const side = p === c.culprit ? 'culprit' : p === c.accomplice ? 'accomplice' : 'innocent';
    const win = side === 'innocent' ? solved : !solved;
    let secret = null;
    // 正直に証言した人は、秘密を自分から話したことになる（判子は「打ち明けた」）
    if (c.secrets[p]) secret = exposed.includes(p) ? 'exposed' : isLie(c, T, p, c.secrets[p].time) ? 'kept' : 'told';
    // 完勝：陣営が勝ち、秘密も守った（秘密のないやさしい事件では、勝ちがそのまま完勝）
    const tier = !win ? 'lose' : (!c.secrets[p] || secret === 'kept') ? 'perfect' : 'win';
    result[p] = { side, win, secret, tier };
  }
  const used = new Set(), objected = [];
  for (const o of objections) {
    if (used.has(o.by)) continue; used.add(o.by);
    objected.push({ ...o, hit: isLie(c, T, o.target, o.time) });
  }
  return { tally, arrested, solved, result, objected };
}

// ---------- 突き付け ----------
// 秘密の痕跡・人・時刻を選んで突き付ける。痕跡がその人（または相手）の秘密のもので、時刻が秘密の時刻で、
// その時刻の証言が嘘なら、秘密が暴かれる（二人の秘密なら二人とも）
export function confront(c, T, { clueId, person, time }) {
  const cl = c.clues.find((x) => x.id === clueId);
  const sec = c.secrets[person];
  const match = !!(cl && cl.kind === 'secret' && sec && (cl.owner === person || cl.partner === person) && sec.time === time);
  const hit = match && isLie(c, T, person, time);
  const who = hit ? [person, ...(sec.partner ? [sec.partner] : [])] : [];
  // 痕跡も時刻も合っているが、その人は本当のことを言っていた（暴くものがない）
  return { hit, honest: match && !hit, who, secret: match ? sec.id : null };
}

// ---------- 尋問 ----------
// 問いは二通り：「{time}に{room}にいたか」「{time}に{who}を見たか」。答えの本当の正解を返す（答えるのは本人）
export function truthOf(c, q) {
  if (q.kind === 'room') return c.paths[q.person][q.time] === q.room;
  if (q.kind === 'saw') return c.records[q.person][q.time].saw.includes(q.who);
  return false;
}
// 証言どおりなら「はい」になる答え（CPU は自分の証言に合わせて答える）
export function claimOf(T, q) {
  const x = T[q.person][q.time];
  if (q.kind === 'room') return x.room === q.room;
  if (q.kind === 'saw') return x.saw.includes(q.who);
  return false;
}

// ---------- スマホの「本当の記録」に出す情報 ----------
// 廊下ですれ違った人：時刻と時刻のあいだに二人とも部屋を移り、出た部屋か入った部屋が同じ（または入れ替わった）とき
export function passes(c, paths = c.paths) {
  const out = Object.fromEntries(c.cast.map((p) => [p, []]));
  for (let t = 0; t + 1 < c.nT; t++) {
    for (const a of c.cast) for (const b of c.cast) {
      if (a >= b) continue;
      const [a0, a1, b0, b1] = [paths[a][t], paths[a][t + 1], paths[b][t], paths[b][t + 1]];
      const aStay = a0 === 'hall' && a1 === 'hall', bStay = b0 === 'hall' && b1 === 'hall';
      // 廊下に残っていた人は、その間に部屋を移った人が通るのを見ている
      if (aStay && b0 !== b1) { out[a].push({ after: t, who: b, kind: 'watch' }); out[b].push({ after: t, who: a, kind: 'cross' }); continue; }
      if (bStay && a0 !== a1) { out[b].push({ after: t, who: a, kind: 'watch' }); out[a].push({ after: t, who: b, kind: 'cross' }); continue; }
      // 部屋を入れ替わった二人は、廊下ですれ違っている（同じ部屋から出た・同じ部屋へ入った人は、もともと一緒にいる）
      if (a0 !== a1 && b0 !== b1 && a0 === b1 && a1 === b0) { out[a].push({ after: t, who: b, kind: 'cross' }); out[b].push({ after: t, who: a, kind: 'cross' }); }
    }
  }
  return out;
}

// 本当の記録の画面：時刻ごとの部屋・一緒にいた人・すれ違い、秘密の時刻、その時刻に自分を見た人、嘘の例
export function recordSheet(c, p) {
  const ps = passes(c)[p];
  const rows = [];
  for (let t = 0; t < c.nT; t++) {
    rows.push({ time: TIMES[t], room: ROOMS[c.paths[p][t]].name, saw: c.records[p][t].saw.map((q) => CHARACTERS[q].short),
      passed: ps.filter((x) => x.after === t && x.kind === 'cross').map((x) => CHARACTERS[x.who].short),
      watched: ps.filter((x) => x.after === t && x.kind === 'watch').map((x) => CHARACTERS[x.who].short) });
  }
  // 嘘をつく時刻＝既定の証言が本当の記録と違う時刻（犯人なら犯行と凶器を隠した時刻、無実なら秘密の時刻）
  const lieTimes = [...Array(c.nT).keys()].filter((t) => isLie(c, c.testimony, p, t));
  const cautions = lieTimes.map((t) => ({ time: TIMES[t], seenBy: c.records[p][t].saw.map((q) => CHARACTERS[q].short),
    example: { room: ROOMS[c.testimony[p][t].room].name, saw: c.testimony[p][t].saw.map((q) => CHARACTERS[q].short) } }));
  return { rows, cautions };
}

// 人に見せる用の記録（犯人だけ本物と違う）：犯行の時刻を、証言した（またはするはずの）内容に置き換える。
// 嘘をつくときの手がかりは、秘密の時刻のぶんだけ残す。見た目は無実の人の本当の記録と同じ
export function showSheet(c, p, T) {
  const real = recordSheet(c, p);
  if (p !== c.culprit) return { ...real, path: c.paths[p] };
  const ct = c.crime.time;
  const claim = T[p][ct];
  const path = c.paths[p].slice(); path[ct] = claim.room;
  const ps = passes(c, { ...c.paths, [p]: path })[p];
  const rows = real.rows.map((r, t) => ({ ...r,
    ...(t === ct ? { room: ROOMS[claim.room].name, saw: claim.saw.map((q) => CHARACTERS[q].short) } : {}),
    passed: ps.filter((x) => x.after === t && x.kind === 'cross').map((x) => CHARACTERS[x.who].short),
    watched: ps.filter((x) => x.after === t && x.kind === 'watch').map((x) => CHARACTERS[x.who].short) }));
  const st = c.secrets[p] ? TIMES[c.secrets[p].time] : null;
  return { rows, cautions: real.cautions.filter((k) => k.time === st), path };
}
