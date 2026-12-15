// 探偵遊戯 其ノ一 白鷺館事件 — 固定データ
// 部屋・時刻・人物・秘密・トリック。文章は texts.js に分ける。

export const TIMES = ['21:00', '21:15', '21:30', '21:45'];

export const ROOMS = {
  study:      { name: '書斎',       no: 101 },
  bedroom:    { name: '当主の寝室', no: 102 },
  greenhouse: { name: '温室',       no: 103 },
  dining:     { name: '食堂',       no: 104 },
  billiard:   { name: '遊戯室',     no: 105 },
  kitchen:    { name: '厨房',       no: 106 },
  hall:       { name: '廊下',       no: null },
};
export const ROOM_IDS = Object.keys(ROOMS);

// 遺体の発見場所と凶器
// 凶器は部屋ごとに2種類。毎回くじで決める（short は独白や号外で使う短い呼び名）
export const CRIME_ROOMS = {
  bedroom: { weapons: [{ name: '真鍮の燭台', short: '燭台' }, { name: '大理石の置き時計', short: '置き時計' }] },
  study:   { weapons: [{ name: '青銅の文鎮', short: '文鎮' }, { name: '鋳物の灰皿', short: '灰皿' }] },
};
// 動機は人物ごとに2通り（A・B）。遺言書の一行と犯人の独白がこれに合わせて変わる
export const MOTIVES = {
  okita:     { A: '来春の解雇', B: '先代から託された封書' },
  sanjo:     { A: '横領の濡れ衣', B: '偽の帳簿と本物の帳簿' },
  kurokawa:  { A: '借金の証文', B: '処方をごまかせという強要' },
  mitsuko:   { A: '遺産と離縁', B: '遺言書にあった知らない女の名' },
  hayama:    { A: '父の会社と買収', B: '密輸の船荷証券' },
  makoto:    { A: '母の死', B: '勘当と絵' },
  kashiwagi: { A: '密輸の罪の押し付け', B: '金庫の告発状' },
  shiraishi: { A: '母を捨てた男', B: '母の手紙' },
};
// 中盤の出来事。どれも、取り置いた手がかりを一つ部屋に出す。見せ方と音だけが違う
export const MID_EVENTS = [
  { id: 'blackout', name: '停電',     sound: ['無音', '雨', '大時計の鐘'] },
  { id: 'visitor',  name: '駐在の到着', sound: ['呼び鈴', '扉のきしみ', '足音'] },
  { id: 'phone',    name: '電話',     sound: ['電話のベル'] },
  { id: 'noise',    name: '物音',     sound: ['遠雷', '物が倒れる音'] },
];
// 犯行の時刻は 21:15 か 21:30（添字 1 か 2）
export const CRIME_TIMES = [1, 2];

// habits: 部屋ごとの居やすさ（重み）。item: 落とし物。trace: 凶器に残る痕跡。
// lie: 嘘のうまさ 0-2、talk: 口数 0-2、doubt: 疑い深さ 0-2（CPU 用）
export const CHARACTERS = {
  okita:   { name: '沖田 惣一',   short: '沖田',   role: '執事',     age: 52, mark: '○',
             habits: { hall: 4, dining: 3, kitchen: 3, study: 1, greenhouse: 1, billiard: 1, bedroom: 1 },
             item: '銀の鍵束', trace: '銀磨きの粉', lie: 2, talk: 0, doubt: 1 },
  sanjo:   { name: '三条 千景',   short: '三条',   role: '秘書',     age: 29, mark: '△',
             habits: { study: 5, hall: 2, dining: 1, greenhouse: 1, billiard: 1, kitchen: 1, bedroom: 1 },
             item: '青インクの万年筆', trace: '青インクの染み', lie: 2, talk: 1, doubt: 2 },
  kurokawa:{ name: '黒川 透',     short: '黒川',   role: '主治医',   age: 45, mark: '●',
             habits: { study: 4, bedroom: 3, billiard: 2, hall: 2, dining: 1, greenhouse: 1, kitchen: 1 },
             item: '銀の聴診器', trace: '消毒用アルコールの匂い', lie: 2, talk: 1, doubt: 1 },
  mitsuko: { name: '鷹宮 美津子', short: '美津子', role: '夫人',     age: 41, mark: '◇',
             habits: { dining: 5, bedroom: 2, greenhouse: 2, hall: 1, study: 1, billiard: 1, kitchen: 1 },
             item: '真珠の首飾りの珠', trace: 'ジャスミンの香水の匂い', lie: 1, talk: 2, doubt: 1 },
  hayama:  { name: '葉山 修',     short: '葉山',   role: '新聞記者', age: 34, mark: '◆',
             habits: { hall: 2, billiard: 2, dining: 2, greenhouse: 2, study: 2, kitchen: 1, bedroom: 1 },
             item: '取材手帳', trace: 'マグネシウムの白い粉', lie: 1, talk: 2, doubt: 2 },
  makoto:  { name: '鷹宮 誠',     short: '誠',     role: '長男',     age: 24, mark: '□',
             habits: { billiard: 5, greenhouse: 2, hall: 2, dining: 1, study: 1, kitchen: 1, bedroom: 1 },
             item: '絵の具のついたハンカチ', trace: 'テレピン油の匂い', lie: 0, talk: 0, doubt: 2 },
  kashiwagi:{ name: '柏木 鉄男',  short: '柏木',   role: '料理長',   age: 58, mark: '■',
             habits: { kitchen: 6, hall: 2, dining: 2, billiard: 1, greenhouse: 1, study: 1, bedroom: 1 },
             item: '銀の懐中時計', trace: '獣脂の脂', lie: 0, talk: 2, doubt: 0 },
  shiraishi:{ name: '白石 小夜',  short: '白石',   role: '家庭教師', age: 23, mark: '▲',
             habits: { kitchen: 3, study: 3, billiard: 2, hall: 2, dining: 1, greenhouse: 1, bedroom: 1 },
             item: '銀縁の眼鏡', trace: '刺繍糸の糸くず', lie: 1, talk: 0, doubt: 2 },
};
export const CHAR_IDS = Object.keys(CHARACTERS);

