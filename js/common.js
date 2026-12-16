// テレビとスマホで共通に使う表示の部品
import { CHARACTERS, ROOMS, TIMES } from './engine/data.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 探偵：嵐の夜、遺体が見つかった直後に館へ着いた外の人物。容疑者ではない（事件の顔ぶれに入らない）
export const DET = 'tantei';
export const DETECTIVE = { name: '真柴 透', short: '真柴', role: '探偵' };
const PEOPLE = (id) => (id === DET ? DETECTIVE : CHARACTERS[id]);
export const SHORT = (id) => PEOPLE(id)?.short ?? '';
export const FULL = (id) => PEOPLE(id)?.name ?? '';
export const ROLE = (id) => PEOPLE(id)?.role ?? '';
export const ROOM = (r) => ROOMS[r]?.name ?? '';
// 行動表のマスに入れる短い部屋名（「当主の寝室」だけ長いので「寝室」に）
export const RS = (r) => r === 'bedroom' ? '寝室' : ROOM(r);
export const portrait = (id) => `img/p-${id}.jpg`;
export { TIMES };

// 人物の形の印（○△●◇◆□■▲）。画面デザインと同じ図形
const MARK = {
  okita: '<circle cx="11" cy="11" r="8" fill="none" stroke="currentColor" stroke-width="3"/>',
  sanjo: '<path d="M11 3 20 19H2Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>',
  kurokawa: '<circle cx="11" cy="11" r="9" fill="currentColor"/>',
  mitsuko: '<path d="M11 2 20 11 11 20 2 11Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>',
  hayama: '<path d="M11 2 20 11 11 20 2 11Z" fill="currentColor"/>',
  makoto: '<rect x="3.5" y="3.5" width="15" height="15" fill="none" stroke="currentColor" stroke-width="3"/>',
  kashiwagi: '<rect x="3" y="3" width="16" height="16" fill="currentColor"/>',
  shiraishi: '<path d="M11 3 20 19H2Z" fill="currentColor"/>',
  // 探偵：中折れ帽の形（容疑者の図形と重ならない）
  tantei: '<path d="M2 15.5h18M5.5 15.5 7 6.5c2.5-1 5.5-1 8 0l1.5 9" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/><path d="M7.2 11h7.6" stroke="currentColor" stroke-width="2.2"/>',
};
export const mark = (id, size = 22) => `<svg class="mk" width="${size}" height="${size}" viewBox="0 0 22 22" aria-hidden="true">${MARK[id] || ''}</svg>`;

// 遊ぶ部屋（廊下を除く）
export const SEARCH_ROOMS = ['study', 'bedroom', 'greenhouse', 'dining', 'billiard', 'kitchen'];
export const ALL_ROOMS = ['study', 'bedroom', 'greenhouse', 'hall', 'dining', 'billiard', 'kitchen'];

// スマホの小さな図面（調べる画面と同じ配置。342×220）
export const MINI = {
  study: [0, 0, 108, 86], bedroom: [106, 0, 126, 86], greenhouse: [230, 0, 112, 86],
  hall: [0, 84, 342, 44], dining: [0, 126, 132, 94], billiard: [130, 126, 104, 94], kitchen: [232, 126, 110, 94],
};
// テレビの図面（1100×700）で人の駒を置く位置
export const PLAN_BOX = {
  study: [0, 0, 340, 280], bedroom: [340, 0, 400, 280], greenhouse: [740, 0, 360, 280], hall: [0, 280, 1100, 80],
  dining: [0, 360, 420, 340], billiard: [420, 360, 330, 340], kitchen: [750, 360, 350, 340],
};

export const DIFF_NAME = { normal: '標準', hard: '上級' };
export const SIDE_NAME = { innocent: '無実', culprit: '犯人', accomplice: '共犯', detective: '探偵' };

export const fmtSec = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
