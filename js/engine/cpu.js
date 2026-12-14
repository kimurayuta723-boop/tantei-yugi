// 探偵遊戯 — CPU（人数合わせとテスト用）
// CPU は画面に出た情報と自分の本当の記録だけで判断する。真相は見ない。
import { CHARACTERS, ROOM_IDS } from './data.js';
import { findConflicts, searchRoom, inquire, makeRng, conceal } from './engine.js';

export function createMind(c, me) {
  const sus = Object.fromEntries(c.cast.filter((p) => p !== me).map((p) => [p, 0]));
  return { me, sus, inquired: false, known: new Set(), explained: new Set() };
}

// 証言が出そろったあと：矛盾と自分の記録から疑いを付ける
export function afterTestimony(c, mind) {
  const T = c.testimony;
  for (const k of findConflicts(c)) {
    for (const p of k.people) if (p in mind.sus) mind.sus[p] += 2;
  }
  // 自分の本当の記録と食い違う証言
  const rec = c.records[mind.me];
  for (let t = 0; t < c.nT; t++) {
    for (const o of rec[t].saw) {
      if (o in mind.sus && T[o][t].room !== rec[t].room) mind.sus[o] += 4;
    }
  }
  // 犯行の時刻に一人だったと言う人
  const ct = c.crime.time;
  for (const p of Object.keys(mind.sus)) if (T[p][ct].saw.length === 0) mind.sus[p] += 1;
}

const top = (mind) => Object.entries(mind.sus).sort((a, b) => b[1] - a[1])[0]?.[0];

// 捜査の行動を選ぶ
export function chooseAction(c, mind, rng) {
  const doubt = CHARACTERS[mind.me].doubt;
  if (mind.me === c.culprit) {
    const r = rng.pick(ROOM_IDS.filter((x) => x !== 'hall' && x !== c.crime.room));
    return { kind: 'search', room: r };
  }
  const now = c.upto ?? 99;   // 時刻ごとの捜査：照会できるのは今より前の時刻だけ
  if (!mind.inquired && now > c.crime.time && rng.next() < 0.25 + 0.15 * doubt) {
    mind.inquired = true;
    return { kind: 'inquire', person: top(mind), time: c.crime.time };
  }
  const rooms = [c.crime.room, c.crime.room, 'hall', ...ROOM_IDS.filter((x) => x !== 'hall')];
  return { kind: 'search', room: rng.pick(rooms) };
}

// 行動の結果を受け取り、公開するか決める
export function resolveAction(c, mind, action, rng) {
  let findings = [];
  if (action.kind === 'search') findings = searchRoom(c, action.room, { afterBlackout: !!c.blackoutDone, upto: c.upto ?? 99 });
  if (action.kind === 'inquire') {
    const r = inquire(c, action.person, action.time);
    const claimed = c.testimony[action.person][action.time].room;
    if (r.room !== claimed) mind.sus[action.person] = (mind.sus[action.person] || 0) + (action.time === c.crime.time ? 6 : 3);
    if (r.room === c.crime.room) mind.sus[action.person] = (mind.sus[action.person] || 0) + 8;
    return { public: [] };
  }
  const talk = CHARACTERS[mind.me].talk;
  const share = mind.me === c.culprit ? findings.filter((f) => !harmsMe(c, mind.me, f)) : findings;
  const willShare = rng.next() < 0.45 + 0.25 * talk;
  return { public: willShare ? share : [], private: findings };
}

function harmsMe(c, me, f) {
  const cl = c.clues.find((x) => x.id === f.id);
  return cl && (cl.points === me || cl.owner === me || cl.kind === 'flaw');
}

// 公開された手がかりを全員が読む
export function readFinding(c, mind, f) {
  const cl = c.clues.find((x) => x.id === f.id);
  if (!cl || mind.known.has(cl.id)) return;
  mind.known.add(cl.id);
  const owner = cl.owner;
  if (cl.kind === 'weapon' && owner in mind.sus) mind.sus[owner] += 5;
  if (cl.kind === 'item' && owner in mind.sus) mind.sus[owner] += 3;
  if (cl.kind === 'flaw' && c.trick?.id === 'swap') {
    const framed = c.trick.framed; if (framed in mind.sus) mind.sus[framed] -= 3;
  }
  if (cl.kind === 'secret') {
    for (const p of [cl.owner, cl.partner]) if (p && p in mind.sus) { mind.sus[p] -= 3; mind.explained.add(p); }
  }
}

export function chooseVote(c, mind) {
  const order = Object.entries(mind.sus).sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  if (mind.me === c.accomplice) return order.find((p) => p !== c.culprit);
  return order[0];
}

// CPU が犯人のときの隠蔽工作：現場の自分の落とし物を、自分が一度も行っていない部屋へ移す
export function cpuConceal(c, rng) {
  if (c.concealed) return null;
  const mine = c.clues.find((x) => x.kind === 'item' && x.owner === c.culprit && x.room === c.crime.room);
  if (!mine) return null;
  const never = ROOM_IDS.filter((r) => r !== 'hall' && r !== mine.room && !c.paths[c.culprit].includes(r));
  const to = never.length ? rng.pick(never) : rng.pick(ROOM_IDS.filter((r) => r !== mine.room));
  return conceal(c, mine.id, to);
}

// CPU だけで1ゲームを最後まで回す（調整用）
export function simulate(c, seed = 1) {
  const rng = makeRng(seed);
  const minds = Object.fromEntries(c.cast.map((p) => [p, createMind(c, p)]));
  Object.values(minds).forEach((m) => afterTestimony(c, m));
  cpuConceal(c, rng);
  const cycles = c.nT - 1;
  for (let round = 0; round < cycles; round++) {
    c.upto = round + 1;
    c.blackoutDone = round >= (cycles >= 3 ? 2 : 1); // 2周目のあと（やさしいは1周目のあと）に出来事
    const pub = [];
    for (const p of c.cast) {
      const a = chooseAction(c, minds[p], rng);
      const res = resolveAction(c, minds[p], a, rng);
      (res.private || []).forEach((f) => readFinding(c, minds[p], f));
      pub.push(...res.public);
    }
    for (const p of c.cast) pub.forEach((f) => readFinding(c, minds[p], f));
  }
  const votes = Object.fromEntries(c.cast.map((p) => [p, chooseVote(c, minds[p])]));
  return votes;
}
