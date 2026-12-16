// 探偵遊戯 — 事件に合わせて文章を組み立てる（号外・独白・遺言書・中盤の出来事）
import { CHARACTERS, ROOMS, MID_EVENTS } from './data.js';
import { GOGAI, CONFESSIONS, WILL, ROOM_SHORT, NARRATION, TRICK_INFO, SEQUEL } from './texts.js';
import { SECRETS, MOTIVES } from './data.js';

const fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));

export function confession(c) {
  return fill(CONFESSIONS[c.culprit][c.motive], { room: ROOM_SHORT[c.crime.room], w: c.crime.weaponShort });
}

// 遺言書：その回の全員の動機（A/B）に合わせて一行ずつ選ぶ。犯人の行を目立たせるための印つき
export function will(c) {
  const order = ['okita', 'sanjo', 'kurokawa', 'mitsuko', 'hayama', 'makoto', 'kashiwagi', 'shiraishi'];
  return {
    heading: WILL.heading, intro: WILL.intro, outro: WILL.outro,
    items: order.map((p) => ({ who: p, text: WILL.items[p][c.motives[p]], culprit: p === c.culprit })),
    epilogue: fill(WILL.epilogue, { culprit: CHARACTERS[c.culprit].short }),
  };
}

// 館にいた顔ぶれは、実際の配役から書く（家族のいない回に「家族」と書かないように）
const KNUM = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
// 紙面の数字は漢数字で（二十九、六十八など）
const kan = (n) => n <= 10 ? KNUM[n] : `${n >= 20 ? KNUM[Math.floor(n / 10)] : ''}十${n % 10 ? KNUM[n % 10] : ''}`;
const KIN = { mitsuko: '家族', makoto: '家族', okita: '使用人', kashiwagi: '使用人', shiraishi: '使用人', sanjo: '使用人', kurokawa: '客人', hayama: '客人' };
export function gogai(c, { finder, whispered, from, to }) {
  const members = ['家族', '使用人', '客人'].filter((k) => c.cast.some((p) => KIN[p] === k)).join('、');
  const v = { weapon: c.crime.weapon, wshort: c.crime.weaponShort, n: kan(c.players), finder, whispered, from, to, members };
  return {
    headline: GOGAI.headline,
    sub: GOGAI.sub[c.crime.room].map((s) => fill(s, v)),
    body: [fill(GOGAI.body[c.crime.room], v), fill(GOGAI.body2, v), fill(GOGAI.body3[c.crime.room], v), GOGAI.det],
    caption: GOGAI.caption[c.crime.room],
  };
}

export function midEvent(c) {
  const ev = MID_EVENTS.find((e) => e.id === c.midEvent);
  const t = NARRATION.midEvents[c.midEvent];
  const room = ROOMS[c.blackout.room].name;
  return { id: ev.id, name: ev.name, sound: ev.sound, out: t.out, back: fill(t.back, { room }) };
}

import { TESTIMONY_LINES } from './texts.js';
import { TIMES } from './data.js';
export function testimonyLine(c, p, t, T = c.testimony) {
  const L = TESTIMONY_LINES[p], x = T[p][t];
  const names = x.saw.map((q) => CHARACTERS[q].short).join('・');
  return fill(L.head, { time: TIMES[t], room: ROOMS[x.room].name }) + (x.saw.length ? fill(L.with, { names }) : L.alone);
}

// 犯人の工作：犯人のスマホ（you・hint）と真相の場面（truth）に出す文
const hm = (m) => `21:${String(m).padStart(2, '0')}`;
export function trickInfo(c) {
  const t = c.trick; if (!t || !TRICK_INFO[t.id]) return null;
  const v = { culprit: CHARACTERS[c.culprit].short, real: hm(c.crime.minute) };
  if (t.id === 'clock') { const m = c.clues.find((x) => x.kind === 'clock').minute; v.fake = hm(m); v.fakeSlot = TIMES[Math.floor(m / 15)]; }
  if (t.id === 'swap') { v.victim = CHARACTERS[t.framed].short; v.mine = CHARACTERS[c.culprit].item; v.theirs = CHARACTERS[t.framed].item; }
  if (t.id === 'move') { v.room = ROOMS[t.to].name; v.time = TIMES[t.toTime]; }
  const T = TRICK_INFO[t.id];
  return { name: t.name, you: fill(T.you, v), hint: fill(T.hint, v), truth: fill(T.truth, v) };
}

// 続報（翌朝の新聞）：結果に合わせて見出しと本文を変える
export function sequel(c, judge, exposed = []) {
  const k = judge.solved ? 'solved' : judge.arrested ? 'wrong' : 'none';
  const C = CHARACTERS[c.culprit], A = judge.arrested ? CHARACTERS[judge.arrested] : null;
  const v = { short: C.short, full: C.name.replace(' ', ''), role: C.role, age: kan(C.age), weapon: c.crime.weaponShort, motive: c.motiveName,
    arrested: A ? A.short : '', afull: A ? A.name.replace(' ', '') : '', arole: A ? A.role : '', n: kan(c.cast.length) };
  const ex = exposed.filter((p) => c.cast.includes(p));
  return {
    headline: SEQUEL.head[k].map((x) => fill(x, v)),
    sub: SEQUEL.sub[k].map((x) => fill(x, v)),
    body: [fill(SEQUEL.body[k], v),
      SEQUEL.will + (ex.length ? fill(SEQUEL.scandal, { k: kan(ex.length), names: ex.map((p) => CHARACTERS[p].short).join('・') }) : SEQUEL.noScandal),
      SEQUEL.tail],
    caption: SEQUEL.caption,
  };
}

