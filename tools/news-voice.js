/* 時事英語の読み手を決める。
   TOEIC のリスニングには米・英・豪・加の発音が出るので、教材ごとに国を替える。
   読み手は国ごとに女性1人。1つの教材の中では替えない。

   声の ID は Gemini の声の一覧（GET /v1beta/voices）から選んだもの。
   lang が空の Leda は、国を替える前から使っている米国の声。 */

'use strict';

const VOICES = [
  { accent: 'en-US', voice: 'Leda', lang: '' },
  { accent: 'en-GB', voice: 'en-gb-podcaster-3', lang: 'en-GB' },
  { accent: 'en-AU', voice: 'en-au-podcaster-4', lang: 'en-AU' },
  { accent: 'en-CA', voice: 'en-ca-storyteller-2', lang: 'en-CA' }
];

/* prev … 1つ前の教材の audio（無ければ null）。
   返すのは使う声の候補。先頭（前の教材の次の国）を使い、使えなければ次へ進む。
   順番の控えを別に持たず前の教材から決めるので、やり直しても結果が変わらない。
   accent が無い教材は国を替える前のもので、米国の声。 */
function candidates(prev) {
  const forced = process.env.NEWS_TTS_VOICE;
  if (forced) return [VOICES.find((v) => v.voice === forced) || { accent: 'en-US', voice: forced, lang: '' }];
  const at = prev ? Math.max(0, VOICES.findIndex((v) => v.accent === prev.accent)) : -1;
  return VOICES.map((_, k) => VOICES[(at + 1 + k) % VOICES.length]);
}

module.exports = { VOICES, candidates };
