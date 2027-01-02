/* 語彙帳（core.js の Vocab・例文の選び方・出題の作り方）を確かめる。
   ブラウザは使わない。core.js をそのまま読み、localStorage だけを差し替える。

   使い方: リポジトリのルートで
     node tools/test-vocab.js
*/
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const store = {};
const win = {
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  },
  addEventListener() {}, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  location: { href: 'http://x/', pathname: '/', search: '' }, navigator: {}, console
};
win.window = win;
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'core.js'), 'utf8'), win);
const T = win.TOEIC, V = T.Vocab;
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return T.Log.todayKey(d); };
const get = t => V.all().find(e => e.term === t);
const put = list => { store['toeic.vocab'] = JSON.stringify(list); };
let n = 0;
const ok = msg => console.log('ok ' + (++n) + ' ' + msg);

/* 段階と日数 */
[
  [0, 'ok', 1, 1], [1, 'ok', 2, 2], [5, 'ok', 6, 32], [6, 'ok', 6, 32],
  [0, 'soso', 0, 1], [1, 'soso', 0, 1], [5, 'soso', 4, 8], [6, 'soso', 5, 16],
  [0, 'ng', 0, 0], [6, 'ng', 0, 0]
].forEach(([box, how, box2, days]) => {
  const g = V.grade({ box }, how);
  assert.deepStrictEqual([g.box, g.days, g.due], [box2, days, day(days)], how + ' box ' + box);
});
assert.strictEqual(V.grade({}, 'ok').box, 1, 'box が無い古い記録');
ok('できた・あやしい・忘れたで、次の段階と日にちが決まる');

put([
  { term: 'new2', addedAt: '2026-02-02' }, { term: 'today', due: day(0), addedAt: '2026-01-01' },
  { term: 'later', due: day(1) }, { term: 'new1', addedAt: '2026-02-01', due: '' },
  { term: 'late', due: day(-9), addedAt: '2026-03-01' }, { term: 'gone', deleted: true }
]);
assert.deepStrictEqual(Array.from(V.due(), e => e.term), ['late', 'today', 'new1', 'new2']);
ok('期限を過ぎた語から出て、未復習の語はそのあと。先の語と消した語は出ない');

const was = { term: 'Hike', ja: '引き上げ', box: 4, due: day(3), reviewedAt: 'r', addedAt: 'a', updatedAt: 'u' };
put([was]);
const old = V.remove('hike');
assert(!V.has('hike') && V.raw()[0].deleted);
const tomb = V.raw()[0].updatedAt;
assert(V.restore(old));
const back = get('Hike');
assert.strictEqual(V.raw().length, 1, '墓標は残らない');
assert.deepStrictEqual([back.box, back.due, back.ja, back.addedAt], [4, day(3), '引き上げ', 'a']);
assert(back.updatedAt >= tomb && back.updatedAt !== 'u');
assert.strictEqual(V.remove('nothing'), null);
ok('外した語は、復習の記録ごと元に戻せる');

/* 例文 */
const S = [{ en: 'Sales rose.', ja: '売上が伸びた。' }, { en: 'The firm announced a plan.', ja: '発表した。' },
           { en: 'It announced a second plan.', ja: '2つめ。' }];
const ex = (k, c, s) => { const e = T.contextExample(k, c, s || S); return e && [e.en, e.ja]; };
assert.deepStrictEqual(ex(['announced', 'announce'], '3 It announced a second plan. ▶'), ['It announced a second plan.', '2つめ。']);
assert.deepStrictEqual(ex(['suggest'], '1. What does Mr. Lee suggest about the U.S. office? Choose one.', []),
  ['What does Mr. Lee suggest about the U.S. office?', ''], '略語では切らず、問題番号は落とす');