// 推理の筋（答え合わせの三〜四行）。事件の型に合わせて組み立てる。published: [{id, by}]
export function reasoning(c, published = []) {
  const R = (r) => ROOMS[r].name, N = (p) => CHARACTERS[p].short;
  const by = (cls) => {
    const hit = cls.filter(Boolean).map((cl) => published.find((q) => q.id === cl.id)).filter(Boolean);
    return hit.length ? `（公開したのは${[...new Set(hit.map((x) => N(x.by)))].join('・')}）` : '（誰も公開しなかった）';
  };
  const out = [];
  // 一人一回の嘘：犯行の時刻の嘘つきを並べ、身代わりは痕跡で外れ、偽の痕跡は綻びで崩れる
  if (c.oneLie) {
    const ct = c.crime.time;
    out.push(`全員が一度だけ嘘をついた。${N(c.culprit)}の嘘は、犯行の時刻 ${TIMES[ct]} だった。`);
    for (const d of c.decoys || [c.decoy]) {
      const ds = c.secrets[d], tr = c.clues.find((x) => x.kind === 'secret' && !x.fake && (x.owner === d || x.partner === d));
      if (ds && ds.time === ct) out.push(`${N(d)}も ${TIMES[ct]} に嘘をついていたが、痕跡から${R(ds.room)}にいたと分かる。「${SECRETS.find((x) => x.id === ds.id).name}」を隠すためだった。` + by([tr]));
    }
    // 偽装：信じると、犯行の時刻の嘘の数が合わなくなる（犯人の嘘が二つになる）
    if (c.forged) {
      const f = c.clues.find((x) => x.id === c.forged.clue);
      out.push(`現場の${N(c.forged.victim)}の${CHARACTERS[c.forged.victim].trace}は、${N(c.culprit)}が置いた偽物だった。信じると${N(c.forged.victim)}が犯人になり、${N(c.culprit)}の ${TIMES[ct]} の嘘が説明できなくなる。` + by([f]));
    } else out.push(`犯行の時刻 ${TIMES[ct]} に嘘をつき、ほかの時刻の痕跡でも外れなかったのは、${N(c.culprit)}だけだった。`);
    return out;
  }
  const scene = c.clues.filter((x) => x.kind === 'item' && x.room === c.crime.room);
  const decoys = c.decoys || [c.decoy];
  const swap = c.trick && c.trick.id === 'swap';
  // 一行目：現場の落とし物
  if (c.caseType === 'witness') {
    out.push(`現場の${R(c.crime.room)}に落ちていたのは${scene.map((x) => N(x.owner)).join('と')}の物だけ。犯人は、現場に何も落としていなかった。` + by(scene));
  } else {
    out.push(`現場の${R(c.crime.room)}に、${scene.map((x) => N(x.owner)).join('と')}の落とし物。` + (swap ? `だが${N(c.trick.framed)}の${CHARACTERS[c.trick.framed].item}だけが乾いていた。${N(c.culprit)}のすり替えだった。` : '') + by(scene));
  }
  // 二行目：身代わりの落とし物と嘘
  const dl = decoys.map((d) => {
    const it = c.clues.find((x) => x.kind === 'item' && x.owner === d && String(x.points).startsWith('visit:'));
    const ds = c.secrets[d];
    const tr = c.clues.find((x) => x.kind === 'secret' && (x.owner === d || x.partner === d));
    let t = it ? `${N(d)}の落とし物は ${TIMES[it.time]} に立ち寄ったときのもの。` : '';
    if (ds && ds.time === c.crime.time) t += `${TIMES[ds.time]} に居場所を偽ったのは「${SECRETS.find((x) => x.id === ds.id).name}」を隠すためだった。` + by([tr]);
    return t;
  }).filter(Boolean);
  if (dl.length) out.push(dl.join(''));
  // 三行目：凶器と、その時刻その部屋にいた人
  const w = c.clues.find((x) => x.kind === 'weapon');
  if (w) {
    const there = c.cast.filter((p) => c.paths[p][w.time] === w.room);
    const wit = there.filter((p) => p !== c.culprit);
    out.push(`凶器の${c.crime.weaponShort}は${R(w.room)}に ${TIMES[w.time]} ごろ。その時刻${R(w.room)}にいたのは${there.map(N).join('・')}。`
      + (c.caseType === 'witness' && wit.length ? `${wit.map(N).join('・')}は、そこで${N(c.culprit)}を見ていた。` : '') + by([w]));
  }
  return out;
}
