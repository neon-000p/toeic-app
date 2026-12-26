/* 語彙帳（core.js の Vocab・例文の選び方）を確かめる。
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

console.log('\nすべて通りました');