// 秘密。lieKind: location = 居場所を偽る / company = 「一人だった」と偽る
// need: 人物ごとに、話が通る動機（A/B）。例：沖田の「遺言書の盗み見」は解雇の話（A）があるときだけ
export const SECRETS = [
  { id: 'tryst',   name: '温室での密会',       room: 'greenhouse', pair: true,  lieKind: 'company',
    who: [['okita', 'sanjo'], ['mitsuko', 'hayama'], ['makoto', 'shiraishi']],
    clue: '蘭の鉢のそばに、並んだ二人分の足跡' },
  { id: 'ledger',  name: '帳簿を記者に渡した', room: 'billiard',   pair: true,  lieKind: 'company',
    who: [['sanjo', 'hayama']],
    clue: '撞球台の下に、帳簿から破り取った頁の切れ端' },
  { id: 'will',    name: '遺言書の盗み見',     room: 'study',      pair: false, lieKind: 'location',
    who: ['mitsuko', 'makoto', 'okita'], need: { mitsuko: 'A', okita: 'A' }, clue: '金庫の扉に、触れた跡と{trace}' },
  { id: 'cash',    name: '金庫から現金を抜いた', room: 'study',    pair: false, lieKind: 'location',
    who: ['makoto', 'kurokawa'], clue: '金庫の札束の帯が一本切れている' },
  { id: 'drink',   name: '酒の盗み飲み',       room: 'billiard',   pair: false, lieKind: 'location',
    who: ['kashiwagi', 'makoto', 'kurokawa'], clue: '酒棚のグラスが一つ多く、底がまだ濡れている' },
  { id: 'desk',    name: '当主の机をあさった', room: 'study',      pair: false, lieKind: 'location',
    who: ['hayama', 'sanjo'], clue: '机の引き出しが指一本分だけ開いている' },
  { id: 'backdoor',name: '裏口の窓越しに外の人と会った', room: 'kitchen', pair: false, lieKind: 'location',
    who: ['kashiwagi', 'shiraishi'], clue: '裏口の窓の外に、来て帰っただけの泥の足跡' },
  { id: 'letter',  name: '手紙を燃やした',     room: 'dining',     pair: false, lieKind: 'location',
    who: ['mitsuko', 'shiraishi', 'okita'], need: { shiraishi: 'A', okita: 'B' }, clue: '暖炉に燃え残った便箋の端' },
  { id: 'pawn',    name: '銀の匙を持ち出した', room: 'dining',     pair: false, lieKind: 'location',
    who: ['makoto', 'okita', 'kurokawa'], clue: '食器棚の銀の匙が、一揃い足りない' },
  { id: 'plate',   name: '写真の乾板を現像した', room: 'kitchen',  pair: false, lieKind: 'location',
    who: ['hayama', 'shiraishi'], clue: '流しに現像液の匂いと、乾きかけの写真乾板' },
];

export const TRICKS = [
  { id: 'clock',  name: '時計の針を動かす',     flaw: '大時計のガラスの蓋の留め金が外れたまま' },
  { id: 'swap',   name: '落とし物のすり替え',   flaw: 'すり替えた品だけが乾いている' },
  { id: 'wipe',   name: '足跡を拭き消す',       flaw: '床の一部だけが濡れて光っている' },
  { id: 'move',   name: '凶器を移す',           flaw: '凶器の包み布が、隠し場所のものではない。誰かが後から持ち込んだらしい' },
  { id: 'witness',name: '証人を作る',           flaw: '書き加えられた記録は、その人の行動と一か所だけ食い違う' },
];

// 難しさは二段。標準＝初めての人がいるとき（手助けあり）、上級＝慣れた集まり（犯人の打つ手が増え、手助けなし）
// chooseTrick: 犯人が工作を選ぶ / conceal: 隠蔽工作 / types: 事件の型 / assist: 犯人の手引き・探偵の勘・推理ボードの印
export const DIFFICULTY = {
  normal: { times: 4, secrets: true, pairs: 1, lines: 2, trick: true, accompliceFrom: 7, decoyVisit: true,
    chooseTrick: false, conceal: false, types: ['two', 'two', 'double'], assist: true, aloneSecrets: true },
  hard:   { times: 4, secrets: true, pairs: 2, lines: 2, trick: true, accompliceFrom: 6, decoyVisit: true,
    chooseTrick: true, conceal: true, types: ['two', 'double', 'witness', 'witness'], assist: false },
};
DIFFICULTY.easy = DIFFICULTY.normal;   // 以前の保存データ（やさしい）は標準として扱う
