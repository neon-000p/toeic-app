/* TOEIC 学習アプリ 共通コア
   時事英語 / Part 3〜7 で共有する。設定・語彙帳・学習ログ・読み上げ。
   ES モジュールにしない（file:// で開けなくなるため）。同一オリジンなので
   localStorage は news.html / part3.html / index.html で自動的に共有される。 */
(function (global) {
  'use strict';

  var NS = 'toeic.';
  /* 端末間で同期するキー（下の「端末間の同期」を参照）。API キーやキャッシュは入れない。
     増やすときは Firestore のルール（README）の key の一覧も直す */
  var SYNC_KEYS = ['settings', 'vocab', 'progress', 'days'];

  /* ---------- localStorage（失敗しても落ちない） ---------- */
  function read(key, fallback) {
    try {
      var v = localStorage.getItem(NS + key);
      return v == null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(NS + key, JSON.stringify(value)); }
    catch (e) { return false; }
    /* 端末間で同期するキーなら、送る印を付ける（Sync は下で定義） */
    if (SYNC_KEYS.indexOf(key) !== -1) Sync.touch(key);
    return true;
  }

  /* ---------- 設定 ---------- */
  var SETTINGS_DEFAULT = { voiceURI: '', rate: 1, showJa: false, vocabJa: true, reviewSize: 20, reviewMode: 'en' };
  var Settings = {
    all: function () {
      var s = read('settings', {}) || {};
      var out = {};
      for (var k in SETTINGS_DEFAULT) out[k] = SETTINGS_DEFAULT[k];
      /* 既定値に無いキーも保存されていれば返す。
         以前は SETTINGS_DEFAULT にある分しか返さず、新しく足した設定が
         保存しても読み出せない状態になっていた。 */
      for (var k2 in s) if (s[k2] !== undefined) out[k2] = s[k2];
      return out;
    },
    get: function (k) { return Settings.all()[k]; },
    set: function (k, v) { var s = Settings.all(); s[k] = v; write('settings', s); }
  };

  /* ---------- 配色と明るさ ----------
     settings に入れるので、ログインしていればほかの端末でも同じ見た目になる。
     各ページの <head> にも同じ処理の短い版があり、描く前に当てている（ちらつかないように）。
     配色を足すときは、style.css の色・ここ・<head> の短い版（正規表現）の3か所を直す。
     既定は藍。まだ選んでいない人（palette が空）は藍で表示する。style.css の :root の色は
     青緑のままなので、青緑だけは data-palette を付けない。既定を変えるときは <head> の短い版も直す。 */
  var DEFAULT_PALETTE = 'indigo';
  var PALETTES = [
    { id: 'indigo', name: '藍', light: '#2d5bb5', dark: '#5f8fe0' },
    { id: 'teal', name: '青緑', light: '#0f766e', dark: '#43b3a6' },
    /* id の violet は以前の名残（藤）。保存済みの設定を生かすため変えない */
    { id: 'violet', name: '撫子', light: '#ad3b7c', dark: '#d673ab' },
    { id: 'sepia', name: '生成り', light: '#8b5a2b', dark: '#d9a46c' },
    { id: 'graphite', name: '墨', light: '#34393f', dark: '#d6d9de' }
  ];
  var MODES = [{ id: 'auto', name: '自動' }, { id: 'light', name: 'ライト' }, { id: 'dark', name: 'ダーク' }];
  var Theme = {
    palettes: PALETTES, modes: MODES, defaultPalette: DEFAULT_PALETTE,
    apply: function () {
      if (typeof document === 'undefined' || !document.documentElement) return;
      var d = document.documentElement, p = Settings.get('palette'), m = Settings.get('mode');
      if (!PALETTES.some(function (x) { return x.id === p; })) p = DEFAULT_PALETTE;
      if (p !== 'teal') d.setAttribute('data-palette', p); else d.removeAttribute('data-palette');
      if (m === 'light' || m === 'dark') d.setAttribute('data-theme', m); else d.removeAttribute('data-theme');
    }
  };

  /* ---------- 品詞の表記 ----------
     時事の語彙ステップと同じ「名／動／形／副／熟」にそろえる。
     語注（glossary）には n / v / adj や「コロケーション」で書かれたものも
     残っているので、表示と語彙帳への登録の前にここを通す。
     複数品詞は「名・動」。知らない書き方はそのまま返す。 */
  var POS_JA = {
    n: '名', noun: '名', '名詞': '名',
    v: '動', verb: '動', '動詞': '動',
    adj: '形', a: '形', adjective: '形', '形容詞': '形',
    adv: '副', adverb: '副', '副詞': '副',
    prep: '前', preposition: '前', '前置詞': '前',
    conj: '接', conjunction: '接', '接続詞': '接',
    pron: '代', pronoun: '代', '代名詞': '代',
    phr: '熟', phrase: '熟', idiom: '熟', phrasal: '熟',
    '熟語': '熟', '句': '熟', 'コロケーション': '熟', collocation: '熟'
  };
  function posJa(pos) {
    var s = String(pos || '').trim();
    if (!s) return '';
    var seen = {}, out = [];
    s.split(/\s*[・\/／,、]\s*/).forEach(function (p) {
      var k = p.replace(/\.$/, '');
      var j = POS_JA[k.toLowerCase()] || POS_JA[k] || k;
      if (j && !seen[j]) { seen[j] = 1; out.push(j); }
    });
    return out.join('・');
  }

  /* ---------- 語注の例文 ----------
     時事の語彙は教材に例文を持つが、Part 3〜7 の語注には無い。
     そこで本文のうち、その語が出てくる最初の文を例文にする。
     keys は語注のキー（本文の表層形）と原形。先に書いたほうを優先する。
     sents は [{ en, ja }]。語の区切りで照合し、部分一致（rate と rater など）は拾わない。 */
  function exampleFor(keys, sents) {
    function norm(s) { return String(s || '').replace(/[‘’]/g, "'"); }
    var list = (sents || []).filter(function (s) { return s && s.en; });
    for (var i = 0; i < keys.length; i++) {
      var k = norm(keys[i]).trim();
      if (!k) continue;
      var re = new RegExp('(^|[^A-Za-z\'-])' +
        k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') +
        '(?![A-Za-z])', 'i');
      for (var j = 0; j < list.length; j++) {
        if (re.test(norm(list[j].en))) return { en: list[j].en, ja: list[j].ja || '' };
      }
    }
    return null;
  }

  /* ---------- タップした語の例文 ----------
     語をタップして登録するときは、その語があった文を例文にする。
     1. ctx（タップした場所の文面）に入っている教材の文。和訳も付く
     2. 教材の文に無ければ、ctx から1文を切り出す（設問文や英訳した背景など。和訳は無い）
     3. どちらも使えなければ（選択肢の語句だけ・空所のある文など）、教材で最初に出てくる文
     keys は照合に使う語（本文の形と原形）。 */
  function contextExample(keys, ctx, sents) {
    function flat(x) { return String(x || '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim(); }
    var c = flat(ctx);
    return exampleFor(keys, (sents || []).filter(function (s) { return s && s.en && c.indexOf(flat(s.en)) >= 0; })) ||
      exampleFor(keys, sentencesIn(ctx)) ||
      exampleFor(keys, sents);
  }
  /* 文面を英文ごとに分ける。例文に向かないもの（日本語混じり・空所・語句だけ）は落とす */
  function sentencesIn(text) {
    var parts = String(text || '').replace(/[▶🔊☆★]/gu, ' ').replace(/\s+/g, ' ').trim()
      .replace(/([.!?]["”’)]?) (?=["“‘(]?[A-Z])/g, '$1\n').split('\n');
    var out = [], buf = '';
    parts.forEach(function (x) {
      buf = buf ? buf + ' ' + x : x;
      if (/(^|[ (])(Mr|Mrs|Ms|Dr|St|No|vs|Inc|Co|Corp|Ltd|([A-Z]\.)*[A-Z])\.$/.test(buf)) return;   // 略語の点では切らない
      out.push(buf); buf = '';
    });
    if (buf) out.push(buf);
    return out.filter(function (x) {
      return /[.!?]["”’)]?$/.test(x) && x.split(' ').length >= 4 &&
        !/[\u3040-\u30ff\u4e00-\u9fff]|_{2,}|[([]\d+[)\]]/.test(x);
    }).map(function (x) { return { en: x, ja: '' }; });
  }

  /* ---------- 語彙帳 ---------- */
  /* 1件 = { term, pos, ja, gloss, example, src, srcTitle, addedAt, updatedAt, box }
     box は間隔反復の段階（0=未学習）。due は次に復習する日（一度も復習していなければ空）。
     miss は「忘れた」を押した回数。
     消した語は配列から抜かず { term, deleted: true, updatedAt } を残す（墓標）。
     抜いてしまうと、別の端末と同期したときに消した語が戻ってくるため。
     all() などの外向きの窓口は墓標を見せない。 */
  function nowIso() { return new Date().toISOString(); }
  /* 今日から、日付（YYYY-MM-DD）までの日数 */
  function daysUntil(day) {
    var a = day.split('-'), n = new Date();
    return Math.round((Date.UTC(+a[0], a[1] - 1, +a[2]) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
  }

  /* 間隔反復。できた回数が増えるほど次に会うまでを延ばす（段階1〜6の日数） */
  var REVIEW_DAYS = [1, 2, 4, 8, 16, 32];
  var Vocab = {
    MAX_BOX: REVIEW_DAYS.length,
    /* 同期で置ける大きさ（Firestore のルールの 800,000 字）に対する割合。1語はおよそ370字 */
    fill: function () { return JSON.stringify(Vocab.raw()).length / 800000; },
    /* 墓標を含む生の配列。同期と内部の書き換えだけが使う */
    raw: function () { var v = read('vocab', []); return Array.isArray(v) ? v : []; },
    all: function () { return Vocab.raw().filter(function (e) { return e && !e.deleted; }); },
    key: function (term) { return String(term || '').trim().toLowerCase(); },
    has: function (term) {
      var k = Vocab.key(term);
      return Vocab.all().some(function (e) { return Vocab.key(e.term) === k; });
    },
    add: function (entry) { return Vocab.addAll([entry]).length > 0; },
    /* まとめて登録する。もうある語は飛ばし、足した見出しを返す */
    addAll: function (entries) {
      var have = {}, fresh = {}, added = [], t = nowIso();
      Vocab.all().forEach(function (e) { have[Vocab.key(e.term)] = 1; });
      (entries || []).forEach(function (entry) {
        var k = Vocab.key(entry && entry.term);
        if (!k || have[k]) return;
        have[k] = fresh[k] = 1;
        added.push({
          term: entry.term, pos: posJa(entry.pos), ja: entry.ja || '',
          gloss: entry.gloss || '', example: entry.example || null,
          src: entry.src || '', srcTitle: entry.srcTitle || '',
          addedAt: t, updatedAt: t, box: 0
        });
      });
      if (added.length) {
        write('vocab', Vocab.raw().filter(function (e) { return !fresh[Vocab.key(e.term)]; }).concat(added));  // 墓標は置き換える
      }
      return added.map(function (e) { return e.term; });
    },
    /* 消した1件を返す（restore に渡すと、復習の記録ごと元に戻る）。無ければ null */
    remove: function (term) {
      var k = Vocab.key(term), t = nowIso(), hit = null;
      var list = Vocab.raw().map(function (e) {
        if (Vocab.key(e.term) !== k || e.deleted) return e;
        hit = e;
        return { term: e.term, deleted: true, addedAt: e.addedAt || '', updatedAt: t };
      });
      if (hit) write('vocab', list);
      return hit;
    },
    /* remove の取り消し。更新時刻を進めるので、消したことが先に同期されていても勝つ */
    restore: function (entry) {
      var k = Vocab.key(entry && entry.term);
      if (!k) return false;
      var e = {};
      for (var p in entry) e[p] = entry[p];
      e.updatedAt = nowIso();
      write('vocab', Vocab.raw().filter(function (x) { return Vocab.key(x.term) !== k; }).concat([e]));
      return true;
    },
    /* 例文の無い語に例文を入れる。found は { 語のキー: 例文 }。入れた見出しを返す。
       updatedAt は進めない。進めると、別の端末で先に済ませた復習がまだ届いていないとき、
       こちらの古い段階のほうが新しいと見なされて、その復習が消えてしまう。
       同じ時刻どうしの突き合わせ（Merge の pick）では例文のあるほうが残るので、例文はほかの端末にも届く */
    setExamples: function (found) {
      var done = [], list = Vocab.raw();
      list.forEach(function (e) {
        var ex = !e.deleted && !(e.example && e.example.en) && found[Vocab.key(e.term)];
        if (ex) { e.example = ex; done.push(e.term); }
      });
      if (done.length) write('vocab', list);
      return done;
    },
    /* 今日復習する語。期限を過ぎているものから順に、一度も復習していない語はそのあと（登録順） */
    due: function () {
      var today = todayKey();
      return Vocab.all().filter(function (e) { return !e.due || e.due <= today; }).sort(function (a, b) {
        var x = a.due || '9999', y = b.due || '9999';
        if (x === y) { x = String(a.addedAt || ''); y = String(b.addedAt || ''); }
        return x < y ? -1 : x > y ? 1 : 0;
      });
    },
    /* 復習の結果から、次の段階と日数を決める。
         ok   できた   … 1段階進める
         soso あやしい … 1段階だけ戻す
         ng   忘れた   … 最初から。days が 0 なので、この回のうちにもう一度出す
       まだ期日が来ていない語（苦手な語だけの復習で出る）は、「できた」でも段階と期日を変えない。
       間をあけずに解けても、覚えた証拠にはならないため */
    grade: function (entry, how) {
      var box = Math.max(0, Math.min((entry && entry.box) || 0, REVIEW_DAYS.length));
      var early = entry && entry.due && entry.due > todayKey() ? entry.due : '';
      if (early && how === 'ok') return { box: box, days: daysUntil(early), due: early };
      if (how === 'ok') box = Math.min(box + 1, REVIEW_DAYS.length);
      else if (how === 'soso') box = Math.max(box - 1, 0);
      else return { box: 0, days: 0, due: todayKey() };
      var days = box ? REVIEW_DAYS[box - 1] : 1;
      var d = new Date();
      d.setDate(d.getDate() + days);
      /* 期日前に「あやしい」としたのに、元の期日より先へ延びることがないように */
      if (early && early < todayKey(d)) return { box: box, days: daysUntil(early), due: early };
      return { box: box, days: days, due: todayKey(d) };
    },
    /* 苦手な語：「忘れた」が2回以上あり、まだ間隔が8日に届いていない。
       8日あけても思い出せるようになったら、苦手から外れる */
    isWeak: function (e) { return (e.miss || 0) >= 2 && (e.box || 0) < 4; },
    weak: function () {
      return Vocab.all().filter(Vocab.isWeak).sort(function (a, b) { return (b.miss || 0) - (a.miss || 0); });
    },
    /* 1件を部分更新する。復習結果（box と次回の期日）を書き戻すのに使う */
    update: function (term, patch) {
      var k = Vocab.key(term), list = Vocab.raw(), hit = false;
      list.forEach(function (e) {
        if (Vocab.key(e.term) === k && !e.deleted) {
          for (var p in patch) e[p] = patch[p];
          e.updatedAt = nowIso();
          hit = true;
        }
      });
      if (hit) write('vocab', list);
      return hit;
    },
    /* 読み込み（他端末からの取り込み）。同じ語は既存を残す */
    merge: function (incoming) {
      if (!Array.isArray(incoming)) return 0;
      var have = {}, added = 0;
      var list = Vocab.raw().filter(function (e) {
        if (e.deleted) return false;    // 消した語は貼り付けで戻せるよう、墓標を外す
        have[Vocab.key(e.term)] = 1;
        return true;
      });
      var tombs = Vocab.raw().filter(function (e) { return e.deleted; });
      incoming.forEach(function (e) {
        if (!e || !e.term || e.deleted) return;
        var k = Vocab.key(e.term);
        if (have[k]) return;
        have[k] = 1; added++;
        list.push({
          term: e.term, pos: posJa(e.pos), ja: e.ja || '', gloss: e.gloss || '',
          example: e.example || null, src: e.src || '', srcTitle: e.srcTitle || '',
          addedAt: e.addedAt || nowIso(), updatedAt: nowIso(),
          box: e.box || 0, due: e.due || '', reviewedAt: e.reviewedAt || '', miss: e.miss || 0
        });
      });
      tombs.forEach(function (e) { if (!have[Vocab.key(e.term)]) list.push(e); });
      write('vocab', list);
      return added;
    },
    count: function () { return Vocab.all().length; }
  };

  /* ---------- 出典 ----------
     語彙帳の1件がどの教材から来たか。Part 3〜7 は id の形が時事と同じなので、
     srcTitle の頭の「Part 3 」で見分ける。{ kind, label, title, href }。教材が分からなければ href は空 */
  function sourceOf(entry) {
    var title = (entry && entry.srcTitle) || '', id = (entry && entry.src) || '';
    var m = title.match(/^Part ([3-7])(?: |$)/);
    var known = /^\d{4}-\d{2}-\d{2}/.test(id);
    var kind = m ? 'part' + m[1] : known ? 'news' : '';
    return {
      kind: kind,
      label: m ? 'Part ' + m[1] : kind ? 'News' : 'その他',
      title: title,
      href: kind && known ? kind + '.html?id=' + encodeURIComponent(id) : ''
    };
  }

  /* ---------- 例文の補い ----------
     以前は、本文の語をタップして登録すると例文が入らなかった。
     そういう語の例文を、登録した元の教材から探して入れる。 */
  var Examples = (function () {
    var BLANK = /-{4,}/, running = null;

    /* 教材の文を { body: 本文, rest: 本文に無かったときのための控え } で返す。中は [{ en, ja }]。
       空所は正解で埋める。教材の種類は持っている項目で見分ける */
    function sentsOf(set) {
      var out = [], body, qs = set.questions || [];
      function add(en, ja) { if (en) out.push({ en: en, ja: ja || '' }); }
      function answer(q) { return ((q && q.choices) || []).filter(function (c) { return c.key === q.answer; })[0] || null; }
      function paras(list) {
        (list || []).forEach(function (p) {
          (p.sentences || []).forEach(function (s) {
            var en = String(s.en || ''), c = s.q ? answer(qs[s.q - 1]) : null;
            if (!BLANK.test(en)) add(en, s.ja);
            else if (!c) return;
            else if (/^-{4,}$/.test(en.trim())) add(c.text, c.ja);   // Part 6 の一文挿入
            else add(en.replace(BLANK, c.text), s.ja);
          });
        });
      }
      paras(set.summary && set.summary.paragraphs);                  // 時事
      (set.lines || []).forEach(function (s) { add(s.en, s.ja); });  // Part 3・4
      paras(set.paragraphs);                                         // Part 6
      (set.docs || []).forEach(function (d) { paras(d.paragraphs); });   // Part 7
      qs.forEach(function (q) {                                      // Part 5
        var c = answer(q);
        if (c && BLANK.test(q.prompt || '')) add(q.prompt.replace(BLANK, c.text), q.ja);
      });
      body = out;
      out = [];
      (set.vocabulary || []).concat(set.keywords || []).forEach(function (v) {
        if (v && v.example) add(v.example.en, v.example.ja);
      });
      qs.forEach(function (q) {
        if (!BLANK.test(q.prompt || '')) out.push.apply(out, sentencesIn(q.prompt));
      });
      return { body: body, rest: out };
    }

    /* 語の例文を教材から選ぶ。無ければ null */
    function pick(term, set) {
      var k = Vocab.key(term), g = set.glossary || {}, sents = sentsOf(set);
      /* 本文に何度も出てくるなら、覚えやすいよう短い文を選ぶ。ただし5語に満たない文は手がかりが少ないので後回し */
      function best(test) {
        function cost(s) { return s.en.length + (s.en.split(' ').length < 5 ? 1000 : 0); }
        return sents.body.filter(test).sort(function (a, b) { return cost(a) - cost(b); })[0] || sents.rest.filter(test)[0];
      }
      var own = (set.vocabulary || []).concat(set.keywords || []).filter(function (v) {
        return v && Vocab.key(v.term) === k && v.example && v.example.en;
      })[0];
      if (own) return { en: own.example.en, ja: own.example.ja || '' };
      /* 原形で登録した語は、語注にある本文の形（signed など）でも探す */
      var keys = [term].concat(Object.keys(g).filter(function (x) { return Vocab.key(g[x].lemma) === k; }));
      return best(function (s) { return exampleFor(keys, [s]); }) || best(function (s) { return Quiz.locate(term, s.en); }) || null;
    }

    /* 例文の無い語をまとめて補い、入れた見出しの配列を返す（Promise）。
       探しても無かった語はこの端末に控えておき、開くたびに読みに行かない */
    function fill() {
      if (running) return running;
      var tried = read('exampleTried', {}) || {}, keep = {}, sets = {};
      function mark(e) { return Vocab.key(e.term) + '|' + e.src; }
      Vocab.all().forEach(function (e) {
        var s = sourceOf(e);
        if ((e.example && e.example.en) || !s.href) return;
        if (tried[mark(e)]) { keep[mark(e)] = 1; return; }
        var url = 'data/' + s.kind + '/' + encodeURIComponent(e.src) + '.json';
        (sets[url] = sets[url] || []).push(e);
      });
      var urls = Object.keys(sets), filled = [];

      function one(url) {
        return fetch(url).then(function (r) {
          if (r.status === 404) return {};          // 片づけられた教材
          if (!r.ok) throw new Error(String(r.status));
          return r.json();
        }).then(function (set) {
          var found = {};
          sets[url].forEach(function (e) {
            var ex = pick(e.term, set);
            if (ex) found[Vocab.key(e.term)] = ex; else keep[mark(e)] = 1;
          });
          filled = filled.concat(Vocab.setExamples(found));
        }).catch(function () {});                   // 通信の失敗は控えない。次に開いたときにまた試す
      }
      /* 一度に4本ずつ読む */
      function next() {
        var part = urls.splice(0, 4);
        return part.length ? Promise.all(part.map(one)).then(next) : null;
      }
      running = Promise.resolve(next()).then(function () {
        running = null;
        if (JSON.stringify(keep) !== JSON.stringify(tried)) write('exampleTried', keep);
        return filled;
      });
      return running;
    }
    return { fill: fill, pick: pick };
  })();

  /* ---------- 何本の教材に出てくる語か ----------
     data/words.json（tools/word-freq.js が作る）を初めて使うときに1度だけ読む。
     読めるまでは空の印を置いておき、届いたら埋める。読めなくてもほかには影響しない */
  var Freq = (function () {
    var words = null, loading = null;
    function text(term) {
      var n = get(term);
      return n ? n + '本に登場' : '';
    }
    function get(term) {
      var k = Vocab.key(term);
      return words && Object.prototype.hasOwnProperty.call(words, k) ? words[k] : 0;
    }
    function load() {
      if (!loading) {
        loading = fetch('data/words.json').then(function (r) { return r.ok ? r.json() : {}; }).then(function (j) {
          words = (j && j.words) || {};
          Array.prototype.forEach.call(document.querySelectorAll('.freq[data-freq]'), function (x) {
            x.textContent = text(x.dataset.freq);
          });
        }).catch(function () { words = {}; });
      }
      return loading;
    }
    function html(term) {
      load();
      return '<span class="freq" data-freq="' + esc(term) + '" title="この語が出てくる教材の数">' + text(term) + '</span>';
    }
    return { get: get, load: load, html: html, ready: function () { return !!words; } };
  })();

  /* ---------- 語彙帳の出題（穴埋め・4択） ---------- */
  var Quiz = (function () {
    /* 不規則に変わる語。先頭が原形。規則どおりの形（-s -ed -ing など）は forms が作る */
    var IRREGULAR = {};
    ('arise arose arisen|be am is are was were been being|bear bore borne|become became|begin began begun|' +
     'break broke broken|bring brought|build built|buy bought|catch caught|choose chose chosen|come came|' +
     'deal dealt|do does did done|draw drew drawn|drive drove driven|fall fell fallen|feel felt|find found|' +
     'forbid forbade forbidden|get got gotten|give gave given|go went gone|grow grew grown|have has had|' +
     'hold held|keep kept|know knew known|lay laid|lead led|leave left|lend lent|lose lost|make made|' +
     'mean meant|meet met|overcome overcame|oversee oversaw overseen|pay paid|rise rose risen|run ran|' +
     'say said|see saw seen|seek sought|sell sold|send sent|shrink shrank shrunk|speak spoke spoken|' +
     'spend spent|stand stood|strike struck|take took taken|teach taught|tell told|think thought|' +
     'throw threw thrown|undergo underwent undergone|undertake undertook undertaken|wear wore worn|win won|' +
     'withdraw withdrew withdrawn|write wrote written|wind wound|man men|woman women|person people|foot feet|' +
     'criterion criteria|half halves|shelf shelves').split('|').forEach(function (l) {
      var a = l.split(' ');
      IRREGULAR[a[0]] = a;
    });

    /* 1語の、文中でとりうる形を並べた正規表現 */
    function forms(word) {
      var w = word.toLowerCase(), out = [w].concat(IRREGULAR[w] || []);
      if (/^[a-z-]*[a-z]{2}$/.test(w)) {
        var cut = w.slice(0, -1), last = w.slice(-1);
        out.push(w + 's', w + 'es', w + 'd', w + 'ed', w + 'ing');
        if (last === 'e') out.push(cut + 'ing');
        if (/[^aeiou]y$/.test(w)) out.push(cut + 'ies', cut + 'ied');
        if (/[aeiou][bdglmnprt]$/.test(w)) out.push(w + last + 'ed', w + last + 'ing');
      }
      return '(?:' + out.sort(function (a, b) { return b.length - a.length; })
        .map(function (x) { return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')';
    }

    /* 目的語などが入る場所を表す語。語そのものは文に出ない */
    var SLOT = /^(~|[AB]|sb|sth|someone|something|oneself|one's|someone's)$/;

    /* 例文 en の中で、見出し term が（変化した形も含めて）出てくる範囲 [[始め, 終わり], …]。
       pick up のような語句は、間に3語まで挟まっていても拾う（pick the parcel up なら2か所）。
       見つからなければ null */
    function locate(term, en) {
      var text = String(en || '').replace(/[‘’]/g, "'");
      var ws = String(term || '').replace(/[‘’]/g, "'").replace(/\([^)]*\)/g, ' ')
        .replace(/[~〜…]|\.{3}/g, ' ~ ').trim().split(/\s+/).filter(Boolean);
      if (ws.length > 1 && /^(be|to)$/i.test(ws[0])) ws.shift();
      while (ws.length > 1 && /^(do|doing|-ing)$/i.test(ws[ws.length - 1])) ws.pop();

      var parts = [[]];
      ws.forEach(function (w) {
        if (SLOT.test(w)) parts.push([]); else parts[parts.length - 1].push(w);
      });
      parts = parts.filter(function (x) { return x.length; });
      if (!parts.length || !text) return null;

      /* 戻り読み（lookbehind）は古い Safari で構文エラーになるので、前の1字も一緒に取る */
      function search(ps) {
        var re = new RegExp('(^|[^A-Za-z])' + ps.map(function (x) {
          return '(' + x.map(forms).join('[ -]+') + ')';
        }).join("((?: [A-Za-z0-9$%,'-]+){0,3} )") + '(?![A-Za-z])', 'gi');
        var out = [], m;
        while ((m = re.exec(text))) {
          var at = m.index + m[1].length;
          for (var i = 2; i < m.length; i++) {
            if (i % 2 === 0) out.push([at, at + m[i].length]);
            at += m[i].length;
          }
        }
        return out.length ? out : null;
      }
      return search(parts) ||
        (parts.length === 1 && ws.length > 1 ? search([ws.slice(0, 1), ws.slice(1)]) : null);
    }

    /* 訳を意味ごとに分ける。（ ）の補足と 〜 は比べるときに邪魔なので落とす */
    function senses(ja) {
      return String(ja || '').replace(/[（(][^）)]*[）)]/g, '').split(/[、。，,；;／\/・]/)
        .map(function (x) { return x.replace(/[〜～~\s]/g, ''); }).filter(Boolean);
    }
    /* 問題として見せる訳。「（原形 award）」のように英語の入った補足は答えが分かるので落とす */
    function plainJa(ja) {
      var s = String(ja || '');
      return s.replace(/[（(][^）)]*[A-Za-z]{2}[^）)]*[）)]/g, '').trim() || s;
    }
    function kanjiPairs(ja) {
      var out = [], s = senses(ja).join(' ');
      for (var i = 0; i + 1 < s.length; i++) if (/^[\u4e00-\u9fff\u30a0-\u30ff]{2}$/.test(s.substr(i, 2))) out.push(s.substr(i, 2));
      return out;
    }

    function shuffle(a, rnd) {
      for (var i = a.length - 1; i > 0; i--) {
        var j = Math.floor(rnd() * (i + 1)), t = a[i];
        a[i] = a[j]; a[j] = t;
      }
      return a;
    }

    /* 4択の選択肢 [{ ja, ok }]。間違いの3つは語彙帳のほかの語の訳から取る。
       意味が重なる語は正解が2つになるので使わない。同じ品詞で、似た漢字を含まないものを優先する。
       3つそろわなければ null */
    function choices(entry, all, rnd) {
      rnd = rnd || Math.random;
      var mine = senses(entry && entry.ja);
      if (!mine.length) return null;
      var pos = posJa(entry.pos).split('・').filter(Boolean), pairs = kanjiPairs(entry.ja);

      function clash(a, b) {
        return a.some(function (x) { return b.some(function (y) { return x.indexOf(y) >= 0 || y.indexOf(x) >= 0; }); });
      }
      var pool = shuffle((all || []).filter(function (e) {
        return e && Vocab.key(e.term) !== Vocab.key(entry.term) && senses(e.ja).length && !clash(mine, senses(e.ja));
      }), rnd).map(function (e, i) {
        var same = posJa(e.pos).split('・').some(function (p) { return pos.indexOf(p) >= 0; });
        var near = kanjiPairs(e.ja).some(function (p) { return pairs.indexOf(p) >= 0; });
        return { ja: e.ja, rank: (near ? 2 : 0) + (same ? 0 : 1), i: i };
      }).sort(function (a, b) { return a.rank - b.rank || a.i - b.i; });

      var out = [];
      pool.forEach(function (x) {
        if (out.length < 3 && !out.some(function (y) { return clash(senses(y.ja), senses(x.ja)); })) out.push({ ja: x.ja, ok: false });
      });
      return out.length < 3 ? null : shuffle(out.concat([{ ja: entry.ja, ok: true }]), rnd);
    }

    return { locate: locate, choices: choices, plainJa: plainJa };
  })();

  /* ---------- 学習ログ ---------- */
  function todayKey(d) {
    d = d || new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  var Log = {
    todayKey: todayKey,
    /* 教材ごとの進捗 key 例 "news:2026-09-12" */
    progress: function (key) {
      var p = read('progress', {})[key];
      return p && !p.deleted ? p : null;
    },
    saveProgress: function (key, patch) {
      var all = read('progress', {});
      var cur = all[key] && !all[key].deleted ? all[key] : {};
      for (var k in patch) cur[k] = patch[k];
      cur.updatedAt = new Date().toISOString();
      all[key] = cur;
      write('progress', all);
      return cur;
    },
    /* 教材の記録を消す。語彙帳と同じく、同期で戻らないよう墓標を残す */
    clearProgress: function (key) {
      var all = read('progress', {});
      if (!all[key]) return;
      all[key] = { deleted: true, updatedAt: new Date().toISOString() };
      write('progress', all);
    },
    /* 学習した日を記録し、連続日数を返す */
    touchToday: function () {
      var days = read('days', []);
      var t = todayKey();
      if (days.indexOf(t) === -1) { days.push(t); days.sort(); write('days', days.slice(-400)); }
      return Log.streak();
    },
    streak: function () {
      var days = read('days', []);
      if (!days.length) return 0;
      var set = {}; days.forEach(function (d) { set[d] = 1; });
      var n = 0, cur = new Date();
      if (!set[todayKey(cur)]) cur.setDate(cur.getDate() - 1); // 今日まだなら昨日から数える
      while (set[todayKey(cur)]) { n++; cur.setDate(cur.getDate() - 1); }
      return n;
    },
    /* 学習した日の一覧（古い順、"2026-09-12" の形）。カレンダー用 */
    days: function () {
      var days = read('days', []);
      return (Array.isArray(days) ? days : []).filter(function (d, i, a) {
        return /^\d{4}-\d{2}-\d{2}$/.test(d) && a.indexOf(d) === i;
      }).sort();
    },
    /* これまでで一番長く続いた日数。残っている記録（最大400日ぶん）の中で数える */
    bestStreak: function () {
      var best = 0, n = 0, next = '';
      Log.days().forEach(function (d) {
        n = d === next ? n + 1 : 1;
        if (n > best) best = n;
        var p = d.split('-');
        next = todayKey(new Date(+p[0], p[1] - 1, +p[2] + 1));
      });
      return best;
    }
  };

  /* ---------- 端末間の同期（Firebase） ----------
     Google でログインすると、学習記録（settings / vocab / progress / days）を
     Firestore の users/{uid}/data/{キー} に置き、端末をまたいで共有する。
     ログインしなければ今までどおり、この端末の localStorage だけで動く。

     - Gemini の API キーやキャッシュは同期しない（SYNC_KEYS に入れていない）
     - 設定のうち voiceURI は端末ごとに声の一覧が違うので、その端末の値を残す
     - 全体の上書きはしない。キーごとに中身を突き合わせて合わせる
         progress … 教材ごとに updatedAt の新しいほう
         vocab    … 語ごとに updatedAt の新しいほう（消した語は墓標で勝つ）
         days     … 両方を足し合わせる
         settings … 最後に変えた端末のもの
     - 認証だけ Firebase の SDK（compat 版）を使い、読み書きは Firestore の REST で行う。
       Firestore の SDK は 500KB を超え、毎ページ読むには重いため。
       書き込みは「読んだ時点から変わっていなければ」の条件付きにし、
       2台が同時に書いても片方の記録が消えないようにしている。
     - 全部を読み直すのは1分に1回まで。それ以外は変わったキーだけを、読まずに
       条件付きで送る（無料枠の読み込み回数を利用者全員で分け合うため）。

     FIREBASE に値を入れるまでは同期の欄に「未設定」と出るだけで、何もしない。
     値は公開されてよいもの（守りは Firestore のルールで行う）。手順は README。 */
  var FIREBASE = {
    apiKey: 'AIzaSyBTSQB2bwjcVfz-l5UFnmkpRWGQFnDuBqs',
    /* ログインの受け渡しは、アプリと同じドメインに置いた Firebase のファイルで行う
       （リポジトリ neon-000p.github.io の __/auth/）。別ドメインの firebaseapp.com だと、
       iPad・iPhone（Safari も Chrome も中身は同じ WebKit）がドメインをまたぐ受け渡しを遮り、
       ログインしても結果がアプリに届かない。手順は README の「iPad・iPhone でのログイン」 */
    authDomain: 'neon-000p.github.io',
    projectId: 'toeic-daily-7cea5',
    appId: '1:227084784386:web:2674b140fa4b4cec51e81b'
  };
  var FB_SDK = 'https://www.gstatic.com/firebasejs/12.19.0/';
  /* 外から読むスクリプトは中身のハッシュで照合する（SRI）。配信元が書き換えられても
     実行されない。版を上げたら、新しいファイルのハッシュに差し替える。
       curl -s <URL> | openssl dgst -sha384 -binary | openssl base64 -A */
  var FB_SRI = {
    'firebase-app-compat.js': 'sha384-aUtWR1iCiOCHS8pn1nKNXMZm3I/eDrV63IXWXgE+mHHqJfYTWYV+jGk0sCXz57+U',
    'firebase-auth-compat.js': 'sha384-ZRqyA8Xkw0A6FmVya9A0Werzt9yjKKAp2TCzqVJjHK1O3oyb0z9jMxpkWPVoFtUm'
  };
  var DEVICE_ONLY = ['voiceURI'];

  /* 突き合わせ。どちらの端末で行っても同じ結果になるよう、並びも決めて返す */
  var Merge = (function () {
    function stamp(e) { return (e && (e.updatedAt || e.reviewedAt || e.addedAt)) || ''; }
    function pick(a, b) {
      var sa = stamp(a), sb = stamp(b);
      if (sa !== sb) return sa > sb ? a : b;
      return JSON.stringify(a) >= JSON.stringify(b) ? a : b;   // 同時刻なら中身の大小で決める
    }
    function obj(x) { return x && typeof x === 'object' && !Array.isArray(x) ? x : {}; }
    function arr(x) { return Array.isArray(x) ? x : []; }
    function shared(s) {
      var out = {};
      Object.keys(obj(s)).sort().forEach(function (k) { if (DEVICE_ONLY.indexOf(k) === -1) out[k] = s[k]; });
      return out;
    }
    return {
      progress: function (l, r) {
        l = obj(l); r = obj(r);
        var out = {}, keys = {};
        Object.keys(l).concat(Object.keys(r)).forEach(function (k) { keys[k] = 1; });
        Object.keys(keys).sort().forEach(function (k) {
          out[k] = !(k in r) ? l[k] : !(k in l) ? r[k] : pick(l[k], r[k]);
        });
        return out;
      },
      days: function (l, r) {
        var set = {};
        arr(l).concat(arr(r)).forEach(function (d) { if (typeof d === 'string') set[d] = 1; });
        return Object.keys(set).sort().slice(-400);
      },
      vocab: function (l, r) {
        var by = {};
        arr(l).concat(arr(r)).forEach(function (e) {
          if (!e || !e.term) return;
          var k = Vocab.key(e.term);
          by[k] = by[k] ? pick(by[k], e) : e;
        });
        return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) {
          var x = String(a.addedAt || ''), y = String(b.addedAt || '');
          if (x !== y) return x < y ? -1 : 1;
          var ka = Vocab.key(a.term), kb = Vocab.key(b.term);
          return ka < kb ? -1 : ka > kb ? 1 : 0;
        });
      },
      /* 設定は丸ごと新しいほう（lAt / rAt は最後に変えた時刻）。
         返すのは端末ごとの項目を除いた部分 */
      settings: function (l, r, lAt, rAt, rExists) {
        return shared(!rExists || lAt > rAt ? l : r);
      },
      shared: shared
    };
  })();

  var Sync = (function () {
    var API = 'https://firestore.googleapis.com/v1/';
    var sdk = null, user = null;
    var timer = 0, running = null, again = false, againFull = false;
    var state = { phase: 'off', msg: '' };
    /* 全部を読み直すのは、前回から1分以上たったときだけ。
       ページを移るたびに4件ずつ読むと、無料枠（読み込み1日5万回）を
       利用者全員で分け合うには多すぎるため。 */
    var FULL_GAP = 60 * 1000;
    var saves = 0, follow = null;
    var deleting = false;   // アカウントを消している間は送らない（消したそばから作り直さないため）

    function available() {
      return !!FIREBASE && typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
    }
    function account() { return read('sync.user', null); }
    function forget(key) { try { localStorage.removeItem(NS + key); } catch (e) {} }
    function emit(name, detail) {
      try { global.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (e) {}
    }
    function setState(phase, msg) {
      state.phase = phase; state.msg = msg || '';
      emit('toeic:syncstate', status());
    }
    function status() {
      return {
        configured: !!FIREBASE, available: available(), account: account(),
        phase: state.phase, msg: state.msg, last: read('sync.last', 0)
      };
    }
    function lastFull() { return read('sync.full', 0) || 0; }
    /* サーバー上の各キーの版（updateTime）。前回の同期のあと誰も書いていなければ、
       読まずに「この版のままなら書く」という条件付きで送れる。
       ほかのアカウントの版を使わないよう uid と一緒に持つ */
    function revGet(key) {
      var r = read('sync.rev', null);
      return r && user && r.uid === user.uid ? (r.t || {})[key] || '' : '';
    }
    function revSet(key, t) {
      if (!user) return;
      var r = read('sync.rev', null);
      if (!r || r.uid !== user.uid) r = { uid: user.uid, t: {} };
      if (t) r.t[key] = t; else delete r.t[key];
      write('sync.rev', r);
    }

    function markDirty(key) {
      var d = read('sync.dirty', {}) || {};
      d[key] = 1;
      write('sync.dirty', d);
    }

    /* write() から呼ばれる。最後に変えた時刻を残し、少し待ってから送る */
    function touch(key) {
      var at = read('sync.at', {}) || {};
      at[key] = Date.now();
      write('sync.at', at);
      if (key === 'progress') saves++;
      if (!account()) return;
      markDirty(key);
      clearTimeout(timer);
      timer = setTimeout(function () { run(false); }, 3000);
    }

    /* ---- SDK（認証だけ） ---- */
    function loadScript(name) {
      var src = FB_SDK + name;
      return new Promise(function (ok, ng) {
        var s = document.createElement('script');
        s.src = src;
        s.integrity = FB_SRI[name];
        s.crossOrigin = 'anonymous';
        s.onload = ok;
        s.onerror = function () { ng(new Error('読み込めません: ' + src)); };
        document.head.appendChild(s);
      });
    }
    function loadSdk() {
      if (!sdk) {
        sdk = loadScript('firebase-app-compat.js')
          .then(function () { return loadScript('firebase-auth-compat.js'); })
          .then(function () {
            var fb = global.firebase;
            if (!fb.apps.length) fb.initializeApp(FIREBASE);
            return new Promise(function (ok) {
              var first = true;
              fb.auth().onAuthStateChanged(function (u) {
                var was = user;
                user = u;
                if (u) write('sync.user', { uid: u.uid, email: u.email || '', name: u.displayName || '' });
                else { forget('sync.user'); forget('sync.dirty'); forget('sync.rev'); forget('sync.full'); }
                setState(u ? 'idle' : 'off');
                if (first) { first = false; ok(fb); }
                else if (u && !was) run(true);     // ログインした直後。両方の記録を合わせる
              });
            });
          });
        sdk.catch(function () { sdk = null; });
      }
      return sdk;
    }

    /* iPad・iPhone。ブラウザが何であっても中身は WebKit で、ポップアップは別のタブとして開き、
       元のページに結果が戻りにくい。ページごと Google へ移って戻ってくる方式にする */
    function needsRedirect() {
      if (typeof navigator === 'undefined') return false;
      var ua = navigator.userAgent || '';
      return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    }

    function signIn() {
      if (!available()) return Promise.reject(new Error(FIREBASE ? 'このページでは使えません' : '未設定です'));
      return loadSdk().then(function (fb) {
        var p = new fb.auth.GoogleAuthProvider();
        p.setCustomParameters({ prompt: 'select_account' });
        if (needsRedirect()) {
          /* 戻ってきたページで結果を受け取るための印。init() が見る */
          write('sync.redirect', Date.now());
          return fb.auth().signInWithRedirect(p);
        }
        return fb.auth().signInWithPopup(p).catch(function (e) {
          /* ポップアップが開けない環境だけ、ページ移動式に切り替える */
          if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-environment')) {
            write('sync.redirect', Date.now());
            return fb.auth().signInWithRedirect(p);
          }
          throw e;
        });
      });
    }
    /* ログアウトしても、この端末の記録は消さない */
    function signOut() {
      return loadSdk().then(function (fb) { return fb.auth().signOut(); });
    }

    /* アカウントを消す。本人確認のためにもう一度 Google でログインしてもらい、
       サーバーの記録（SYNC_KEYS）→ Google アカウントの登録 の順に消す。
       途中で止まっても、この端末の記録は残っているので、次の同期で送り直されるだけで済む。
       opts.clearLocal が真なら、この端末の記録（SYNC_KEYS）も消す。API キーは残す */
    function deleteAccount(opts) {
      opts = opts || {};
      var u;
      function done() { deleting = false; }
      return loadSdk().then(function (fb) {
        u = fb.auth().currentUser;
        if (!u) throw new Error('ログインしていません');
        var p = new fb.auth.GoogleAuthProvider();
        p.setCustomParameters({ prompt: 'select_account', login_hint: u.email || '' });
        return u.reauthenticateWithPopup(p);
      }).then(function () {
        deleting = true;
        clearTimeout(timer);
        return running;   // 送っている途中なら、終わるのを待ってから消す
      }).then(function () {
        return u.getIdToken(true);
      }).then(function (token) {
        return Promise.all(SYNC_KEYS.map(function (k) { return api('DELETE', docUrl(k), token); }));
      }).then(function () {
        return u.delete();
      }).then(function () {
        ['sync.user', 'sync.dirty', 'sync.rev', 'sync.full', 'sync.last', 'sync.at'].forEach(forget);
        if (opts.clearLocal) SYNC_KEYS.forEach(forget);
        done();
      }, function (e) { done(); throw e; });
    }

    /* ---- Firestore（REST） ---- */
    function docUrl(key) {
      return API + 'projects/' + encodeURIComponent(FIREBASE.projectId) +
        '/databases/(default)/documents/users/' + encodeURIComponent(user.uid) +
        '/data/' + encodeURIComponent(key);
    }
    function api(method, url, token, body) {
      return fetch(url, {
        method: method,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined
      }).then(function (r) {
        if (r.status === 404 && method === 'GET') return null;
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) {
            var e = new Error((j && j.error && j.error.message) || ('HTTP ' + r.status));
            e.status = r.status;
            throw e;
          }
          return j;
        });
      });
    }
    function getDoc(key, token) {
      return api('GET', docUrl(key), token).then(function (j) {
        if (!j) return { exists: false, raw: '', value: undefined, at: 0, updateTime: '' };
        var f = j.fields || {}, raw = (f.v && f.v.stringValue) || '', value;
        try { value = raw ? JSON.parse(raw) : undefined; } catch (e) { value = undefined; }
        return { exists: true, raw: raw, value: value, at: Number((f.at && f.at.integerValue) || 0), updateTime: j.updateTime || '' };
      });
    }
    function putDoc(key, token, raw, at, prev) {
      var cond = prev.exists
        ? 'currentDocument.updateTime=' + encodeURIComponent(prev.updateTime)
        : 'currentDocument.exists=false';
      return api('PATCH', docUrl(key) + '?' + cond, token,
        { fields: { v: { stringValue: raw }, at: { integerValue: String(at) } } });
    }

    function rawLocal(key) {
      try { return localStorage.getItem(NS + key); } catch (e) { return null; }
    }

    /* 手元を送るだけ（読まない）。前回の同期のあとサーバーを誰も書いていなければ、
       手元はサーバーの中身をすでに含んでいるので、合わせ直す必要がない。
       誰かが書いていれば条件が合わずに断られるので、そのときは読んで合わせる */
    function pushOnly(key, token) {
      var rev = revGet(key), local;
      if (!rev) return syncKey(key, token);
      try { local = JSON.parse(rawLocal(key)); } catch (e) { local = undefined; }
      if (local == null) return syncKey(key, token);
      var shared, at;
      if (key === 'settings') {
        shared = Merge.shared(local);
        at = (read('sync.at', {}) || {}).settings || 0;
      } else {
        shared = Merge[key](local, undefined);
        at = Date.now();
      }
      return putDoc(key, token, JSON.stringify(shared), at, { exists: true, updateTime: rev })
        .then(function (j) { revSet(key, j && j.updateTime); return 'same'; }, function (e) {
          if (e.status === 400 || e.status === 409 || e.status === 404) return syncKey(key, token);
          throw e;
        });
    }

    /* 1つのキーを読んで合わせる。結果は 'same' / 'changed'（手元が変わった）/ 'retry' */
    function syncKey(key, token, tries) {
      var before = rawLocal(key), local;
      try { local = before == null ? undefined : JSON.parse(before); } catch (e) { local = undefined; }
      return getDoc(key, token).then(function (rem) {
        var shared, merged, at, mine;
        if (key === 'settings') {
          var lAt = (read('sync.at', {}) || {}).settings || 0;
          shared = Merge.settings(local, rem.value, lAt, rem.at, rem.exists);
          merged = {};
          for (var k in shared) merged[k] = shared[k];
          DEVICE_ONLY.forEach(function (k) { if (local && local[k] !== undefined) merged[k] = local[k]; });
          at = rem.exists && lAt <= rem.at ? rem.at : lAt;
          mine = Merge.shared(local);
        } else {
          shared = merged = Merge[key](local, rem.value);
          at = Date.now();
          mine = Merge[key](local, undefined);
        }
        var raw = JSON.stringify(shared);
        var push = (!rem.exists || raw !== rem.raw)
          ? putDoc(key, token, raw, at, rem)
          : Promise.resolve({ updateTime: rem.updateTime });
        return push.then(function (j) {
          /* 送っている間に手元が書き換わっていたら、手元はそのままにして次の回で合わせる。
             このとき手元はサーバーの中身を含んでいないので、版は覚えない
             （覚えると、次に読まずに送ったとき別の端末の記録を上書きしてしまう） */
          if (rawLocal(key) !== before) { revSet(key, ''); return 'retry'; }
          var next = JSON.stringify(merged);
          if (next !== before) {
            try { localStorage.setItem(NS + key, next); } catch (e) { revSet(key, ''); return 'same'; }
          }
          revSet(key, j && j.updateTime);
          return JSON.stringify(shared) !== JSON.stringify(mine) ? 'changed' : 'same';
        }, function (e) {
          /* 400 / 409 は「読んだあとに別の端末が書いた」。読み直してやり直す */
          if ((e.status === 400 || e.status === 409) && (tries || 0) < 3) return syncKey(key, token, (tries || 0) + 1);
          throw e;
        });
      });
    }

    function run(full) {
      if (!user || !available() || deleting) return Promise.resolve();
      if (running) {
        again = true; againFull = againFull || full;
        return running;
      }
      var dirty = read('sync.dirty', {}) || {};
      var keys = full ? SYNC_KEYS.slice() : SYNC_KEYS.filter(function (k) { return dirty[k]; });
      if (!keys.length) return Promise.resolve();
      keys.forEach(function (k) { delete dirty[k]; });
      write('sync.dirty', dirty);
      clearTimeout(timer);
      setState('busy');

      running = user.getIdToken().then(function (token) {
        return Promise.all(keys.map(function (k) {
          return (full ? syncKey(k, token) : pushOnly(k, token)).then(
            function (r) { return { key: k, r: r }; },
            function (e) { markDirty(k); return { key: k, err: e }; });
        }));
      }).then(function (rs) {
        var changed = [], err = null;
        rs.forEach(function (x) {
          if (x.err) err = err || x.err;
          else if (x.r === 'changed') changed.push(x.key);
          else if (x.r === 'retry') { markDirty(x.key); again = true; }
        });
        if (err) throw err;
        write('sync.last', Date.now());
        if (full) write('sync.full', Date.now());
        setState('idle');
        if (changed.length) after(changed);
      }).catch(fail).then(function () {
        running = null;
        if (again) { var f = againFull; again = againFull = false; return run(f); }
      });
      return running;
    }

    function fail(e) {
      var off = (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        e instanceof TypeError || (e && e.code === 'auth/network-request-failed');
      setState(off ? 'offline' : 'error',
        off ? 'つながっていません。つながったら送ります' : (e && e.message) || String(e));
    }

    /* ログイン済みの端末で、SDK を読んで全部を合わせる。
       オフラインで開いて SDK を読めなかったときは、つながったときにやり直す */
    function resume() {
      if (!account()) return;
      if (user) { run(false); return; }
      setState('busy');
      loadSdk().then(function () { if (user) run(Date.now() - lastFull() > FULL_GAP); }).catch(fail);
    }

    /* 他の端末の記録が入ったとき。ページは toeic:synced を受けて描き直せる */
    function after(changed) {
      emit('toeic:synced', { changed: changed });
      if (follow && changed.indexOf('progress') !== -1 && saves === follow.saves &&
          JSON.stringify(Log.progress(follow.key)) !== follow.snap) {
        var cb = follow.cb;
        follow = null;
        toast('別の端末の続きから開きます');
        cb();
        return;
      }
      toast('別の端末の記録を取り込みました');
    }

    /* 教材ページが呼ぶ。開いた直後（まだ何も記録していない間）に
       別の端末の進み具合が届いたら、cb で開き直してもらう */
    function followProgress(key, cb) {
      follow = { key: key, cb: cb, saves: saves, snap: JSON.stringify(Log.progress(key)) };
    }

    function init() {
      if (!available()) { setState(FIREBASE ? 'na' : 'off'); return; }
      document.addEventListener('visibilitychange', function () {
        if (!user) return;
        if (document.visibilityState === 'hidden') run(false);
        else if (Date.now() - lastFull() > FULL_GAP) run(true);
      });
      global.addEventListener('online', resume);
      if (!finishRedirect()) resume();
    }

    /* ページ移動式のログインから戻ってきたとき。まだログインしていない扱いなので
       resume() は SDK を読まない。印があれば SDK を読んで結果を受け取り、両方の記録を合わせる */
    function finishRedirect() {
      var at = read('sync.redirect', 0);
      if (!at) return false;
      forget('sync.redirect');
      if (Date.now() - at > 10 * 60 * 1000) return false;   // 古い印は捨てる
      setState('busy');
      loadSdk().then(function (fb) { return fb.auth().getRedirectResult(); })
        .then(function (r) {
          /* 普通は最初の知らせでログイン中になっているが、遅れたときは結果のほうを使う */
          if (!user && r && r.user) {
            user = r.user;
            write('sync.user', { uid: user.uid, email: user.email || '', name: user.displayName || '' });
          }
          if (user) run(true); else setState('off');
        })
        .catch(fail);
      return true;
    }

    /* ログイン状態の小さな表示。ホームの歯車の隣に置き、押すと設定を開く。
       同期が使えない環境（未設定・ファイル直開き）では出さない */
    var LOOK = {
      busy: ['sync', '同期中…'], idle: ['on', 'ログイン中'],
      offline: ['warn', 'オフライン'], error: ['bad', '同期エラー']
    };
    /* いまの状態を [色の種類, 短い言葉, 詳しい説明] で返す。表示しない環境では null */
    function look() {
      var st = status();
      if (!st.configured || !st.available) return null;
      var l = !st.account ? ['off', '未ログイン'] : LOOK[st.phase] || LOOK.idle;
      return [l[0], l[1], st.account
        ? (st.account.email || st.account.name || '') + (st.msg ? '\n' + st.msg : '')
        : 'Google でログインすると、ほかの端末と記録を共有できます'];
    }
    function watch(draw) {
      draw();
      global.addEventListener('toeic:syncstate', draw);
    }

    function badge(el) {
      watch(function () {
        var l = look();
        if (!l) { el.hidden = true; return; }
        el.hidden = false;
        el.className = 'sync-pill ' + l[0];
        el.innerHTML = '<span class="dot"></span>' + l[1];
        el.title = l[2];
      });
      el.addEventListener('click', function () { openSettings(); });
    }

    /* 教材ページ用の小さな表示。歯車のボタンを小さな丸い札にして、中に色の点を並べる。
       形と色はホームの「● ログイン中」と同じ。見出しの横に言葉を並べる幅は無いので点だけにし、
       詳しくは歯車を押して設定で見る */
    function dot(btn) {
      var d = document.createElement('span');
      d.className = 'dot';
      d.setAttribute('aria-hidden', 'true');
      btn.insertBefore(d, btn.firstChild);
      var base = btn.getAttribute('title') || '設定';
      watch(function () {
        var l = look();
        if (!l) { btn.className = 'icon-btn'; d.hidden = true; btn.title = base; return; }
        d.hidden = false;
        btn.className = 'icon-btn cfg-sync ' + l[0];
        btn.title = base + '（' + l[1] + '）';
        btn.setAttribute('aria-label', btn.title);
      });
    }

    return {
      touch: touch, init: init, run: function () { return run(true); }, badge: badge, dot: dot, look: look,
      signIn: signIn, signOut: signOut, deleteAccount: deleteAccount, status: status, follow: followProgress,
      _merge: Merge
    };
  })();

  /* ---------- まとめて書き出し・読み込み ----------
     ログインしない人が端末やアドレスを移るとき用。localStorage はアドレスごとに
     別なので、toeic.* を丸ごと運ぶ。キーを列挙して拾うので、保存先が増えても漏れない。
     次の2つは外す。
       gemini の key … 書き出した文字列はメモやチャットに貼られやすく、キーが漏れる
       sync.*        … 同期の控え（ログイン中のアカウントや版）。別の端末に持ち込むと
                        同期が済んでいると誤解して、記録を送らなくなる */
  var BACKUP_APP = 'toeic-daily';
  function backupSkip(k) { return k.indexOf('sync.') === 0 || k === 'exampleTried'; }
  var Backup = {
    dump: function () {
      var data = {};
      try {
        for (var i = 0; i < localStorage.length; i++) {
          var full = localStorage.key(i);
          if (!full || full.indexOf(NS) !== 0) continue;
          var k = full.slice(NS.length);
          if (backupSkip(k)) continue;
          var v = read(k, undefined);
          if (v === undefined) continue;
          if (k === 'gemini' && v && typeof v === 'object') {
            var g = {};
            for (var p in v) if (p !== 'key') g[p] = v[p];
            v = g;
          }
          if (k === 'vocab') v = Vocab.all();     // 墓標は運ばない
          data[k] = v;
        }
      } catch (e) {}
      return { app: BACKUP_APP, v: 1, exportedAt: new Date().toISOString(), data: data };
    },
    /* 取り込みは足し合わせ。この端末にあるものは消さない。
       語は無いものだけ足し、進み具合は教材ごとに新しいほう（同期と同じ決め方）、
       学習日は両方を合わせる。それ以外（設定・キャッシュなど）は無い項目だけ足す。
       以前の語彙帳だけの書き出し（配列）もそのまま受け付ける。 */
    restore: function (obj) {
      if (Array.isArray(obj)) obj = { app: BACKUP_APP, data: { vocab: obj } };
      if (!obj || obj.app !== BACKUP_APP || !obj.data || typeof obj.data !== 'object') {
        throw new Error('このアプリの書き出しではありません');
      }
      var d = obj.data, res = { vocab: 0, progress: 0, days: 0, other: 0 };
      var own = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

      if (d.vocab) res.vocab = Vocab.merge(d.vocab);

      if (d.progress && typeof d.progress === 'object' && !Array.isArray(d.progress)) {
        var before = read('progress', {}) || {};
        var after = Merge.progress(before, d.progress);
        Object.keys(after).forEach(function (k) {
          if (JSON.stringify(after[k]) !== JSON.stringify(before[k])) res.progress++;
        });
        if (res.progress) write('progress', after);
      }

      if (Array.isArray(d.days)) {
        var had = Merge.days(read('days', []), []);
        var days = Merge.days(had, d.days);
        res.days = Math.max(0, days.length - had.length);
        if (res.days) write('days', days);
      }

      Object.keys(d).forEach(function (k) {
        if (k === 'vocab' || k === 'progress' || k === 'days' || backupSkip(k)) return;
        var inc = d[k], cur = read(k, undefined);
        if (k === 'gemini' && inc && typeof inc === 'object') delete inc.key;
        if (cur === undefined) { write(k, inc); res.other++; return; }
        /* 設定・キャッシュなど。無い項目だけ足す */
        if (cur && inc && typeof cur === 'object' && typeof inc === 'object' &&
            !Array.isArray(cur) && !Array.isArray(inc)) {
          var added = false;
          Object.keys(inc).forEach(function (ik) {
            if (!own(cur, ik)) { cur[ik] = inc[ik]; added = true; }
          });
          if (added) { write(k, cur); res.other++; }
        }
      });
      return res;
    }
  };

  /* ---------- 読み上げ ---------- */
  var TTS = (function () {
    var ready = false, cache = [], waiting = [];
    var synth = global.speechSynthesis;

    function load() {
      if (!synth) return;
      var v = synth.getVoices();
      if (v && v.length) {
        cache = v; ready = true;
        waiting.splice(0).forEach(function (fn) { fn(cache); });
      }
    }
    if (synth) {
      load();
      if (!ready && typeof synth.addEventListener === 'function') {
        synth.addEventListener('voiceschanged', load);
      }
      // Android Chrome は voiceschanged が来ないことがあるので保険
      var tries = 0;
      var t = setInterval(function () { load(); if (ready || ++tries > 20) clearInterval(t); }, 250);
    }

    function onReady(fn) { if (ready) fn(cache); else waiting.push(fn); }
    function english() {
      return cache.filter(function (v) { return /^en(-|_|$)/i.test(v.lang || ''); });
    }
    /* 音声の品質を名前から推し量って点数化する。
       Edge/Windows では高品質な Natural 系がオンライン音声として提供され、
       端末内にあるのは旧 SAPI（... Desktop）なので、localService を
       優先すると逆に品質が落ちる。判断材料は名前に置く。 */
    var LOCALE_BONUS = { 'en-US': 20, 'en-GB': 14, 'en-AU': 8, 'en-CA': 6, 'en-IE': 4, 'en-NZ': 4 };
    function score(v) {
      var n = v.name || '', lang = (v.lang || '').replace('_', '-'), s = 0;
      if (/natural/i.test(n)) s += 100;        // Microsoft ... (Natural)
      else if (/online/i.test(n)) s += 70;     // Edge のオンライン音声
      else if (/google/i.test(n)) s += 40;     // Android/Chrome の標準
      if (/desktop/i.test(n)) s -= 60;         // 旧 SAPI。機械的で聞き取りにくい
      if (/compact|espeak/i.test(n)) s -= 40;
      s += (LOCALE_BONUS[lang] !== undefined ? LOCALE_BONUS[lang] : 2);
      return s;
    }
    /* 品質の高い順に並べた英語音声 */
    function ranked() {
      return english().slice().sort(function (a, b) { return score(b) - score(a); });
    }
    function pickDefault() { return ranked()[0] || null; }
    /* 設定画面に出す品質の表示 */
    function label(v) {
      if (/natural/i.test(v.name || '')) return '自然音声';
      return v.localService ? '端末内' : '通信';
    }
    /* ---- Part 3 用：話者ごとに別の声を割り当てる ----
       Edge のように名前で性別が分かる音声はそれに従い、Android のように
       ロケール名しか持たない音声では高さ（pitch）で作り分ける。
       accent はデータ側の指定（en-US / en-GB / en-AU）。TOEIC が4か国の
       発音を混ぜるので、聞き分けの練習としてもそこに寄せる。 */
    var FEMALE_NAME = /aria|jenny|michelle|sonia|libby|maisie|natasha|emma|clara|neerja|ava|nova|zira|hazel|susan|catherine|linda|female/i;
    var MALE_NAME = /guy|ryan|brian|eric|steffan|roger|davis|tony|andrew|christopher|jason|william|liam|david|mark|george|male/i;

    function genderOf(v) {
      var n = v.name || '';
      if (FEMALE_NAME.test(n)) return 'f';
      if (MALE_NAME.test(n)) return 'm';
      return '';
    }

    /* speakers: [{ tag, accent }] を渡すと { tag: {voiceURI, pitch} } を返す */
    function speakerPlan(speakers) {
      var list = ranked(), used = {}, plan = {};
      var over = Settings.all().p3voice || {};

      (speakers || []).forEach(function (sp) {
        var tag = sp.tag || 'M';
        if (over[tag]) {
          used[over[tag]] = 1;
          plan[tag] = { voiceURI: over[tag], pitch: 1 };
          return;
        }
        var want = tag.charAt(0).toUpperCase() === 'W' ? 'f' : 'm';
        var acc = (sp.accent || '').replace('_', '-');
        var byAccent = acc ? list.filter(function (v) { return (v.lang || '').replace('_', '-') === acc; }) : [];

        function pick(pool) {
          var free = pool.filter(function (v) { return !used[v.voiceURI]; });
          return free[0] || null;
        }
        var v = pick(byAccent.filter(function (x) { return genderOf(x) === want; })) ||
                pick(byAccent) ||
                pick(list.filter(function (x) { return genderOf(x) === want; })) ||
                pick(list) ||
                byAccent[0] || list[0] || null;

        if (!v) { plan[tag] = { voiceURI: '', pitch: 1 }; return; }
        used[v.voiceURI] = 1;
        plan[tag] = { voiceURI: v.voiceURI, pitch: genderOf(v) ? 1 : (want === 'f' ? 1.22 : 0.85) };
      });
      return plan;
    }

    function resolve(uri) {
      if (uri) {
        var hit = cache.filter(function (v) { return v.voiceURI === uri; })[0];
        if (hit) return hit;
      }
      return pickDefault();
    }
    /* いま有効な読み上げの番号。止めたり次を喋らせたりすると進む。
       止めた文の onend を後から知らせてくるブラウザがあり、そのまま受けると、
       別の文から再生し直したときに古い続きまで動いて二重に鳴る。 */
    var turn = 0;
    function hush() { turn++; if (synth) { try { synth.cancel(); } catch (e) {} } }

    /* 一時停止。端末の読み上げは途中からの再開が当てにならない（Android では止まったきりになる）ので、
       止めた文を覚えておき、再開ではその文の頭から読み直す。続きの文への流れ（onend）はそのまま。
       cur は、いま読んでいる文（または文と文の間）をもう一度始める関数。kept は一時停止で取っておいたもの。 */
    var cur = null, kept = null, gapTimer = null;
    function drop() { clearTimeout(gapTimer); hush(); cur = null; }
    function cancel() { drop(); kept = null; paintHeld(); }
    function hold() {
      if (!cur) return false;
      var c = cur;
      drop();
      kept = c;
      paintHeld();
      return true;
    }
    function resume() {
      if (!kept) return;
      var c = kept;
      kept = null;
      c();
      paintHeld();
    }
    /* 文と文の間。タイマーで待つが、一時停止・停止の対象になる */
    function gap(ms, cb) {
      drop();
      kept = null;
      cur = function () { gap(ms, cb); };
      gapTimer = setTimeout(function () { cur = null; cb(); }, ms);
    }
    /* 読み上げに渡す前の下ごしらえ。Ms. のような敬称の点を落とす。
       点を見た合成器はそこを文の終わりと見なし、「Hello, Ms.」で切って
       そのあとを次の文として続けてしまう（本物の文末では切らなくなる）。
       画面の表示は変えない。読み上げに送る文字列だけを直す。
       あとに大文字の語が続くときだけ落とすので、文末の St. などは触らない。 */
    var TITLE = /\b(Mr|Mrs|Ms|Dr|Prof|Rev|Capt|Lt|Sgt|Jr|Sr)\.(?=\s+([A-Z]|and\b|or\b|&))/g;
    var PLACE = /\b(St|Mt)\.(?=\s+[A-Z])/g;
    function forSpeech(text) {
      return String(text == null ? '' : text).replace(TITLE, '$1').replace(PLACE, '$1');
    }

    /* speak(text, {rate, voiceURI, pitch, onend, onerror, aside})
       aside は、単語の発音のような割り込み。文を読んでいる途中なら一時停止にして残す。
       音声一覧がまだ届いていない状態で喋らせると、声が無いまま失敗して
       onend が即座に呼ばれる。連続再生だと全部の行が一瞬で流れてしまうので、
       一覧が来るまで待ってから喋る。 */
    function speak(text, opts) {
      if (!synth || !text) { if (opts && opts.onend) opts.onend(); return null; }
      if (opts && opts.aside) { hold(); drop(); }
      else { drop(); kept = null; cur = function () { speak(text, opts); }; }
      if (!ready && !cache.length) {
        var fired = false, mine = ++turn;
        var go = function () { if (fired || mine !== turn) return; fired = true; doSpeak(text, opts); };
        onReady(go);
        setTimeout(go, 2500);   /* 一覧が来ない端末でも詰まらないように */
        return null;
      }
      return doSpeak(text, opts);
    }

    function doSpeak(text, opts) {
      opts = opts || {};
      hush();
      var mine = turn;
      var u = new SpeechSynthesisUtterance(forSpeech(text));
      var v = resolve(opts.voiceURI !== undefined ? opts.voiceURI : Settings.get('voiceURI'));
      if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = 'en-US'; }
      u.rate = opts.rate || 1;
      u.pitch = opts.pitch || 1;
      u.onend = function (e) {
        if (mine !== turn) return;
        cur = null;
        if (opts.onend) opts.onend(e);
      };
      u.onerror = function (e) {
        if (mine !== turn) return;
        var why = (e && e.error) || '';
        /* cancel() 由来は失敗ではないので何もしない */
        if (why === 'canceled' || why === 'interrupted') return;
        /* 通信音声が鳴らなかった場合（オフライン等）は端末内の音声で1度だけやり直す */
        if (!opts._retried && v && !v.localService) {
          var fallback = ranked().filter(function (x) { return x.localService; })[0];
          if (fallback) {
            opts._retried = true;
            opts.voiceURI = fallback.voiceURI;
            doSpeak(text, opts);
            return;
          }
        }
        cur = null;
        if (opts.onerror) opts.onerror(e);
        else if (opts.onend) opts.onend();
      };
      try { synth.speak(u); } catch (e) { if (opts.onend) opts.onend(); }
      return u;
    }
    return {
      available: !!synth, onReady: onReady, voices: function () { return cache; },
      english: english, ranked: ranked, label: label,
      speakerPlan: speakerPlan, forSpeech: forSpeech,
      pickDefault: pickDefault, speak: speak, cancel: cancel, gap: gap,
      hold: hold, resume: resume, held: function () { return !!kept; }
    };
  })();

  /* ---------- 録音済みの音声を1つのプレーヤーで続けて鳴らす ----------
     文ごとの音声を通して鳴らすとき、1本ごとに別の <audio> を作り、文と文の間を
     setTimeout で数えると、スマホで画面を消した間に止まったり間が延びたりする
     （隠れたページのタイマーはブラウザが後回しにするため）。
     ここでは1つの <audio> に次々と差し替え、文と文の間も「無音の音声」として鳴らす。
     再生が途切れないので、ブラウザは音楽を再生中のページとして扱い続け、
     間の長さもタイマーではなく音声の長さで決まる。
     次の1本は先に取り寄せてメモリに置き、差し替えのときに待たないようにする。
     あわせてロック画面・通知に、再生／一時停止・前後の文のボタンを出す（Media Session）。 */
  var Clip = (function () {
    var el = null, token = 0, silent = {}, blobs = [];
    /* 文と文の間には、無音そのものの長さに加えて、差し替え2回（文→無音→文）と
       鳴り終わりの知らせの遅れが乗る。この上乗せは端末ごとに違うので、
       「文が鳴り終わってから次の文が鳴り始めるまで」を毎回測り、無音をそのぶん短くして
       聞こえる間を決めた長さにそろえる */
    var extra = 100, pending = null, silentNow = false, halted = false, held = false, live = false;
    function now() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
    var hasSession = typeof navigator !== 'undefined' && 'mediaSession' in navigator;

    function player() {
      if (!el) {
        el = new Audio();
        el.preload = 'auto';
        el.addEventListener('play', function () { halted = held = false; state('playing'); paintHeld(); });
        el.addEventListener('playing', function () {
          if (!pending || silentNow) return;
          var over = now() - pending.at - pending.len;
          pending = null;
          if (over >= 0 && over < 1000) extra = extra * 0.7 + over * 0.3;
        });
        /* stop() で止めたときは「一時停止中」ではなく、何も鳴らしていない状態にする */
        el.addEventListener('pause', function () { if (el.paused && !el.ended && !halted) { held = true; state('paused'); paintHeld(); } });
      }
      return el;
    }
    function state(v) { if (hasSession) try { navigator.mediaSession.playbackState = v; } catch (e) {} }

    /* ms ぶんの無音（16bit PCM の WAV）。作ったものは使い回す */
    function silence(ms) {
      if (silent[ms]) return silent[ms];
      var rate = 8000, n = Math.round(rate * ms / 1000), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
      function str(o, t) { for (var i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); }
      str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      str(36, 'data'); v.setUint32(40, n * 2, true);   // 中身は 0 のまま＝無音
      return (silent[ms] = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' })));
    }

    /* 取り寄せ済みなら、その blob の URL を返す */
    function local(url) {
      for (var i = 0; i < blobs.length; i++) if (blobs[i].url === url && blobs[i].obj) return blobs[i].obj;
      return url;
    }
    /* 次に鳴らす1本を先に取り寄せる。失敗しても、鳴らすときに URL から読むだけ */
    function preload(url) {
      if (!url || typeof fetch === 'undefined') return;
      if (blobs.some(function (b) { return b.url === url; })) return;
      var rec = { url: url, obj: '' };
      blobs.push(rec);
      /* 鳴らし終えたものから捨てる。いま鳴っている1本と次の1本が残れば足りる */
      while (blobs.length > 4) { var old = blobs.shift(); if (old.obj) URL.revokeObjectURL(old.obj); }
      fetch(url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.blob(); })
        .then(function (b) { if (blobs.indexOf(rec) !== -1) rec.obj = URL.createObjectURL(b); })
        .catch(function () {});
    }

    /* 1本鳴らす。opts: rate / onend / onerror / ontime(現在, 長さ)
       差し替えや stop のあとに古い1本の知らせが届いても無視する（token で見分ける） */
    function start(src, opts) {
      opts = opts || {};
      var a = player(), my = ++token;
      a.onended = a.onerror = a.ontimeupdate = null;
      held = false;
      live = true;
      silentNow = !!opts.silent;
      a.src = src;
      /* src を替えると playbackRate は defaultPlaybackRate に戻るので、両方そろえる */
      a.defaultPlaybackRate = a.playbackRate = opts.rate || 1;
      if (opts.ontime) a.ontimeupdate = function () { if (my === token) opts.ontime(a.currentTime, a.duration || 0); };
      a.onended = function () { if (my !== token) return; live = false; a.ontimeupdate = null; if (opts.onend) opts.onend(); };
      var failed = false;
      var fail = function (e) {
        if (my !== token || failed) return;
        failed = true;
        live = false;
        a.onended = a.ontimeupdate = null;
        if (opts.onerror) opts.onerror(e);
      };
      a.onerror = function () { fail(a.error); };
      var p = a.play();
      if (p && p.catch) p.catch(function (e) { if (!e || e.name !== 'AbortError') fail(e); });
      return my;
    }

    function play(url, opts) { return start(local(url), opts); }
    /* 文と文の間。速度の設定に関わらず ms のまま空ける。鳴らせなければタイマーで代わりに待つ。
       無音の長さは、測った上乗せぶんを引いて 5ms 刻みにする（作る無音の種類を増やさないため） */
    function gap(ms, cb) {
      var done = false;
      var go = function () { if (!done) { done = true; cb(); } };
      var len = Math.max(40, Math.round((ms - extra) / 5) * 5);
      pending = { at: now(), len: len };
      start(silence(len), { rate: 1, silent: true, onend: go, onerror: function () { pending = null; TTS.gap(ms, go); } });
    }
    function stop() {
      token++;
      pending = null;
      halted = true;
      held = live = false;
      paintHeld();
      if (!el) return;
      el.onended = el.onerror = el.ontimeupdate = null;
      try { el.pause(); } catch (e) {}
      state('none');
    }

    /* ロック画面・通知の表示と操作。o: title / album / onPrev / onNext / onStop */
    function set(name, fn) { try { navigator.mediaSession.setActionHandler(name, fn || null); } catch (e) {} }
    function session(o) {
      if (!hasSession) return;
      o = o || {};
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: o.title || '', artist: 'AkariEN', album: o.album || '',
          artwork: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }]
        });
      } catch (e) {}
      set('play', function () { if (el) el.play().catch(function () {}); });
      set('pause', function () { if (el) el.pause(); });
      set('previoustrack', o.onPrev);
      set('nexttrack', o.onNext);
      set('stop', o.onStop);
    }

    /* いま鳴らしている途中か（一時停止中は含まない） */
    function busy() { return !!el && !el.paused && !el.ended; }
    /* ロック画面やイヤホンのボタンで一時停止している途中か */
    function paused() { return held; }
    /* 一時停止と再開。止めた位置から続く。鳴らしていなければ hold は false */
    function hold() {
      if (!el || !live) return false;
      pending = null;   /* 止めていた時間を、文と文の間の測定に入れない */
      held = true;
      el.pause();
      paintHeld();
      return true;
    }
    function resume() {
      if (!el || !held) return;
      held = false;
      paintHeld();
      var p = el.play();
      if (p && p.catch) p.catch(function () {});
    }

    return { play: play, gap: gap, stop: stop, preload: preload, session: session, busy: busy, paused: paused, hold: hold, resume: resume };
  })();

  /* 読み上げの一時停止と再開。録音（Clip）と端末の読み上げ（TTS）のどちらで鳴っていても同じに扱う */
  function isHeld() { return Clip.paused() || TTS.held(); }
  function holdPlay() { return Clip.hold() || TTS.hold(); }
  function resumePlay() {
    if (TTS.held()) { TTS.resume(); return; }
    TTS.cancel();   /* 単語の発音が残っていれば止める */
    Clip.resume();
  }
  /* 一時停止中の行の見た目（style.css の .held）。ロック画面から止めたときも同じ印になる */
  function paintHeld() {
    if (typeof document !== 'undefined' && document.documentElement && document.documentElement.classList) {
      document.documentElement.classList.toggle('held', isHeld());
    }
  }

  /* ---------- Gemini（語の文脈的な意味） ----------
     API キーはこの端末の localStorage にだけ置く。リポジトリは公開なので
     キーを同梱することはできない。Google Cloud 側で HTTP リファラを
     この Pages のドメインに制限しておくと、漏れたときの被害を抑えられる。 */
  var AI = (function () {
    var HOST = 'https://generativelanguage.googleapis.com/v1beta';
    var CACHE_MAX = 600;

    function cfg() {
      var c = read('gemini', {}) || {};
      return { key: c.key || '', model: c.model || 'gemini-3.5-flash' };
    }
    function setCfg(patch) {
      var c = cfg();
      for (var k in patch) c[k] = patch[k];
      write('gemini', c);
    }
    function enabled() { return !!cfg().key; }

    function cacheGet(k) { var c = read('gemini.cache', {}); return c[k] || null; }
    function cachePut(k, v) {
      var c = read('gemini.cache', {}) || {};
      c[k] = v;
      var keys = Object.keys(c);
      if (keys.length > CACHE_MAX) {
        keys.sort(function (a, b) { return (c[a].at || 0) - (c[b].at || 0); });
        keys.slice(0, keys.length - CACHE_MAX).forEach(function (x) { delete c[x]; });
      }
      write('gemini.cache', c);
    }

    /* 400 の details には、どのフィールドが悪いかが入っていることがある */
    function fieldsOf(j) {
      var det = (j && j.error && j.error.details) || [], out = [];
      for (var i = 0; i < det.length; i++) {
        if (!/BadRequest/.test(String(det[i]['@type'] || ''))) continue;
        var fv = det[i].fieldViolations || [];
        for (var k = 0; k < fv.length; k++) {
          out.push(String(fv[k].field || '') + (fv[k].description ? ': ' + fv[k].description : ''));
        }
      }
      return out.length ? ' / ' + out.join(' / ') : '';
    }

    function call(path, body) {
      var c = cfg();
      if (!c.key) return Promise.reject(new Error('APIキーが未設定です'));
      return fetch(HOST + path, {
        method: body ? 'POST' : 'GET',
        headers: body
          ? { 'Content-Type': 'application/json', 'x-goog-api-key': c.key }
          : { 'x-goog-api-key': c.key },
        body: body ? JSON.stringify(body) : undefined
      }).then(function (r) {
        return r.text().then(function (t) {
          var j = null;
          try { j = JSON.parse(t); } catch (e) {}
          if (!r.ok) {
            var msg = (j && j.error && j.error.message) || (r.status + ' ' + r.statusText);
            /* 400 はキーの問題とは限らない。リクエストの書き方をモデルが受け付けないときも
               同じ 400 で返る。ここで「キーが無効」と決めつけると原因を見失う。 */
            var keyBad = false;
            if (r.status === 401 || r.status === 403 || /api[ _-]?key/i.test(msg)) {
              keyBad = true;
              msg = 'キーが無効か権限がありません（' + msg + '）';
            } else if (r.status === 400) {
              msg = 'リクエストが通りませんでした（' + msg + fieldsOf(j) + '）';
            }
            if (r.status === 404) msg = 'モデル名が違うようです（' + msg + '）';
            var wait = 0;
            if (r.status === 429) {
              /* 429 は details に「どの枠に当たったか」と「何秒待てばよいか」が入っている。
                 ここを拾わないと、枠自体が無いのか呼びすぎただけなのかが区別できない。 */
              var det = (j && j.error && j.error.details) || [], q = [];
              for (var di = 0; di < det.length; di++) {
                var ty = String(det[di]['@type'] || '');
                if (/QuotaFailure/.test(ty)) {
                  var vs = det[di].violations || [];
                  for (var vi = 0; vi < vs.length; vi++) {
                    q.push(String(vs[vi].quotaId || vs[vi].quotaMetric || '') +
                      (vs[vi].quotaValue !== undefined ? '=' + vs[vi].quotaValue : ''));
                  }
                }
                if (/RetryInfo/.test(ty)) wait = parseFloat(String(det[di].retryDelay || '').replace('s', '')) || 0;
              }
              msg = '回数・割当の上限です（' + msg + (q.length ? ' / ' + q.join(', ') : '') +
                (wait ? ' / ' + wait + '秒待つ' : '') + '）';
            }
            var err = new Error(msg);
            err.status = r.status;
            err.keyBad = keyBad;
            err.retryAfter = wait;
            throw err;
          }
          return j;
        });
      });
    }

    /* generateContent が使えるモデルの一覧 */
    function models() {
      return call('/models').then(function (j) {
        return ((j && j.models) || [])
          .filter(function (m) { return (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0; })
          .map(function (m) { return { id: String(m.name || '').replace(/^models\//, ''), label: m.displayName || '' }; });
      });
    }

    /* ---- 応答の取り出し（lookup と翻訳で共用） ---- */

    /* 思考の断片（thought）は混ぜない。parts が複数に割れて返ることがあるので全部つなぐ */
    function pick(j) {
      var c = j && j.candidates && j.candidates[0];
      var parts = (c && c.content && c.content.parts) || [];
      var text = parts.filter(function (x) { return x && x.text && !x.thought; })
                      .map(function (x) { return x.text; }).join('');
      return { text: text, finish: (c && c.finishReason) || '' };
    }
    /* responseMimeType を指定していてもコードブロックで返ることがある */
    function unfence(t) {
      t = String(t || '').trim();
      var m = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
      return m ? m[1].trim() : t;
    }

    /* 考える枠の書き方はモデルによって違う。thinkingBudget: 0 を受け付けないモデルは
       400（Request contains an invalid argument.）を返すので、書き方を落としながら試す。
       短い JSON を返すだけなので、考える枠は少ないほど速くて安い。
         think 'budget': thinkingConfig.thinkingBudget = 0
         think 'low'   : thinkingConfig.thinkingLevel = 'low'
         think なし    : 指定しない（モデルの既定に任せる）
         plain         : JSON 指定も外し、素のテキストとして受けて自力で解釈する */
    var MODES = [{ think: 'budget' }, { think: 'low' }, {}, { plain: true }];

    /* 通った書き方はモデルごとに覚えておく。毎回1回目から試すと、
       受け付けないモデルでは呼び出しを1回ぶん無駄にしてしまう。 */
    function modeStart() {
      var m = read('gemini.mode', {}) || {};
      var i = m[cfg().model];
      return (typeof i === 'number' && i >= 0 && i < MODES.length) ? i : 0;
    }
    function modeRemember(i) {
      var m = read('gemini.mode', {}) || {};
      if (m[cfg().model] === i) return;
      m[cfg().model] = i;
      write('gemini.mode', m);
    }
    /* 覚えた書き方でも駄目だったら忘れる。次はまた1回目から試す */
    function modeForget() {
      var m = read('gemini.mode', {}) || {};
      if (m[cfg().model] === undefined) return;
      delete m[cfg().model];
      write('gemini.mode', m);
    }

    /* 1回ぶんの呼び出し。条件を変えながら generate から呼ばれる。
       maxOutputTokens は内部の思考でも消費されるため、余裕を持たせる。 */
    function genOnce(prompt, maxTokens, mode) {
      var gc = { temperature: 0.2, maxOutputTokens: maxTokens || 2048 };
      if (!mode.plain) gc.responseMimeType = 'application/json';
      if (mode.think === 'budget') gc.thinkingConfig = { thinkingBudget: 0 };
      else if (mode.think === 'low') gc.thinkingConfig = { thinkingLevel: 'low' };
      return call('/models/' + encodeURIComponent(cfg().model) + ':generateContent', {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: gc
      }).then(pick);
    }

    /* JSON で答えさせる。

       考えるモデルは、考えただけで本文を返さずに終わることがある
       （finishReason は STOP なのに中身が空）。同じ条件で引き直しても
       同じ結果になりやすいので、MODES の条件を変えながら試す。
       400 で弾かれたときも、書き方が合わないだけなので次の条件へ進む。
       キー・割当・モデル名の誤りは何度投げても同じなので、そこで止める。 */
    function generate(prompt, maxTokens, isOk) {
      var lastFinish = '', lastErr = null;

      function run(i) {
        if (i >= MODES.length) {
          modeForget();
          return Promise.reject(lastErr || new Error('答えが返りませんでした' +
            (lastFinish ? '（' + lastFinish + '／' + cfg().model + '）' : '（' + cfg().model + '）')));
        }
        return genOnce(prompt, maxTokens, MODES[i]).then(function (got) {
          if (got.finish) lastFinish = got.finish;
          var obj = null;
          try { obj = JSON.parse(unfence(got.text)); } catch (e) {}
          if (obj && (!isOk || isOk(obj))) { modeRemember(i); return obj; }
          lastErr = null;   /* 返ってはきたので、前の 400 より「空で返った」を伝える */
          return run(i + 1);
        }, function (err) {
          if (err && err.status === 400 && !err.keyBad) { lastErr = err; return run(i + 1); }
          /* 考える枠の指定を受け付けないモデルもある。その場合は外して続ける */
          if (/thinking|thought/i.test((err && err.message) || '')) { lastErr = err; return run(i + 1); }
          throw err;
        });
      }
      return run(modeStart());
    }

    /* 語と、それが入っている英文を渡して、意味と TOEIC 向けの一言を得る。
       構文の説明（「主語である」等）は読めば分かるので求めない。
       点に直結するのは言い換えとコロケーションなので、そこに絞る。 */
    function lookup(word, sentence, scope) {
      var key = 'v2|' + (scope || '') + '|' + String(word).toLowerCase() + '|' + String(sentence || '').slice(0, 60);
      var hit = cacheGet(key);
      if (hit) return Promise.resolve(hit);

      var prompt =
        'TOEIC 学習者向けに、次の英文に出てくる語を説明してください。\n\n' +
        '語: ' + word + '\n' +
        '英文: ' + sentence + '\n\n' +
        '出力は下記のキーを持つ JSON だけにしてください。\n' +
        '- pos: 品詞。名/動/形/副/前/接/熟 のいずれか\n' +
        '- base: 辞書の見出しになる形。動詞は原形、名詞は単数形。例 announced → announce。' +
        '元から見出しの形ならそのまま書く\n' +
        '- ja: この英文での意味。多義語ならこの文に当てはまる意味だけを書く。20字以内\n' +
        '- tip: TOEIC で再会したときに効くことを1つだけ。45字以内。' +
        '次の優先順で、最も価値の高いものを選ぶ。\n' +
        '  1. 言い換え（本文と選択肢で置き換わりやすい同義語）。例「≒ increase, rise」\n' +
        '  2. よく使う形（コロケーション・語法・とる前置詞）。例「raise rates ⇔ cut rates」\n' +
        '  3. 紛らわしい語との違い。例「rise は自動詞、raise は他動詞」\n' +
        '重要: 固有名詞や、中学レベルで多義でもない語のように、書くべきことが無い場合は ' +
        'tip を空文字にしてください。無理に埋めないこと。' +
        '構文上の役割（主語・目的語など）の説明は読めば分かるので書かないこと。';

      return generate(prompt, 2048, function (o) { return o.ja || o.tip; })
        .then(function (o) {
          var out = { pos: o.pos || '', base: typeof o.base === 'string' ? o.base.trim() : '', ja: o.ja || '', tip: o.tip || '', at: Date.now() };
          cachePut(key, out);
          return out;
        });
    }

    /* ---- 音声合成（Gemini TTS） ----
       返るのは 24kHz モノラル 16bit の生PCM。WAV ヘッダーを付けて鳴らす。
       複数話者は1回の呼び出しで最大2人までなので、3人以上は1行ずつ作って繋ぐ。
       アクセント（米・英・豪）は指定できない。
       3.8 からは text を一字一句そのまま読むので、読み方の指示は style に分け、
       会話は1行ずつ part にして speaker を付ける（tools/tts-lib.js と同じ）。 */

    var TTS_MODEL = 'gemini-3.8-flash-tts';
    /* 2026-12-18 に止まったプレビュー版。設定に残っていても使わない */
    var TTS_RETIRED = /^gemini-[\d.]+-(flash|pro)-(preview-tts|tts-preview)$/;
    var TTS_VOICES = { M: 'Puck', W: 'Kore', M2: 'Charon', W2: 'Leda' };
    var PCM_RATE = 24000;

    function ttsCfg() {
      var c = read('gemini', {}) || {};
      return {
        model: (c.ttsModel && !TTS_RETIRED.test(c.ttsModel)) ? c.ttsModel : TTS_MODEL,
        voices: c.ttsVoices || TTS_VOICES
      };
    }

    function b64ToBytes(b64) {
      var s = atob(b64), n = s.length, out = new Uint8Array(n);
      for (var i = 0; i < n; i++) out[i] = s.charCodeAt(i);
      return out;
    }

    /* 生PCM の断片をつないで WAV にする */
    function wavBlob(parts) {
      var total = parts.reduce(function (n, p) { return n + p.length; }, 0);
      var buf = new ArrayBuffer(44 + total);
      var dv = new DataView(buf);
      function str(o, s) { for (var i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); }
      var ch = 1, bits = 16;
      str(0, 'RIFF'); dv.setUint32(4, 36 + total, true); str(8, 'WAVE');
      str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
      dv.setUint16(22, ch, true); dv.setUint32(24, PCM_RATE, true);
      dv.setUint32(28, PCM_RATE * ch * bits / 8, true);
      dv.setUint16(32, ch * bits / 8, true); dv.setUint16(34, bits, true);
      str(36, 'data'); dv.setUint32(40, total, true);
      var u8 = new Uint8Array(buf), off = 44;
      parts.forEach(function (p) { u8.set(p, off); off += p.length; });
      return new Blob([buf], { type: 'audio/wav' });
    }

    /* TTS は無料枠だと分あたりの回数がごく小さい。連続で投げると 429 になるので、
       呼び出しの間隔を空け、それでも詰まったら API が言う秒数だけ待って1度やり直す。 */
    var TTS_GAP = 1500;
    var ttsLast = 0;

    function sleep(ms) {
      return new Promise(function (res) { setTimeout(res, ms); });
    }

    /* req は { text, style } か { turns: [{ speaker, text }], style } */
    function ttsParts(req) {
      function meta(extra) {
        var m = {};
        Object.keys(extra || {}).forEach(function (k) { m[k] = extra[k]; });
        if (req.style) m.style = req.style;
        return m;
      }
      if (req.turns) {
        return req.turns.map(function (t) { return { text: t.text, speech_metadata: meta({ speaker: t.speaker }) }; });
      }
      return [req.style ? { text: req.text, speech_metadata: meta({}) } : { text: req.text }];
    }

    /* 3.8 は既定で WAV（ヘッダー付き）を返す。生PCM を頼んでいるが、
       ヘッダー付きで返っても二重にならないよう data 部分だけ取り出す */
    function pcmOf(u8) {
      function tag(o) { return String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]); }
      if (u8.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return u8;
      var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), o = 12;
      while (o + 8 <= u8.length) {
        var n = dv.getUint32(o + 4, true);
        if (tag(o) === 'data') return u8.subarray(o + 8, o + 8 + n);
        o += 8 + n + (n & 1);
      }
      throw new Error('音声の形式が読めませんでした');
    }

    function ttsOnce(req, speechConfig) {
      return sleep(Math.max(0, TTS_GAP - (Date.now() - ttsLast))).then(function () {
        ttsLast = Date.now();
        return call('/models/' + encodeURIComponent(ttsCfg().model) + ':generateContent', {
          contents: [{ role: 'user', parts: ttsParts(req) }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: speechConfig,
            responseFormat: { audio: { mimeType: 'AUDIO_L16', sampleRate: PCM_RATE } }
          }
        });
      }).then(function (j) {
        var c = j && j.candidates && j.candidates[0];
        var parts = (c && c.content && c.content.parts) || [];
        var d = null;
        parts.forEach(function (pt) { if (!d && pt && pt.inlineData && pt.inlineData.data) d = pt.inlineData.data; });
        if (!d) throw new Error('音声が返りませんでした' + (c && c.finishReason ? '（' + c.finishReason + '）' : ''));
        return pcmOf(b64ToBytes(d));
      });
    }

    function ttsCall(req, speechConfig) {
      return ttsOnce(req, speechConfig).catch(function (e) {
        if (!e || e.status !== 429) throw e;
        return sleep(Math.max(e.retryAfter || 0, 8) * 1000).then(function () {
          return ttsOnce(req, speechConfig);
        });
      });
    }

    /* 会話を「同時に出てくる話者が2人までのかたまり」に切る。
       1回の呼び出しで指定できる声は2人までなので、3人会話でも
       1行ずつではなくこの単位で作れば呼び出し回数がぐっと減る。 */
    function chunkBySpeaker(lines) {
      var out = [], cur = [], seen = [];
      lines.forEach(function (l) {
        if (seen.indexOf(l.tag) < 0 && seen.length >= 2) {
          out.push({ lines: cur, tags: seen });
          cur = []; seen = [];
        }
        if (seen.indexOf(l.tag) < 0) seen.push(l.tag);
        cur.push(l);
      });
      if (cur.length) out.push({ lines: cur, tags: seen });
      return out;
    }

    function chunkAudio(chunk, voices) {
      /* 話者が1人だけのかたまりは multiSpeaker が使えないので単独指定にする */
      if (chunk.tags.length < 2) {
        return ttsCall({ text: TTS.forSpeech(chunk.lines.map(function (l) { return l.en; }).join(' ')),
          style: 'natural, as part of a conversation, at a steady pace' },
          { voiceConfig: { prebuiltVoiceConfig: { voiceName: voices[chunk.tags[0]] || 'Kore' } } });
      }
      return ttsCall({
        style: 'natural, at a steady pace suitable for an English listening test',
        turns: chunk.lines.map(function (l) { return { speaker: l.tag, text: TTS.forSpeech(l.en) }; })
      }, {
          multiSpeakerVoiceConfig: {
            speakerVoiceConfigs: chunk.tags.map(function (t) {
              return { speaker: t, voiceConfig: { prebuiltVoiceConfig: { voiceName: voices[t] || 'Kore' } } };
            })
          }
        });
    }

    /* lines: [{tag, en}] → WAV の Blob。onProgress(done, total) で進み具合を知らせる */
    function conversationAudio(lines, speakers, onProgress) {
      var v = ttsCfg().voices;
      var report = onProgress || function () {};
      var chunks = chunkBySpeaker(lines || []);
      var out = [];

      report(0, chunks.length);
      return chunks.reduce(function (chain, c, i) {
        return chain.then(function () {
          return chunkAudio(c, v).then(function (b) {
            out.push(b);
            report(i + 1, chunks.length);
          });
        });
      }, Promise.resolve()).then(function () { return wavBlob(out); });
    }

    /* 何回の呼び出しになるか。試聴の前に画面に出す */
    function audioCalls(lines) {
      return chunkBySpeaker(lines || []).length;
    }

    /* 背景解説（日本語）を英語に書き直す。段落ごとの配列で返す。
       一度訳したら端末に残すので、同じ教材で2度目は通信しない。 */
    function toEnglish(texts, scope) {
      var store = read('gemini.bg', {}) || {};
      var k = String(scope || '') + '|' + texts.length;
      if (store[k] && store[k].length === texts.length) return Promise.resolve(store[k]);

      var prompt =
        'TOEIC 学習者向けの読み物として、次の日本語の解説を英語に書き直してください。\n\n' +
        '条件:\n' +
        '- 直訳ではなく、同じ内容を自然な英語で書く\n' +
        '- 1文の平均は18語前後。関係代名詞は1文に1つまで。解説だからといって難しくしない\n' +
        '- 段落の数と順番は変えない。1つの段落を分割も結合もしない\n' +
        '- 固有名詞と数字はそのまま使う\n\n' +
        '出力は、各段落の英文を順番に並べた JSON 配列だけ。前後に説明を付けないこと。\n' +
        '例: ["First paragraph in English.", "Second paragraph in English."]\n\n' +
        texts.map(function (t, i) { return '[' + (i + 1) + ']\n' + t; }).join('\n\n');

      return generate(prompt, 4096, function (o) { return Array.isArray(o) && o.length === texts.length; })
        .then(function (arr) {
          store[k] = arr;
          write('gemini.bg', store);
          return arr;
        });
    }

    return { cfg: cfg, setCfg: setCfg, enabled: enabled, models: models, lookup: lookup,
             toEnglish: toEnglish, ttsCfg: ttsCfg, wavBlob: wavBlob, conversationAudio: conversationAudio,
             audioCalls: audioCalls };

  })();

  /* ---------- 画面部品（全ページ共有） ---------- */

  function modal(html, onMount) {
    var bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = '<div class="modal">' + html + '</div>';
    bg.addEventListener('click', function (e) { if (e.target === bg) bg.remove(); });
    document.body.appendChild(bg);
    if (onMount) onMount(bg);
    return bg;
  }

  /* 音声と Gemini の設定。どのページからも同じものを開く。
     ページ固有の項目は extraHTML / extraButtons / onMount で足す。 */
  function openSettings(opts) {
    opts = opts || {};
    var s = Settings.all();

    var voiceHTML =
      '<hr class="sep">' +
      '<h2>読み上げ</h2>' +
      '<label class="field"><span>音声</span>' +
        '<select id="cfgVoice"><option value="">自動で選ぶ</option></select></label>' +
      '<div class="small muted" id="cfgVoiceInfo" style="margin:-6px 0 12px"></div>' +
      '<label class="field"><span>速度 <b id="cfgRateV">' + Number(s.rate).toFixed(2) + '</b></span>' +
        '<input type="range" id="cfgRate" min="0.6" max="1.2" step="0.05" value="' + s.rate + '"></label>' +
      '<div class="tool-row"><button class="btn btn-sm" id="cfgTest">🔊 テスト再生</button></div>';

    var aiHTML =
      '<hr class="sep">' +
      '<h2>語の意味（Gemini）</h2>' +
      '<p class="small muted" style="margin:-6px 0 10px">語をタップしたとき、その文での使われ方を Gemini に尋ねます。' +
        '背景の英訳にも使います。キーは<b>この端末にだけ</b>保存され、GitHub には入りません。' +
        'Google Cloud 側で HTTP リファラを <code>neon-000p.github.io</code> に制限しておくと安全です。</p>' +
      '<label class="field"><span>API キー</span>' +
        '<input type="password" id="gKey" placeholder="AIza…" autocomplete="off" value="' + esc(AI.cfg().key) + '"></label>' +
      '<label class="field"><span>モデル</span><select id="gModel"></select></label>' +
      '<div class="tool-row"><button class="btn btn-sm" id="gFetch">モデル一覧を取得</button>' +
        '<button class="btn btn-sm" id="gTest">動作テスト</button>' +
        '<button class="btn btn-sm" id="gClear">キーを消す</button></div>' +
      '<div class="small muted" id="gInfo" style="margin-top:8px"></div>';

    /* ログイン状態をいちばん先に確かめられるよう、同期を先頭に置く。
       各節に見出しがあるので、全体の「設定」という見出しは置かない */
    var syncHTML =
      '<h2>端末間の同期</h2>' +
      '<div id="syncBox"></div>';

    var curPal = PALETTES.some(function (x) { return x.id === Settings.get('palette'); }) ? Settings.get('palette') : DEFAULT_PALETTE, curMode = Settings.get('mode') || 'auto';
    var viewHTML =
      '<hr class="sep">' +
      '<h2>表示</h2>' +
      '<div class="field"><span>配色</span></div>' +
      '<div class="pal-grid" id="cfgPal">' + PALETTES.map(function (p) {
        return '<button class="pal" data-p="' + p.id + '" aria-pressed="' + (p.id === curPal) + '">' +
          '<span class="sw" style="background:linear-gradient(135deg,' + p.light + ' 50%,' + p.dark + ' 50%)"></span>' +
          esc(p.name) + '</button>';
      }).join('') + '</div>' +
      '<div class="field"><span>明るさ</span></div>' +
      '<div class="seg" id="cfgMode">' + MODES.map(function (m) {
        return '<button data-m="' + m.id + '" aria-pressed="' + (m.id === curMode) + '">' + m.name + '</button>';
      }).join('') + '</div>' +
      '<p class="small muted" style="margin:-4px 0 0">「自動」は端末の設定（ダークモード）に合わせます。</p>';

    return modal(
      syncHTML + viewHTML + voiceHTML + aiHTML +
      (opts.extraHTML ? '<hr class="sep">' + opts.extraHTML : '') +
      '<div id="accBox"></div>' +
      '<hr class="sep">' +
      '<div class="tool-row">' + (opts.extraButtons || '') +
        '<button class="btn btn-sm" id="cfgClose">閉じる</button></div>',
      function (bg) {
        /* --- 表示（押したらすぐ当てる） --- */
        function pick(boxId, attr, key) {
          var box = bg.querySelector(boxId);
          box.addEventListener('click', function (e) {
            var b = e.target.closest('button');
            if (!b || !box.contains(b)) return;
            Settings.set(key, b.getAttribute(attr));
            Theme.apply();
            Array.prototype.forEach.call(box.querySelectorAll('button'), function (x) {
              x.setAttribute('aria-pressed', String(x === b));
            });
          });
        }
        pick('#cfgPal', 'data-p', 'palette');
        pick('#cfgMode', 'data-m', 'mode');

        /* --- 音声 --- */
        var sel = bg.querySelector('#cfgVoice');
        TTS.onReady(function () {
          var list = TTS.ranked();
          list.forEach(function (v) {
            var o = document.createElement('option');
            o.value = v.voiceURI;
            o.textContent = v.name + '（' + v.lang + '・' + TTS.label(v) + '）';
            if (v.voiceURI === s.voiceURI) o.selected = true;
            sel.appendChild(o);
          });
          var auto = TTS.pickDefault();
          bg.querySelector('#cfgVoiceInfo').innerHTML =
            list.length
              ? '品質の高い順に並べています。自動では <b>' + esc(auto ? auto.name : '') + '</b> を使います。' +
                '<br>通信が不安定な場所で使うなら「端末内」の音声を選んでおくと確実です。'
              : '英語の音声が見つかりません。端末の音声データを確認してください。';
        });
        sel.onchange = function () { Settings.set('voiceURI', sel.value); };

        var rate = bg.querySelector('#cfgRate');
        rate.oninput = function () {
          Settings.set('rate', parseFloat(rate.value));
          bg.querySelector('#cfgRateV').textContent = parseFloat(rate.value).toFixed(2);
        };
        bg.querySelector('#cfgTest').onclick = function () {
          TTS.speak('The shipment will arrive at the warehouse on Friday.', { rate: Settings.get('rate'), aside: true });
        };

        /* --- Gemini --- */
        var gKey = bg.querySelector('#gKey'),
            gModel = bg.querySelector('#gModel'),
            gInfo = bg.querySelector('#gInfo');

        function fillModels(list) {
          var cur = AI.cfg().model;
          gModel.innerHTML = '';
          if (!list.some(function (m) { return m.id === cur; })) {
            list = [{ id: cur, label: '（現在の設定）' }].concat(list);
          }
          list.forEach(function (m) {
            var o = document.createElement('option');
            o.value = m.id;
            o.textContent = m.id + (m.label ? '　' + m.label : '');
            if (m.id === cur) o.selected = true;
            gModel.appendChild(o);
          });
        }
        fillModels([]);

        gKey.onchange = function () {
          AI.setCfg({ key: gKey.value.trim() });
          gInfo.textContent = gKey.value.trim() ? 'キーを保存しました。' : 'キーを消しました。';
        };
        gModel.onchange = function () { AI.setCfg({ model: gModel.value }); };
        bg.querySelector('#gFetch').onclick = function () {
          AI.setCfg({ key: gKey.value.trim() });
          gInfo.textContent = '取得中…';
          AI.models().then(function (list) {
            fillModels(list);
            gInfo.textContent = list.length + ' 件のモデルが使えます。flash 系が速くて安価です。';
          }).catch(function (e) { gInfo.textContent = '取得できません: ' + (e.message || e); });
        };
        bg.querySelector('#gTest').onclick = function () {
          AI.setCfg({ key: gKey.value.trim(), model: gModel.value });
          gInfo.textContent = 'テスト中…';
          AI.lookup('hike', 'A Reuters poll of 68 economists found that 97% now expect a hike.', 'test')
            .then(function (r) { gInfo.textContent = 'OK: hike（' + r.pos + '）' + r.ja + (r.tip ? ' ／ ' + r.tip : ''); })
            .catch(function (e) { gInfo.textContent = '失敗: ' + (e.message || e); });
        };
        bg.querySelector('#gClear').onclick = function () {
          AI.setCfg({ key: '' }); gKey.value = ''; gInfo.textContent = 'キーを消しました。';
        };

        /* --- 同期 --- */
        var syncBox = bg.querySelector('#syncBox');
        function drawSync() {
          if (!bg.isConnected) { global.removeEventListener('toeic:syncstate', drawSync); return; }
          var st = Sync.status(), html;
          /* ホームと同じ色の小さな札で、いまの状態を添える */
          var l = Sync.look();
          var pill = l ? '<span class="sync-pill sync-mini ' + l[0] + '"><span class="dot"></span>' + l[1] + '</span> ' : '';
          if (!st.configured) {
            html = '<p class="small muted" style="margin:-6px 0 0">まだ使えません。README の「端末間の同期」の手順で ' +
              'Firebase の設定値を <code>core.js</code> に入れると、Google でログインできるようになります。</p>';
          } else if (!st.available) {
            html = '<p class="small muted" style="margin:-6px 0 0">ファイルを直接開いているときは使えません' +
              '（GitHub Pages 上で使えます）。</p>';
          } else if (!st.account) {
            html = '<p style="margin:-6px 0 8px">' + pill + '</p>' +
              '<p class="small muted" style="margin:0 0 10px">Google でログインすると、学習記録・語彙帳・設定を' +
              'ほかの端末と共有します。Gemini の API キーは共有しません（端末ごとに入力）。</p>' +
              '<div class="tool-row"><button class="btn btn-sm btn-primary" id="syncIn">Google でログイン</button></div>';
          } else {
            var line = st.phase === 'busy' ? '同期中…'
              : st.phase === 'error' ? '同期できません: ' + esc(st.msg)
              : st.phase === 'offline' ? esc(st.msg)
              : st.last ? '最終同期 ' + esc(new Date(st.last).toLocaleString('ja-JP',
                  { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))
              : 'まだ同期していません';
            html = '<p class="small" style="margin:-6px 0 4px">' + pill + '<b>' + esc(st.account.email || st.account.name) + '</b></p>' +
              '<p class="small muted" style="margin:0 0 10px">' + line + '</p>' +
              '<div class="tool-row"><button class="btn btn-sm" id="syncNow">今すぐ同期</button>' +
                '<button class="btn btn-sm" id="syncOut">ログアウト</button></div>' +
              '<p class="small muted" style="margin:8px 0 0">ログアウトしても、この端末の記録は消えません。</p>';
          }
          syncBox.innerHTML = html;
          /* 取り消せない操作なので、よく押すボタンから離して設定の一番下に置く */
          bg.querySelector('#accBox').innerHTML = st.configured && st.available && st.account
            ? '<hr class="sep"><h2>アカウント</h2>' +
              '<p class="small muted" style="margin:-6px 0 10px">Google アカウントの登録と、サーバーに保存した' +
                '学習記録・語彙帳・設定を削除します。元に戻せません。</p>' +
              '<div class="tool-row"><button class="btn btn-sm btn-danger" id="accDel">アカウントを削除</button></div>'
            : '';
        }
        drawSync();
        global.addEventListener('toeic:syncstate', drawSync);
        syncBox.addEventListener('click', function (e) {
          var id = e.target.id;
          if (id === 'syncIn') {
            e.target.disabled = true;
            Sync.signIn().catch(function (err) {
              e.target.disabled = false;
              if (err && (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request')) return;
              toast('ログインできません: ' + ((err && (err.code || err.message)) || err), 3000);
            });
          } else if (id === 'syncNow') {
            Sync.run();
          } else if (id === 'syncOut') {
            Sync.signOut().then(function () { toast('ログアウトしました'); });
          }
        });
        bg.querySelector('#accBox').addEventListener('click', function (e) {
          if (e.target.id === 'accDel') confirmDelete();
        });
        function confirmDelete() {
          var acc = Sync.status().account || {};
          modal('<h2>アカウントを削除</h2>' +
            '<p style="margin:0 0 10px"><b>' + esc(acc.email || acc.name || '') + '</b> の登録と、' +
              'サーバーに保存した学習記録・語彙帳・設定を削除します。<b>元に戻せません。</b></p>' +
            '<p class="small muted" style="margin:0 0 10px">本人の確認のため、もう一度 Google でログインしてもらいます。' +
              'ほかの端末にある記録はその端末に残ります（そこで再びログインすると、新しいアカウントとして送られます）。</p>' +
            '<label class="check"><input type="checkbox" id="accLocal"> この端末の記録も消す（API キーは残ります）</label>' +
            '<div class="tool-row" style="margin-top:14px"><button class="btn btn-sm" id="accNo">やめる</button>' +
              '<button class="btn btn-sm btn-danger" id="accYes">削除する</button></div>',
            function (c) {
              c.querySelector('#accNo').onclick = function () { c.remove(); };
              var yes = c.querySelector('#accYes');
              yes.onclick = function () {
                var clearLocal = c.querySelector('#accLocal').checked;
                yes.disabled = true;
                Sync.deleteAccount({ clearLocal: clearLocal }).then(function () {
                  c.remove();
                  toast('アカウントを削除しました', 2500);
                  /* 手元の記録を消したときは、画面を新しい状態で描き直す */
                  if (clearLocal) setTimeout(function () { location.reload(); }, 1200);
                }, function (err) {
                  yes.disabled = false;
                  var code = err && err.code;
                  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return;
                  toast(code === 'auth/user-mismatch'
                    ? 'ログイン中のアカウント（' + (acc.email || '') + '）を選んでください'
                    : '削除できませんでした: ' + ((err && (code || err.message)) || err), 4000);
                });
              };
            });
        }

        if (opts.onMount) opts.onMount(bg);
        bg.querySelector('#cfgClose').onclick = function () { bg.remove(); };
      }
    );
  }

  /* ---------- 版の印 ----------
     tools/bump-assets.js が各ページの <meta name="app-build"> に書き込む。
     ホームに小さく出して、push した内容が配信されたかを目で確かめるため。 */
  function build() {
    var m = document.querySelector('meta[name="app-build"]');
    var v = m && m.getAttribute('content');
    return v && v !== 'dev' ? v : 'dev';
  }

  /* ---------- ユーティリティ ---------- */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  /* 英文を「語」と「それ以外」に分解する。奇数番目が語。 */
  function splitWords(text) {
    return String(text || '').split(/([A-Za-z][A-Za-z'’-]*)/);
  }
  function reEsc(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /* 1語ずつ包む。語注の見出しと一致する語には印を付ける */
  function markupWords(text, glossary) {
    var parts = splitWords(text), out = '';
    for (var i = 0; i < parts.length; i++) {
      if (i % 2 === 1) {
        var w = parts[i], k = w.toLowerCase();
        var hit = glossary && Object.prototype.hasOwnProperty.call(glossary, k);
        out += '<span class="w' + (hit ? ' has-gloss' : '') + '" data-w="' + esc(k) +
               '" data-raw="' + esc(w) + '">' + esc(w) + '</span>';
      } else {
        out += esc(parts[i]);
      }
    }
    return out;
  }

  /* 英文を語注つき HTML にする。glossary のキーは小文字表層形。

     語注の半分以上は `put together` のような2語以上のまとまりなので、
     1語ずつ包むだけだと、その見出しにタップで届かない（put を押しても
     「語注はありません」になる）。先にまとまりを丸ごと1つの塊として包み、
     残りを1語ずつ包む。長い見出しから先に当てるので、`at no charge` の中の
     `charge` だけが別に拾われることはない。 */
  function markupEnglish(text, glossary) {
    var keys = glossary
      ? Object.keys(glossary).filter(function (k) { return /\s/.test(k); })
      : [];
    if (!keys.length) return markupWords(text, glossary);

    keys.sort(function (a, b) { return b.length - a.length; });
    var re = new RegExp('(' + keys.map(reEsc).join('|') + ')', 'gi');
    var src = String(text || ''), out = '', last = 0, m;

    while ((m = re.exec(src))) {
      var head = src.charAt(m.index - 1), tail = src.charAt(m.index + m[0].length);
      /* 語の途中に当たった場合は見送る（`no charge` が `nothing charge` を拾う等） */
      if (/[A-Za-z]/.test(head) || /[A-Za-z]/.test(tail)) continue;
      out += markupWords(src.slice(last, m.index), glossary);
      out += '<span class="w has-gloss phrase" data-w="' + esc(m[0].toLowerCase()) +
             '" data-raw="' + esc(m[0]) + '">' + esc(m[0]) + '</span>';
      last = m.index + m[0].length;
    }
    return out + markupWords(src.slice(last), glossary);
  }
  /* 教材に通し番号を振る。古いものから 1、2、… とし、返すのは新しい順。
     index.json に no があればそれを使う（あとから過去分を足しても番号がずれない）。
     ホームと一覧ページで同じ番号を出すため、ここに置いて共有する。 */
  function numberSets(items) {
    var list = (items || []).slice();
    var key = function (x) { return (x.date || '') + ' ' + (x.time || '') + ' ' + (x.id || ''); };
    list.sort(function (a, b) { return key(a).localeCompare(key(b)); });
    list.forEach(function (it, i) { if (!it.no) it.no = i + 1; });
    list.reverse();
    return list;
  }

  /* ================= 選択して意味を引く =================
     単語は1タップで引けるが、熟語はタップでは指せない。
     文中をなぞって選ぶと「意味」のボタンが浮き、押すと語注と同じ形で出る。

     単語タップとは競合しない。選択が残っている間は、各ページ側で
     タップを無視するようにしている。 */

  var SEL_MIN = 2;      /* これより短い選択は相手にしない */
  var SEL_MAX = 60;     /* 段落ごと投げられても意味が薄く、通信も無駄 */

  function selectionText() {
    var sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    var text = String(sel).replace(/\s+/g, ' ').trim();
    if (text.length < SEL_MIN || text.length > SEL_MAX) return null;
    if (!/[A-Za-z]/.test(text)) return null;
    return { text: text, range: sel.getRangeAt(0) };
  }

  /* 空所は下線の絵だけで文字を持たないので、_____ に置き換える。
     そのままだと、語が抜けた文を Gemini に渡したり例文にしたりしてしまう */
  function fillBlanks(c) {
    Array.prototype.forEach.call(c.querySelectorAll('.blank'), function (x) { x.textContent = ' _____ '; });
  }

  /* 語義を文脈つきで引くために渡す1文。和訳や小さな注は落とす */
  function textOf(host) {
    var c = host.cloneNode(true);
    fillBlanks(c);
    Array.prototype.forEach.call(c.querySelectorAll('.j, .tag, .small, .muted, .hint'),
      function (x) { x.remove(); });
    return (c.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  }

  /* 選択した場所の1文。語義を文脈つきで引くために渡す */
  function contextOfRange(range, selector) {
    var n = range.commonAncestorContainer;
    if (n.nodeType !== 1) n = n.parentNode;
    var host = n.closest ? n.closest(selector) : null;
    if (!host) return String(range).replace(/\s+/g, ' ').trim();
    var c = host.cloneNode(true);
    fillBlanks(c);
    Array.prototype.forEach.call(c.querySelectorAll('.j, .small, .muted, .hint'), function (x) { x.remove(); });
    return (c.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  }

  /* root の中で語をタップするか、なぞって選ぶと「意味」のボタンを出す。
     押して初めて語義を引く。触れただけで出てしまうと、引くつもりのない語で
     照会が走る（通信も消費する）ので、必ずこのボタンを1つ挟む。
     opts: { ctx: 文を探すセレクタ, onPick: function (text, ctx, rect),
             seek: { row: 対訳の1行のセレクタ, go: function (i) } }
     seek を渡すと、読み上げの間は行のタップが次の働きになる。読み上げ中の行は .play で見分ける。
       再生中   … 読み上げ中の行なら一時停止し、押した語の「意味」ボタンを出す。ほかの行ならそこから再生
       一時停止中 … 止めた行なら続きから再生。ほかの行は止まっているときと同じ（語の「意味」） */
  function watchSelection(root, opts) {
    if (!root || root.dataset.selWatch) return;
    root.dataset.selWatch = '1';

    var btn = null, timer = null, mark = null, pick = null, pressing = false;

    function hide() {
      if (mark) { mark.classList.remove('open'); mark = null; }
      if (btn) { btn.remove(); btn = null; }
      pick = null;
    }

    /* ボタンは、指した語句のそばに出す。離れた場所に出ると、何について
       聞いているのかが分からなくなるため。

       ただし、なぞって選んだときは端末の選択メニュー（翻訳・コピー・共有）が
       選択のすぐ上か下に出る。ブラウザが描くもので重なり順を指定できないので、
       ぶつからない側へ回り込む。どのページも上にヘッダーが貼り付いていて、
       本文はその下からしか始まらない。つまり選択の上には必ず余裕があり、
       端末のメニューはほぼ必ず上に出るので、こちらは下に置けばぶつからない。
       語をタップしたときはメニューが出ないので、読みの流れを遮らない上に置く。 */
    var GAP = 10;   /* 語句とボタンの間 */
    var EDGE = 8;   /* 画面の端との間 */

    function place(rect, hasMenu) {
      var vw = document.documentElement.clientWidth;
      var vh = document.documentElement.clientHeight;
      var h = btn.offsetHeight || 36;
      var w = btn.offsetWidth || 96;
      var above = rect.top - h - GAP;
      var below = rect.bottom + GAP;
      var fitsAbove = above >= EDGE;
      var fitsBelow = below + h <= vh - EDGE;
      var top;

      if (hasMenu) top = fitsBelow ? below : above;
      else top = fitsAbove ? above : below;

      top = Math.max(EDGE, Math.min(top, vh - h - EDGE));
      var left = Math.max(EDGE, Math.min(rect.left + rect.width / 2 - w / 2, vw - w - EDGE));

      btn.style.position = 'fixed';
      btn.style.bottom = '';
      btn.style.right = '';
      btn.style.top = top + 'px';
      btn.style.left = left + 'px';
    }

    function ensure() {
      if (btn) return;
      btn = document.createElement('button');
      btn.className = 'sel-btn';
      btn.type = 'button';
      btn.innerHTML = '<span>意味</span><span class="sw"></span>';
      /* 指で押している間は、選択が消えてもボタンを引っ込めない。
         触れた時点で端末は選択を解除するので、その知らせ（selectionchange）で
         消してしまうと、押し切る前にボタンが無くなる。 */
      btn.addEventListener('pointerdown', function () {
        pressing = true;
        setTimeout(function () { pressing = false; }, 1500);   /* 押しそこねたとき用 */
      });
      /* touchstart で preventDefault してはいけない。指で触ったときに
         click が起きなくなり、ボタンがまったく反応しなくなる。
         マウスのほうは、押した瞬間に選択が消えるのを止めておく。 */
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function () {
        pressing = false;
        if (!pick) { hide(); return; }
        var got = pick;
        hide();
        if (opts && opts.onPick) opts.onPick(got.text, got.ctx, got.rect);
      });
      document.body.appendChild(btn);
    }

    /* text をボタンに載せて出す。押されたときに onPick へ渡すものを覚えておく。
       hasMenu: なぞって選んだとき（端末の選択メニューが出ている）は true */
    function offer(text, ctx, rect, hasMenu) {
      ensure();
      pick = { text: text, ctx: ctx, rect: rect };
      btn.querySelector('.sw').textContent = text;
      place(rect, hasMenu);
    }

    /* なぞって選んだとき */
    function fromSelection() {
      var got = selectionText();
      /* タップで出したボタンと、いま押されているボタンは消さない */
      if (!got) { if (!mark && !pressing) hide(); return; }

      var n = got.range.commonAncestorContainer;
      if (n.nodeType !== 1) n = n.parentNode;
      if (!root.contains(n)) { hide(); return; }

      var rect = got.range.getBoundingClientRect();
      if (!rect || !rect.width) { hide(); return; }

      if (mark) { mark.classList.remove('open'); mark = null; }
      offer(got.text, contextOfRange(got.range, (opts && opts.ctx) || 'p, div'), rect, true);
    }

    /* 読み上げの間の、対訳の行のタップ。ここで用が済んだら true。
       一時停止したときは false を返し、続けて語の「意味」ボタンを出させる */
    function seekTap(t) {
      var s = opts && opts.seek;
      var row = s && t.closest ? t.closest(s.row) : null;
      if (!row || t.closest('button, a') || !root.querySelector(s.row + '.play')) return false;
      var on = row.classList.contains('play');
      if (isHeld()) {
        if (!on) return false;
        hide();
        resumePlay();
        return true;
      }
      if (on && holdPlay()) return false;
      hide();
      s.go(+row.dataset.i);
      return true;
    }

    /* 語（または語注の見出しになっているまとまり）をタップしたとき。
       ここでは語義を出さない。ボタンを出すところまで。 */
    root.addEventListener('click', function (e) {
      /* なぞって選んでいる最中と、選び終えた直後は、その選択のほうを優先する。
         2語以上をなぞると、離した時点の click は語ではなく行そのものに届く。
         ここで引っ込めると、選んだ直後にボタンが消えてしまう。 */
      var sel = window.getSelection && window.getSelection();
      if (sel && !sel.isCollapsed) return;
      if (seekTap(e.target)) return;
      var w = e.target.closest ? e.target.closest('.w') : null;
      if (!w) { hide(); return; }

      var same = (mark === w);
      hide();
      if (same) return;   /* 同じ語をもう一度押したら引っ込める */
      mark = w;
      w.classList.add('open');
      var host = w.closest((opts && opts.ctx) || 'p, div');
      var ctx = host ? textOf(host) : (w.dataset.raw || w.textContent);
      offer(w.dataset.raw || w.textContent, ctx, w.getBoundingClientRect(), false);
    });

    /* 画面の他の場所を触ったら引っ込める */
    document.addEventListener('click', function (e) {
      if (!btn) return;
      if (e.target.closest('.sel-btn') || root.contains(e.target)) return;
      hide();
    }, true);

    function later(ms) {
      clearTimeout(timer);
      timer = setTimeout(fromSelection, ms);
    }

    document.addEventListener('selectionchange', function () { later(150); });

    /* なぞり終わりをここでも拾う。Edge はマウスを離したあとに selectionchange を
       出さないことがあり、それだけに任せるとボタンが出ないまま終わる。 */
    document.addEventListener('mouseup', function () { later(60); });
    document.addEventListener('touchend', function () { later(60); });

    /* スクロールでは消さずに置き直す。Edge は選択を確定した直後にわずかに
       スクロールすることがあり、消す作りだと出したそばから消えていた。
       指した語句が画面の外へ出たときだけ引っ込める。 */
    function follow() {
      if (!btn || pressing) return;
      var rect = null;
      if (mark) rect = mark.getBoundingClientRect();
      else {
        var got = selectionText();
        if (got) rect = got.range.getBoundingClientRect();
      }
      if (!rect || !rect.width) return;
      if (rect.bottom < 0 || rect.top > document.documentElement.clientHeight) { hide(); return; }
      if (pick) pick.rect = rect;
      place(rect, !mark);
    }
    window.addEventListener('scroll', follow, true);
  }

  /* 選んだ語句の意味をポップで出す。語注にあればそれも使う。
     opts: { text, ctx, rect, scope, gloss, sents }
     sents は教材の文 [{ en, ja }]。登録するときの例文を選ぶのに使う。 */
  function phrasePop(opts) {
    var text = opts.text;
    var g = opts.gloss || null;
    var ok = AI.enabled();
    /* 語彙帳には原形で入れる（語彙ステップの ☆ と同じ見出しになり、二重に登録されない）。
       語注に原形が無ければ Gemini の答えを使い、それも無ければ本文の形のまま */
    var base = (g && g.lemma) || text;
    /* 語彙帳にある見出し。以前に本文の形で登録した語も拾う。無ければ空 */
    function booked() { return Vocab.has(base) ? base : Vocab.has(text) ? text : ''; }
    function starHTML() {
      var on = booked();
      return '<button class="btn btn-sm icon' + (on ? ' on' : '') + '" data-add title="' +
        (on ? '語彙帳から外す' : '語彙帳に追加') + '">' + (on ? '★' : '☆') + '</button>';
    }

    var pop = document.createElement('div');
    pop.className = 'pop';
    pop.dataset.word = text;

    /* 時事の語彙ステップと同じ並び。見出しの後ろに（品詞）、次の行に訳、その下に補足 */
    function posHTML(pos) {
      var p = posJa(pos);
      return p ? '（' + esc(p) + '）' : '';
    }
    var glossHTML = g
      ? '<div class="ja">' + esc(g.ja) + '</div>' +
        (g.note ? '<div class="note">' + esc(g.note) + '</div>' : '')
      : '<div class="note">この語句の語注はありません。</div>';

    pop.innerHTML = '<div class="term">' + esc(text) +
        '<span class="vpos">' + (ok ? '' : posHTML(g && g.pos)) + '</span></div>' +
      (ok ? '<div class="pop-ai-b muted small">照会中…</div>'
          : glossHTML + '<div class="pop-hint">⚙ で Gemini のキーを設定すると、この文での使われ方も出ます。</div>') +
      '<div class="row">' +
        starHTML() +
        '<button class="btn btn-sm icon" data-sayw="' + esc(text) + '" title="発音を聞く">🔊</button>' +
      '</div>';
    document.body.appendChild(pop);

    var r = opts.rect;
    var top = r.bottom + window.scrollY + 8;
    var left = Math.min(r.left + window.scrollX,
      window.scrollX + document.documentElement.clientWidth - pop.offsetWidth - 12);
    pop.style.top = top + 'px';
    pop.style.left = Math.max(window.scrollX + 12, left) + 'px';

    if (ok) {
      AI.lookup(text, opts.ctx || text, opts.scope || '').then(function (res) {
        var b = pop.querySelector('.pop-ai-b');
        if (!b) return;
        b.className = 'pop-ai-b';
        b.innerHTML =
          (res.ja ? '<div class="ja">' + esc(res.ja) + '</div>' : '') +
          (res.tip ? '<div class="pop-ai-u">' + esc(res.tip) + '</div>' : '');
        pop.querySelector('.term .vpos').innerHTML = posHTML(res.pos);
        pop.dataset.ja = res.ja || '';
        pop.dataset.pos = res.pos || '';
        pop.dataset.tip = res.tip || '';
        if (!(g && g.lemma) && /^[A-Za-z][A-Za-z' -]{0,59}$/.test(res.base || '')) {
          base = res.base;
          pop.querySelector('[data-add]').outerHTML = starHTML();
        }
      }).catch(function (e) {
        var b = pop.querySelector('.pop-ai-b');
        pop.querySelector('.term .vpos').innerHTML = posHTML(g && g.pos);
        if (b) b.outerHTML = glossHTML +
          '<div class="pop-hint">' + esc((e && e.message) || '取得できませんでした') + '</div>';
      });
    }

    function close() {
      pop.remove();
      document.removeEventListener('click', outside, true);
    }
    function outside(e) {
      if (pop.contains(e.target)) return;
      close();
    }
    setTimeout(function () { document.addEventListener('click', outside, true); }, 0);

    pop.addEventListener('click', function (e) {
      var add = e.target.closest('[data-add]');
      if (add) {
        var on = booked();
        if (on) dropWord(on);
        else {
          Vocab.add({ term: base, pos: pop.dataset.pos || (g && g.pos) || '', ja: pop.dataset.ja || (g && g.ja) || '',
                      gloss: pop.dataset.tip || (g && g.note) || '',
                      example: contextExample([text, base], opts.ctx, opts.sents),
                      src: opts.scope || '', srcTitle: opts.srcTitle || '' });
          toast('語彙帳に追加しました' + (Vocab.key(base) !== Vocab.key(text) ? '（' + base + '）' : ''));
        }
        close();
        return;
      }
      var say = e.target.closest('[data-sayw]');
      if (say) TTS.speak(say.dataset.sayw, { rate: 0.85, aside: true });
    });

    return pop;
  }

  /* act を渡すと右にボタンを出す: { label, fn } */
  function toast(msg, ms, act) {
    var el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
    el.textContent = msg;
    if (!act) el.classList.remove('act');
    else {
      el.classList.add('act');
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = act.label;
      b.addEventListener('click', function () { el.classList.remove('show'); act.fn(); });
      el.appendChild(b);
    }
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('show'); }, ms || (act ? 6000 : 1600));
  }

  /* 語彙帳から外す。復習の記録も一緒に消えるので、しばらく「元に戻す」を出す。
     after は元に戻したあとに呼ぶ（画面の描き直し用） */
  function dropWord(term, after) {
    var old = Vocab.remove(term);
    if (!old) return;
    toast('「' + old.term + '」を外しました', 0, { label: '元に戻す', fn: function () {
      Vocab.restore(old);
      toast('元に戻しました');
      if (after) after();
    } });
  }

  /* 語彙ステップの「全部☆」。もう全部入っていれば押せなくする
     （一度に外すと復習の記録がまとめて消えるので、外すのは1語ずつ） */
  function bulkButton(terms) {
    if (!terms.length) return '';
    var left = terms.filter(function (t) { return !Vocab.has(t); }).length;
    return '<button class="btn btn-sm" id="addAll"' + (left ? '' : ' disabled') + ' title="' +
      (left ? 'この教材の語をまとめて語彙帳に追加' : 'すべて語彙帳に入っています') + '">' + (left ? '全部☆' : '全部★') + '</button>';
  }
  function addWords(entries, after) {
    var added = Vocab.addAll(entries);
    if (!added.length) return;
    toast(added.length + ' 語を語彙帳に追加しました', 0, { label: '元に戻す', fn: function () {
      added.forEach(function (t) { Vocab.remove(t); });
      toast('元に戻しました');
      if (after) after();
    } });
  }

  /* ページをまたいで一度だけ出す短い知らせ。
     Finish のあとホームに戻り、そこで「Done」を出すために使う。
     タブを閉じたら消えてよいので sessionStorage に置く。 */
  function flash(msg) {
    try { sessionStorage.setItem('toeic.flash', msg); } catch (e) {}
  }
  function takeFlash() {
    try {
      var m = sessionStorage.getItem('toeic.flash');
      if (m) sessionStorage.removeItem('toeic.flash');
      return m || '';
    } catch (e) { return ''; }
  }

  global.TOEIC = {
    read: read, write: write,
    Settings: Settings, Vocab: Vocab, Quiz: Quiz, Freq: Freq, Examples: Examples, sourceOf: sourceOf, Log: Log, Backup: Backup, TTS: TTS, AI: AI, posJa: posJa, exampleFor: exampleFor, contextExample: contextExample, dropWord: dropWord, bulkButton: bulkButton, addWords: addWords,
    modal: modal, openSettings: openSettings,
    flash: flash, takeFlash: takeFlash, numberSets: numberSets, build: build,
    watchSelection: watchSelection, phrasePop: phrasePop,
    esc: esc, splitWords: splitWords, markupEnglish: markupEnglish, toast: toast,
    Sync: Sync, Theme: Theme, Clip: Clip
  };

  Theme.apply();
  /* ほかの端末で配色を変えたら、届いたときに当て直す */
  global.addEventListener('toeic:synced', function (e) {
    if (e && e.detail && (e.detail.changed || []).indexOf('settings') !== -1) Theme.apply();
  });
  Sync.init();
})(window);