assert.deepStrictEqual(ex(['announced'], 'announced'), ['The firm announced a plan.', '発表した。'], '選択肢だけのとき');
assert.deepStrictEqual(ex(['plan'], 'They will _____ the plan by Friday.'), ['The firm announced a plan.', '発表した。'], '空所のある文は使わない');
assert.strictEqual(ex(['merger'], 'merger は「合併」。', []), null);
ok('例文はタップした文を優先し、使えないときは教材の文で補う');

/* 穴埋め */
const hits = (t, en) => { const r = T.Quiz.locate(t, en); return r && Array.from(r, x => en.slice(x[0], x[1])); };
[
  ['extend', 'The store extended its hours.', ['extended']],
  ['operating cost', 'We cut operating costs.', ['operating costs']],
  ['rise', 'Prices rose, and may be rising again.', ['rose', 'rising']],
  ['supply', 'It supplies parts.', ['supplies']], ['ship', 'It shipped late.', ['shipped']],
  ['rate', 'The rater was operating.', null],
  ['pick up', 'Please pick the parcel up today.', ['pick', 'up']],
  ['be equipped with', 'Rooms are equipped with fans.', ['equipped with']],
  ['let someone know', 'Let the client know soon.', ['Let', 'know']],
  ["one's way", 'He made his way home.', ['way']],
  ['go ahead and do', 'Go ahead and start.', ['Go ahead and']],
  ['merger', '', null], ['', 'Text.', null], ['~', 'Text.', null]
].forEach(([t, en, want]) => assert.deepStrictEqual(hits(t, en), want, t + ' / ' + en));
let total = 0, miss = 0;
const words = [];
const dir = path.join(__dirname, '..', 'data', 'news');
fs.readdirSync(dir).filter(f => /^20.*\.json$/.test(f)).forEach(f => {
  JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).vocabulary.forEach(v => {
    total++;
    words.push(v);
    if (!T.Quiz.locate(v.term, v.example.en)) miss++;
  });
});
assert(miss / total < 0.02, '時事の例文で空所を作れない語が多い: ' + miss + '/' + total);
ok('例文の中の変化形や離れた語句も空所にできる（時事 ' + total + ' 語のうち、できないのは ' + miss + ' 語）');

/* 4択 */
const E = (term, pos, ja) => ({ term, pos, ja });
const book = [E('steady', '形', '安定した'), E('forecast', '名・動', '予測、見通し／予測する'), E('outlook', '名', '見通し'),
  E('tenant', '名', '借り手'), E('lease', '名', '賃貸借契約'), E('delay', '名', '遅れ（遅延）'), E('projection', '名', '予測値')];
for (let i = 0; i < 50; i++) {
  const c = T.Quiz.choices(book[1], book);
  assert.strictEqual(c.length, 4);
  assert.deepStrictEqual(Array.from(c).filter(x => x.ok).map(x => x.ja), [book[1].ja]);
  assert.deepStrictEqual(Array.from(c, x => x.ja).sort(), [book[1].ja, '借り手', '賃貸借契約', '遅れ（遅延）'].sort(),
    '意味の重なる語は避け、同じ品詞を優先する');
}
assert.strictEqual(T.Quiz.choices(book[0], book.slice(0, 3)), null, '3つそろわない');
assert.strictEqual(T.Quiz.choices(E('x', '名', ''), book), null, '訳が無い');
words.slice(0, 200).forEach(w => {
  const c = T.Quiz.choices(w, words);
  assert(c && c.length === 4 && new Set(Array.from(c, x => x.ja)).size === 4, w.term);
});
assert.strictEqual(T.Quiz.plainJa('（契約などを）与えた、発注した（原形 award）'), '（契約などを）与えた、発注した');
assert.strictEqual(T.Quiz.plainJa('〜する予定で（be due to do）'), '〜する予定で');
assert.strictEqual(T.Quiz.plainJa('（make up）'), '（make up）', '何も残らなければそのまま');
ok('4択は、意味の重ならない同じ品詞の語から選択肢を作る');

