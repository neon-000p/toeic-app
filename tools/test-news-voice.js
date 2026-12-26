#!/usr/bin/env node
/* 時事英語の読み手の順番と、作る側の動きを確かめる。本物の API は呼ばない。
   写しを OS の一時フォルダに作って動かす（data/ には触らない）。
     node tools/test-news-voice.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { VOICES, candidates } = require('./news-voice');
delete process.env.NEWS_TTS_VOICE;

const seq = [];
for (let i = 0, prev = { voice: 'Leda' }; i < 5; i++) {
  prev = candidates(prev)[0];
  seq.push(prev.accent.slice(3));
}
assert.deepStrictEqual(seq, ['GB', 'AU', 'CA', 'US', 'GB']);
assert.strictEqual(candidates(null)[0].accent, 'en-US');
console.log('ok 1 米→英→豪→加の順に替わる（accent の無い教材は米国とみなす）');

process.env.NEWS_TTS_VOICE = 'Leda';
assert.deepStrictEqual(candidates({ accent: 'en-US' }), [VOICES[0]]);
delete process.env.NEWS_TTS_VOICE;
console.log('ok 2 NEWS_TTS_VOICE で1人に固定できる');

/* make-news-audio.js を写しの上で動かす。API は偽物に差し替え、
   豪州の声だけ「2文目で 404」にして、次の国で頭から作り直すかを見る */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'news-voice-'));
const news = path.join(tmp, 'data', 'news');
fs.mkdirSync(path.join(tmp, 'tools'));
fs.mkdirSync(path.join(news, 'audio', 'x'), { recursive: true });
['make-news-audio.js', 'news-voice.js', 'tts-lib.js'].forEach((f) =>
  fs.copyFileSync(path.join(__dirname, f), path.join(tmp, 'tools', f)));

function pack(id, audio) {
  const paragraphs = [{ sentences: [{ en: 'One.' }, { en: 'Two.' }] }, { sentences: [{ en: 'Three.' }] }];
  fs.writeFileSync(path.join(news, id + '.json'), JSON.stringify({ id, summary: { paragraphs }, audio }));
}
pack('2026-01-01-0535', { voice: 'Leda', lines: ['audio/x/00.mp3', 'b', 'c'] });
fs.writeFileSync(path.join(news, 'audio', 'x', '00.mp3'), '');
['2026-01-01-1635', '2026-01-02-0535', '2026-01-02-1635'].forEach((id) => pack(id));

const calls = path.join(tmp, 'calls.txt');
fs.writeFileSync(path.join(tmp, 'fake.js'), `
  const fs = require('fs');
  let au = 0;
  global.fetch = async (url, opt) => {
    const c = JSON.parse(opt.body).generationConfig.speechConfig;
    const v = c.voiceConfig.voice || c.voiceConfig.prebuiltVoiceConfig.voiceName;
    fs.appendFileSync(${JSON.stringify(calls)}, v + ' ' + (c.languageCode || '-') + '\\n');
    if (/^en-au/.test(v) && ++au === 2) {
      return { ok: false, status: 404, text: async () => '{"error":{"message":"voice not found"}}' };
    }
    const data = Buffer.alloc(48000, 1).toString('base64');
    const body = { candidates: [{ content: { parts: [{ inlineData: { data } }] } }] };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };`);

const r = spawnSync(process.execPath,
  ['-r', path.join(tmp, 'fake.js'), path.join(tmp, 'tools', 'make-news-audio.js'), '--all'],
  { encoding: 'utf8', env: Object.assign({}, process.env, { GEMINI_API_KEY: 'test', TTS_GAP_MS: '1' }) });
assert.strictEqual(r.status, 0, r.stdout + r.stderr);

const got = fs.readdirSync(news).filter((f) => f.endsWith('.json')).sort()
  .map((f) => JSON.parse(fs.readFileSync(path.join(news, f), 'utf8')).audio);
assert.deepStrictEqual(got.map((a) => a.accent), [undefined, 'en-GB', 'en-CA', 'en-US']);
got.slice(1).forEach((a) => assert.strictEqual(a.lines.length, 3));
const three = (s) => [s, s, s];
assert.deepStrictEqual(fs.readFileSync(calls, 'utf8').trim().split('\n'), [].concat(
  three('en-gb-podcaster-3 en-GB'),
  ['en-au-podcaster-4 en-AU', 'en-au-podcaster-4 en-AU'],
  three('en-ca-storyteller-2 en-CA'),
  three('Leda -')));
console.log('ok 3 音声のある教材は触らず、使えない声なら次の国で頭から作り直す');
