#!/usr/bin/env node
/* 語が何本の教材に出てくるかを数えて data/words.json に書く。
   語彙ステップと語彙帳の「25本に登場」の印に使う。

   使い方:
     node tools/word-freq.js            書き出す
     node tools/word-freq.js --check    書かずに、中身が古くないかだけ確かめる

   決めごと:
     数えるのは語彙（vocabulary）と語注（glossary）にある語。1本の中で何度出ても1と数える。
     変化形は語注の lemma で原形にそろえる。
     MIN 本に満たない語は書かない（ファイルを小さく保つため）。

   毎日の Actions（音声を作る）が教材の片づけのあとに走らせるので、手で動かす必要はない。
   日時は書かない。中身が同じなら差分が出ず、余計なコミットが増えない。 */

'use strict';

const fs = require('fs');
const path = require('path');

const DATA = path.resolve(__dirname, '..', 'data');
const OUT = path.join(DATA, 'words.json');
const KINDS = ['news', 'part3', 'part4', 'part5', 'part6', 'part7'];
const MIN = 3;

const key = (s) => String(s || '').trim().toLowerCase();

function wordsOf(set) {
  const g = set.glossary || {};
  const base = (term) => key((g[key(term)] && g[key(term)].lemma) || term);
  const out = new Set(Object.keys(g).map((k) => key(g[k].lemma || k)));
  (set.vocabulary || []).forEach((v) => out.add(base(v.term)));
  out.delete('');
  return out;
}

const count = new Map();
let sets = 0;
KINDS.forEach((kind) => {
  const dir = path.join(DATA, kind);
  const index = path.join(dir, 'index.json');
  if (!fs.existsSync(index)) return;
  (JSON.parse(fs.readFileSync(index, 'utf8')).items || []).forEach((it) => {
    const p = path.join(dir, it.file || it.id + '.json');
    let set;
    try { set = JSON.parse(fs.readFileSync(p, 'utf8')); }
    catch (e) { console.log(`読めないのでとばします: ${kind}/${path.basename(p)}`); return; }
    sets++;
    wordsOf(set).forEach((w) => count.set(w, (count.get(w) || 0) + 1));
  });
});

const list = [...count].filter((x) => x[1] >= MIN)
  .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
const text = JSON.stringify({ words: Object.fromEntries(list) }, null, 0).replace(/,"/g, ',\n"') + '\n';

if (process.argv.includes('--check')) {
  const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (now !== text) { console.log('data/words.json が古くなっています。node tools/word-freq.js で作り直せます'); process.exit(1); }
  console.log('ok: data/words.json は最新です');
} else {
  fs.writeFileSync(OUT, text);
  console.log(`${sets} 本の教材から、${MIN} 本以上に出てくる ${list.length} 語を書きました`);
}