/* 苦手・期日前の復習 */
let g = V.grade({ box: 3, due: day(3) }, 'ok');
assert.deepStrictEqual([g.box, g.days, g.due], [3, 3, day(3)], '期日前の「できた」では進めない');
g = V.grade({ box: 5, due: day(3) }, 'soso');
assert.deepStrictEqual([g.box, g.days, g.due], [4, 3, day(3)], '期日前の「あやしい」で先へ延ばさない');
g = V.grade({ box: 5, due: day(12) }, 'soso');
assert.deepStrictEqual([g.box, g.days, g.due], [4, 8, day(8)]);
assert.strictEqual(V.grade({ box: 3, due: day(3) }, 'ng').box, 0);
assert.strictEqual(V.grade({ box: 3, due: day(0) }, 'ok').box, 4, '期日の当日は進む');
put([{ term: 'a', miss: 2, box: 3 }, { term: 'b', miss: 5, box: 0 }, { term: 'c', miss: 1 }, { term: 'd', miss: 9, box: 4 }, { term: 'e' }]);
assert.deepStrictEqual(Array.from(V.weak(), e => e.term), ['b', 'a']);
ok('苦手な語を、忘れた回数の多い順に選ぶ。期日前の語は「できた」でも進めない');

/* まとめて登録 */
put([{ term: 'Lease', box: 3 }, { term: 'gone', deleted: true }]);
assert.deepStrictEqual(Array.from(V.addAll([{ term: 'lease' }, { term: 'gone', ja: '復活' }, { term: 'x', pos: 'n' }, { term: 'X' }, { term: ' ' }, null])), ['gone', 'x']);
assert.deepStrictEqual(Array.from(V.raw(), e => e.term).sort(), ['Lease', 'gone', 'x']);
assert.deepStrictEqual([get('Lease').box, get('gone').ja, get('x').pos], [3, '復活', '名']);
assert.strictEqual(V.add({ term: 'x' }), false);
V.merge([{ term: 'y', miss: 4 }]);
assert.strictEqual(get('y').miss, 4, '持ち出しで忘れた回数も運ぶ');
ok('まとめて登録は、もうある語の記録に触れない');

/* 出典 */
const from = (src, srcTitle) => { const s = T.sourceOf({ src, srcTitle }); return [s.label, s.href]; };
assert.deepStrictEqual(from('2026-12-26-0535', '米ニューエラ'), ['News', 'news.html?id=2026-12-26-0535']);
assert.deepStrictEqual(from('2026-12-13-0408-2', 'Part 3 会議室'), ['Part 3', 'part3.html?id=2026-12-13-0408-2']);
assert.deepStrictEqual(from('2026-12-13-0408', 'Part 5 '), ['Part 5', 'part5.html?id=2026-12-13-0408']);
assert.deepStrictEqual(from('', ''), ['その他', '']);
assert.deepStrictEqual(from('javascript:x', 'y'), ['その他', '']);
ok('出典から、元の教材のページが決まる');

/* 例文の補い */
const P = T.Examples.pick;
const plainEx = x => x && [x.en, x.ja];
const news = {
  summary: { paragraphs: [{ sentences: [{ en: 'They signed a lease.', ja: '結んだ。' }, { en: 'Costs were soaring.', ja: '急騰。' }] }] },
  vocabulary: [{ term: 'lease', example: { en: 'The lease ends in May.', ja: '5月。' } }],
  glossary: { signed: { lemma: 'sign' } }, questions: [{ prompt: 'What does the tenant want to do?', choices: [] }]
};
assert.deepStrictEqual(plainEx(P('lease', news)), ['The lease ends in May.', '5月。'], '語彙の例文を優先');
assert.deepStrictEqual(plainEx(P('sign', news)), ['They signed a lease.', '結んだ。'], '語注の原形から');
assert.deepStrictEqual(plainEx(P('soar', news)), ['Costs were soaring.', '急騰。'], '語注に無い変化形');
assert.deepStrictEqual(plainEx(P('tenant', news)), ['What does the tenant want to do?', ''], '設問文');
assert.strictEqual(P('merger', news), null);
assert.strictEqual(P('ship', { lines: [{ en: 'Our ship is much later than we had expected.' }, { en: 'The ship left port on Monday.' }, { en: 'A ship?' }] }).en,
  'The ship left port on Monday.', '短い文を選ぶ。短すぎる文は後回し');
