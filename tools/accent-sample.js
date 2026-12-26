#!/usr/bin/env node
/* アクセント（英・豪など）の試聴用。教材には何も書かない。
     node tools/accent-sample.js list           … 英語の声の一覧を samples/accent/voices.json に
     node tools/accent-sample.js make plan.json … 並びのとおりに samples/accent/*.mp3 を作る
   plan は { text, items: [{ name, voice, lang }] }。 */
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./tts-lib');
const OUT = path.resolve('samples/accent');

async function list() {
  const all = [];
  let token = '';
  do {
    const q = new URLSearchParams({ page_size: '100' });
    ['en-US', 'en-GB', 'en-AU', 'en-CA'].forEach((l) => q.append('language_code', l));
    if (token) q.set('page_token', token);
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/voices?' + q,
      { headers: { 'x-goog-api-key': lib.KEY } });
    const t = await r.text();
    if (!r.ok) throw new Error(`${r.status}: ${t.slice(0, 600)}`);
    const j = JSON.parse(t);
    all.push(...(j.voices || []));
    token = j.next_page_token || j.nextPageToken || '';
  } while (token && all.length < 5000);
  fs.writeFileSync(path.join(OUT, 'voices.json'), JSON.stringify(all, null, 1));
  const n = {};
  all.forEach((v) => {
    const k = `${v.language_code || v.languageCode} / ${v.accent}`;
    n[k] = (n[k] || 0) + 1;
  });
  console.log(all.length, n);
}

async function make(file) {
  const plan = JSON.parse(fs.readFileSync(file, 'utf8'));
  let bad = 0;
  for (const it of plan.items) {
    try {
      const cfg = { voiceConfig: { voice: it.voice } };
      if (it.lang) cfg.languageCode = it.lang;
      const pcm = await lib.tts({
        text: lib.speechText(plan.text),
        style: 'clear, at a steady pace, as a news reader would'
      }, cfg);
      const r = lib.writeAudio(OUT, it.name, [pcm], 64);
      console.log(`${it.name}: ${r.name} ${(pcm.length / 48000).toFixed(1)}秒`);
    } catch (e) { bad++; console.log(`${it.name}: 失敗 ${e.message}`); }
  }
  if (bad) process.exitCode = 1;
}

fs.mkdirSync(OUT, { recursive: true });
const [mode, file] = process.argv.slice(2);
(mode === 'make' ? make(file) : list()).catch((e) => { console.error(e.message); process.exit(1); });
