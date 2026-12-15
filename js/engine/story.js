// 探偵遊戯 — 事件に合わせて文章を組み立てる（号外・独白・遺言書・中盤の出来事）
import { CHARACTERS, ROOMS, MID_EVENTS } from './data.js';
import { GOGAI, CONFESSIONS, WILL, ROOM_SHORT, NARRATION, TRICK_INFO } from './texts.js';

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

export function gogai(c, { finder, whispered, from, to }) {
  const v = { weapon: c.crime.weapon, wshort: c.crime.weaponShort, n: c.players, finder, whispered, from, to };
  return {
    headline: GOGAI.headline,
    sub: GOGAI.sub[c.crime.room].map((s) => fill(s, v)),
    body: [fill(GOGAI.body[c.crime.room], v), fill(GOGAI.body2, v), fill(GOGAI.body3[c.crime.room], v)],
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