const ab = (text, ja) => [{ key: 'A', text, ja }, { key: 'B', text: 'wrong' }];
assert.deepStrictEqual(plainEx(P('budget', { questions: [{ prompt: 'She ------- the budget.', ja: '承認した。', answer: 'A', choices: ab('approved') }] })),
  ['She approved the budget.', '承認した。'], 'Part 5');
const p6 = { paragraphs: [{ sentences: [{ en: 'Reports ------- monthly.', ja: '毎月。', q: 1 }, { en: '-------', q: 2 }] }],
  questions: [{ answer: 'A', choices: ab('are due') }, { answer: 'A', choices: ab('Contact the office.', '連絡を。') }] };
assert.deepStrictEqual(plainEx(P('report', p6)), ['Reports are due monthly.', '毎月。'], 'Part 6');
assert.deepStrictEqual(plainEx(P('office', p6)), ['Contact the office.', '連絡を。'], 'Part 6 の一文挿入');
assert.deepStrictEqual(plainEx(P('room', { docs: [{ paragraphs: [{ sentences: [{ en: 'The room is new.', ja: '新しい。' }] }] }] })), ['The room is new.', '新しい。'], 'Part 7');
assert.deepStrictEqual(plainEx(P('quote', { lines: [{ en: 'Two quotes arrived.', ja: '届いた。' }] })), ['Two quotes arrived.', '届いた。'], 'Part 3・4');

put([{ term: 'sign', box: 3, due: day(2), example: null, updatedAt: 'u1' }, { term: 'has', example: { en: 'Old.' } }, { term: 'del', deleted: true }]);
const nu = { en: 'New.', ja: '' };
assert.deepStrictEqual(Array.from(V.setExamples({ sign: nu, has: nu, del: nu })), ['sign']);
assert.deepStrictEqual([get('sign').box, get('sign').updatedAt, get('sign').example.en, get('has').example.en], [3, 'u1', 'New.', 'Old.']);
assert(V.raw()[2].deleted && !V.raw()[2].example);
/* 語注にある語は、ほぼすべて元の教材から例文が見つかる */
let have = 0, none = 0;
['news', 'part3', 'part4', 'part5', 'part6', 'part7'].forEach(k => {
  const d = path.join(__dirname, '..', 'data', k);
  fs.readdirSync(d).filter(f => /^20.*\.json$/.test(f)).forEach(f => {
    const set = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
    Object.keys(set.glossary || {}).forEach(x => { P(set.glossary[x].lemma || x, set) ? have++ : none++; });
  });
});
assert(none / (have + none) < 0.05, '例文の見つからない語が多い: ' + none + '/' + (have + none));
ok('例文の無い語に、元の教材から例文を補える（語注 ' + (have + none) + ' 語のうち、見つからないのは ' + none + ' 語）');

/* 学習カレンダー（連続日数の元になる日の一覧と、最長の連続） */
const setDays = d => { store['toeic.days'] = JSON.stringify(d); };
setDays([]);
assert.strictEqual(T.Log.bestStreak(), 0);
setDays(['2026-03-01', '2026-02-27', '2026-02-28', '2026-02-28', 'x', '2025-12-31', '2026-01-01']);
assert.strictEqual(T.Log.days().join(), '2025-12-31,2026-01-01,2026-02-27,2026-02-28,2026-03-01');
assert.strictEqual(T.Log.bestStreak(), 3, '月をまたいでも続きとして数える');
setDays([day(-5), day(-1), day(0)]);
assert.strictEqual(T.Log.bestStreak(), 2);
assert.strictEqual(T.Log.streak(), 2);
ok('学習した日の一覧と最長の連続日数');

console.log('\nすべて通りました');
