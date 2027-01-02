/* 경제 오디오 브리핑 화면
   - 비밀번호로 열쇠를 만들어(PBKDF2) 잠긴 목록(index.enc)과 소리 파일(audio/*.enc)을 푼다(AES-GCM).
   - 받은 소리 파일은 기기에 저장해 두어 다시 들을 때나 인터넷이 안 될 때도 쓴다.
   - 소리 파일이 없는 회차는 기기의 음성 읽기로 대본을 읽어 준다. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var SLOT = 'eco-radio-key', BOX = 'eco-radio-audio', SPEEDS = [1, 1.2, 1.5, 1.8, 2];
  var SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
  var ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5.2v13.6a1 1 0 0 0 1.5.9l11-6.8a1 1 0 0 0 0-1.8l-11-6.8A1 1 0 0 0 8 5.2z"/></svg>';
  var ICON_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
  var au = $('au');
  var S = { meta: null, sealed: null, key: null, index: null, ep: null, loadedId: null, url: null, loading: null,
    chapter: 0, speed: 1, all: false, tts: null, unlocked: false, lastFetch: 0, savedAt: 0 };

  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 못 해도 계속 */ } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) { /* 무시 */ } }
  };
  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function clock(sec) { sec = Math.max(0, Math.floor(sec || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
  function minutes(sec) { return Math.max(1, Math.round((sec || 0) / 60)) + '분'; }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.timer); toast.timer = setTimeout(function () { t.classList.remove('show'); }, 2600); }
  function stamp(ms) { var d = new Date(ms); return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }

  /* ---------- 잠금 풀기 ---------- */
  function bytes(b64) { var x = atob(b64), u = new Uint8Array(x.length); for (var i = 0; i < x.length; i++) u[i] = x.charCodeAt(i); return u; }
  function toB64(u) { var s = ''; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }
  function derive(pw) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits'])
      .then(function (k) { return crypto.subtle.deriveBits({ name: 'PBKDF2', salt: bytes(S.meta.salt), iterations: S.meta.iter, hash: 'SHA-256' }, k, 256); })
      .then(function (bits) { return new Uint8Array(bits); });
  }
  function unseal(raw, buf) {
    var u = new Uint8Array(buf);
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
      .then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, k, u.subarray(12)); });
  }
  function fetchIndex() {
    return fetch('index.enc', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('목록 ' + r.status); S.lastFetch = Date.now(); return r.arrayBuffer(); });
  }
  function openWith(raw) {
    return unseal(raw, S.sealed).then(function (plain) {
      S.index = JSON.parse(new TextDecoder().decode(plain));
      S.key = raw;
    });
  }
  function showLock(msg) { $('app').hidden = true; $('lock').hidden = false; $('lockMsg').textContent = msg || ''; }

  function boot() {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
    if (!window.crypto || !crypto.subtle) { showLock('이 브라우저에서는 열 수 없습니다 (https 주소로 열어 주세요).'); return; }
    S.speed = SPEEDS.indexOf(store.get('speed', 1)) >= 0 ? store.get('speed', 1) : 1;
    fetch('meta.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (m) { S.meta = m; return fetchIndex(); })
      .then(function (buf) {
        S.sealed = buf;
        var saved = store.get(SLOT, null);
        if (!saved) { showLock(''); return null; }
        return openWith(bytes(saved)).then(showApp, function () { store.del(SLOT); showLock(''); });
      })
      .catch(function () { showLock('자료를 받지 못했습니다. 인터넷 연결을 확인하고 다시 열어 주세요.'); });
  }
  $('lockForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!S.meta || !S.sealed) { $('lockMsg').textContent = '자료를 받지 못했습니다. 화면을 다시 열어 주세요.'; return; }
    $('lockMsg').textContent = '확인하는 중…';
    derive($('pw').value).then(function (raw) {
      return openWith(raw).then(function () {
        if ($('keep').checked) store.set(SLOT, toB64(raw));
        $('pw').value = '';
        showApp();
      });
    }).catch(function () { $('lockMsg').textContent = '비밀번호가 맞지 않습니다.'; });
  });

  /* ---------- 목록 ---------- */
  function episodes() { return (S.index && S.index.episodes) || []; }
  function byId(id) { return episodes().filter(function (e) { return e.id === id; })[0] || null; }
  function label(ep) { return ep.edition === 'morning' ? '아침' : '저녁'; }
  function progressOf(ep) {
    if (store.get('done:' + ep.id, false)) return { done: true, pos: 0 };
    return { done: false, pos: store.get('pos:' + ep.id, 0) };
  }

  function showApp() {
    $('lock').hidden = true; $('app').hidden = false;
    renderList();
    if (S.ep) { S.ep = byId(S.ep.id) || S.ep; }
    if (history.state && history.state.ep && byId(history.state.ep)) openEpisode(history.state.ep, true); else showList();
    pruneAudio();
    var first = episodes()[0];
    if (first && first.audio) getAudio(first).catch(function () {}); /* 가장 새 회차는 미리 받아 둔다 */
  }

  function renderList() {
    $('updated').textContent = S.index.updatedMs ? stamp(S.index.updatedMs) + ' 올림' : '';
    var eps = episodes();
    if (!eps.length) {
      $('list').innerHTML = '<p class="empty">아직 만들어진 브리핑이 없습니다.<br>아침과 저녁에 새 회차가 올라옵니다.</p>';
      return;
    }
    var html = '', day = '';
    eps.forEach(function (ep, i) {
      var p = progressOf(ep), dayLabel = ep.title.replace(/\s(아침|저녁) 브리핑$/, '');
      if (i > 0 && dayLabel !== day) html += '<p class="day">' + esc(dayLabel) + '</p>';
      day = dayLabel;
      var state = p.done ? '다 들음' : p.pos > 5 ? clock(p.pos) + '부터 이어 듣기' : '';
      var pct = ep.seconds ? Math.min(100, Math.round((p.done ? ep.seconds : p.pos) / ep.seconds * 100)) : 0;
      html += '<button type="button" class="card' + (i === 0 ? ' latest' : '') + '" data-id="' + esc(ep.id) + '">' +
        '<div class="card-top"><span class="badge ' + esc(ep.edition) + '">' + label(ep) + '</span>' +
        (i === 0 && !p.done && p.pos <= 5 ? '<span class="new">새 브리핑</span>' : '') + '</div>' +
        '<h2>' + esc(i === 0 ? ep.title : label(ep) + ' 브리핑') + '</h2>' +
        (ep.headline ? '<p class="headline">' + esc(ep.headline) + '</p>' : '') +
        '<div class="card-foot"><span>' + (ep.seconds ? minutes(ep.seconds) : '기기 음성') + ' · 꼭지 ' + ep.chapters.length + '개' + (state ? ' · ' + state : '') + '</span>' +
        '<span class="listen">' + (p.pos > 5 && !p.done ? '이어 듣기' : '듣기') + '</span></div>' +
        (pct ? '<div class="bar"><i style="width:' + pct + '%"></i></div>' : '') +
        '</button>';
    });
    $('list').innerHTML = html;
  }
  $('list').addEventListener('click', function (e) {
    var card = e.target.closest('.card');
    if (!card) return;
    var autoplay = !!e.target.closest('.listen');
    if (autoplay) primeAudio();
    openEpisode(card.dataset.id, false);
    if (autoplay) play();
  });

  function showList() {
    $('detail').hidden = true; $('list').hidden = false;
    renderList(); syncMini();
  }

  /* ---------- 회차 화면 ---------- */
  function openEpisode(id, fromHistory) {
    var ep = byId(id);
    if (!ep) { showList(); return; }
    if (S.ep && S.ep.id !== ep.id) stopAll();
    if (!S.ep || S.ep.id !== ep.id) { S.ep = ep; S.chapter = chapterAt(progressOf(ep).pos); }
    if (!fromHistory) history.pushState({ ep: id }, '');
    renderDetail();
    $('list').hidden = true; $('detail').hidden = false;
    window.scrollTo(0, 0);
    syncMini();
  }
  window.addEventListener('popstate', function (e) {
    if (e.state && e.state.ep && S.index) openEpisode(e.state.ep, true); else if (S.index) showList();
  });

  function renderDetail() {
    var ep = S.ep, sec = '', html = '';
    html += '<button type="button" class="back" id="back"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M15 5l-7 7 7 7"/></svg>목록</button>';
    html += '<div class="ep-head"><span class="badge ' + esc(ep.edition) + '">' + label(ep) + '</span><h2>' + esc(ep.title) + '</h2>' + (ep.headline ? '<p>' + esc(ep.headline) + '</p>' : '') + '</div>';
    html += '<div class="player"><div class="now" id="now"></div>' +
      '<input id="seek" type="range" min="0" max="' + Math.max(1, Math.round(ep.seconds || 0)) + '" step="1" value="0" aria-label="재생 위치"' + (ep.audio ? '' : ' disabled') + '>' +
      '<div class="times"><span id="cur">0:00</span><span id="dur">' + (ep.seconds ? clock(ep.seconds) : '') + '</span></div>' +
      '<div class="controls">' +
      '<button type="button" class="ctl" id="speed" aria-label="재생 속도"></button>' +
      '<button type="button" class="ctl" id="back15" aria-label="15초 뒤로">−15초</button>' +
      '<button type="button" class="round" id="play" aria-label="재생"></button>' +
      '<button type="button" class="ctl" id="fwd30" aria-label="30초 앞으로">+30초</button>' +
      '<button type="button" class="ctl" id="allText" aria-label="대본 모두 펼치기">대본</button>' +
      '</div><p id="status"></p></div>';
    html += '<ol class="chapters" id="chapters">';
    ep.chapters.forEach(function (c, i) {
      if (c.section !== sec) { sec = c.section; html += '<li class="sec">' + esc(sec) + '</li>'; }
      var links = (c.links || []).filter(function (l) { return /^https:\/\//.test(l.url); }).map(function (l) {
        return '<li><a href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">' + esc(l.label) + ' ↗</a></li>';
      }).join('');
      html += '<li class="ch" data-i="' + i + '"><button type="button" class="ch-row"><span class="ch-time">' + (c.start != null ? clock(c.start) : '') + '</span><span class="ch-title">' + esc(c.title) + '</span></button>' +
        '<div class="ch-body"><p>' + esc(c.text) + '</p>' + (links ? '<ul class="links">' + links + '</ul>' : '') + '</div></li>';
    });
    html += '</ol>';
    if (ep.notes && ep.notes.length) {
      html += '<details class="notes"><summary>만들 때 남긴 메모 ' + ep.notes.length + '건</summary><ul>' + ep.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></details>';
    }
    html += '<p class="fine">인공지능이 공개된 기사와 영상을 요약해 읽어 주는 브리핑입니다. 틀린 내용이 있을 수 있고 투자 권유가 아닙니다. 시세는 야후 파이낸스 기준입니다.</p>';
    $('detail').innerHTML = html;
    $('chapters').classList.toggle('all', S.all);
    $('allText').classList.toggle('on', S.all);
    $('speed').textContent = S.speed.toFixed(1) + '배';
    var pos = S.loadedId === ep.id ? au.currentTime : progressOf(ep).pos;
    paintTime(pos); paintChapter(); paintPlay();
  }

  $('detail').addEventListener('click', function (e) {
    var t = e.target;
    if (t.closest('#back')) { history.back(); return; }
    if (t.closest('#play')) { primeAudio(); toggle(); return; }
    if (t.closest('#back15')) { jump(-15); return; }
    if (t.closest('#fwd30')) { jump(30); return; }
    if (t.closest('#speed')) { setSpeed(SPEEDS[(SPEEDS.indexOf(S.speed) + 1) % SPEEDS.length]); return; }
    if (t.closest('#allText')) { S.all = !S.all; $('chapters').classList.toggle('all', S.all); $('allText').classList.toggle('on', S.all); return; }
    var row = t.closest('.ch-row');
    if (row) { primeAudio(); goChapter(Number(row.parentNode.dataset.i), true); }
  });
  $('detail').addEventListener('input', function (e) {
    if (e.target.id !== 'seek' || !S.ep) return;
    var v = Number(e.target.value);
    paintTime(v);
    if (S.loadedId === S.ep.id) au.currentTime = v; else store.set('pos:' + S.ep.id, v);
    setChapter(chapterAt(v));
  });

  function status(msg, isErr) { var el = $('status'); if (el) { el.textContent = msg || ''; el.classList.toggle('err', !!isErr); } }
  function paintTime(t) {
    var seek = $('seek'), cur = $('cur');
    if (seek && document.activeElement !== seek) seek.value = String(Math.round(t));
    if (cur) cur.textContent = clock(t);
  }
  function paintChapter() {
    var list = $('chapters');
    if (!list || !S.ep) return;
    Array.prototype.forEach.call(list.querySelectorAll('.ch'), function (li) {
      var i = Number(li.dataset.i);
      li.classList.toggle('on', i === S.chapter);
      li.classList.toggle('past', i < S.chapter);
    });
    var c = S.ep.chapters[S.chapter];
    if ($('now')) $('now').textContent = c ? c.section + ' · ' + c.title : '';
    syncMini(); syncSession();
  }
  function playing() { return S.tts ? S.tts.on : (!au.paused && !au.ended && S.loadedId === (S.ep && S.ep.id)); }
  function paintPlay() {
    var on = playing(), a = $('play'), b = $('miniPlay');
    if (a) { a.innerHTML = on ? ICON_PAUSE : ICON_PLAY; a.setAttribute('aria-label', on ? '일시정지' : '재생'); }
    b.innerHTML = on ? ICON_PAUSE : ICON_PLAY; b.setAttribute('aria-label', on ? '일시정지' : '재생');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = on ? 'playing' : 'paused';
  }
  function syncMini() {
    var show = !!S.ep && !$('list').hidden && (S.loadedId === S.ep.id || !!S.tts);
    $('mini').hidden = !show;
    if (!show) return;
    var c = S.ep.chapters[S.chapter];
    $('miniTitle').textContent = c ? c.title : S.ep.title;
    $('miniSub').textContent = S.ep.title;
  }
  $('miniOpen').addEventListener('click', function () { if (S.ep) openEpisode(S.ep.id, false); });
  $('miniPlay').addEventListener('click', function () { primeAudio(); toggle(); });

  /* ---------- 소리 파일 ---------- */
  function getAudio(ep) {
    var boxP = ('caches' in window) ? caches.open(BOX).catch(function () { return null; }) : Promise.resolve(null);
    return boxP.then(function (box) {
      var hit = box ? box.match(ep.audio).catch(function () { return null; }) : Promise.resolve(null);
      return hit.then(function (res) {
        if (res) return res.arrayBuffer();
        return fetch(ep.audio).then(function (r) {
          if (!r.ok) throw new Error('소리 파일을 받지 못했습니다 (' + r.status + ')');
          if (box) box.put(ep.audio, r.clone()).catch(function () {});
          return r.arrayBuffer();
        });
      });
    });
  }
  function pruneAudio() {
    if (!('caches' in window)) return;
    var keep = episodes().map(function (e) { return e.audio; }).filter(Boolean);
    caches.open(BOX).then(function (box) {
      return box.keys().then(function (reqs) {
        reqs.forEach(function (rq) {
          var path = new URL(rq.url).pathname;
          if (!keep.some(function (k) { return path.slice(-k.length) === k; })) box.delete(rq);
        });
      });
    }).catch(function () {});
  }
  /* 아이폰은 누른 직후에만 소리를 틀 수 있어, 받는 동안 권한이 사라지지 않게 빈 소리를 먼저 튼다 */
  function primeAudio() {
    if (S.unlocked || !S.ep || !S.ep.audio || S.loadedId) return;
    S.unlocked = true;
    try { au.src = SILENT; var p = au.play(); if (p && p.catch) p.catch(function () {}); } catch (e) { /* 무시 */ }
  }
  function ensureLoaded() {
    var ep = S.ep;
    if (S.loadedId === ep.id) return Promise.resolve();
    if (S.loading && S.loading.id === ep.id) return S.loading.p;
    status('소리 파일을 받는 중…');
    var p = getAudio(ep).then(function (buf) { return unseal(S.key, buf); }).then(function (plain) {
      if (!S.ep || S.ep.id !== ep.id) return;
      if (S.url) URL.revokeObjectURL(S.url);
      S.url = URL.createObjectURL(new Blob([plain], { type: 'audio/mpeg' }));
      var pos = progressOf(ep).pos;
      return new Promise(function (ok, fail) {
        var done = function () { au.removeEventListener('loadedmetadata', done); au.removeEventListener('error', bad); S.loadedId = ep.id; try { if (pos > 1) au.currentTime = pos; } catch (e) { /* 무시 */ } au.defaultPlaybackRate = S.speed; au.playbackRate = S.speed; status(''); ok(); };
        var bad = function () { au.removeEventListener('loadedmetadata', done); au.removeEventListener('error', bad); fail(new Error('이 기기에서 소리 파일을 틀지 못했습니다')); };
        au.addEventListener('loadedmetadata', done); au.addEventListener('error', bad);
        au.src = S.url; au.load();
      });
    });
    S.loading = { id: ep.id, p: p };
    return p.then(function () { S.loading = null; }, function (e) { S.loading = null; status(e.message || '소리 파일을 열지 못했습니다', true); throw e; });
  }

  /* ---------- 재생 ---------- */
  function play() {
    if (!S.ep) return;
    if (!S.ep.audio) { ttsPlay(S.chapter); return; }
    ensureLoaded().then(function () {
      store.del('done:' + S.ep.id);
      var p = au.play();
      if (p && p.catch) p.catch(function () { status('재생 단추를 한 번 더 눌러 주세요.'); paintPlay(); });
    }).catch(function () { paintPlay(); });
  }
  function pause() { if (S.tts) ttsStop(); else au.pause(); paintPlay(); }
  function toggle() { if (playing()) pause(); else play(); }
  function stopAll() { ttsStop(); try { au.pause(); } catch (e) { /* 무시 */ } S.loadedId = null; S.loading = null; }
  function jump(d) {
    if (!S.ep) return;
    if (!S.ep.audio) { goChapter(S.chapter + (d > 0 ? 1 : -1), true); return; }
    if (S.loadedId !== S.ep.id) return;
    au.currentTime = Math.max(0, Math.min((S.ep.seconds || au.duration || 0) - 1, au.currentTime + d));
  }
  function setSpeed(v) {
    S.speed = v; store.set('speed', v);
    au.defaultPlaybackRate = v; au.playbackRate = v;
    if ($('speed')) $('speed').textContent = v.toFixed(1) + '배';
    if (S.tts && S.tts.on) ttsPlay(S.chapter);
  }
  function chapterAt(t) {
    var cs = S.ep ? S.ep.chapters : [], k = 0;
    for (var i = 0; i < cs.length; i++) if (cs[i].start != null && t >= cs[i].start - 0.05) k = i;
    return k;
  }
  function setChapter(i) { if (i === S.chapter) return; S.chapter = i; paintChapter(); follow(); }
  /* 지금 읽는 꼭지가 화면 밖에 있으면 보이는 곳으로 옮긴다 */
  function follow() {
    var li = $('chapters') && $('chapters').querySelector('.ch.on');
    if (li && !$('detail').hidden && li.scrollIntoView) { try { li.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { li.scrollIntoView(); } }
  }
  function goChapter(i, autoplay) {
    if (!S.ep) return;
    i = Math.max(0, Math.min(S.ep.chapters.length - 1, i));
    if (!S.ep.audio) { S.chapter = i; paintChapter(); if (autoplay) ttsPlay(i); return; }
    var start = S.ep.chapters[i].start || 0;
    store.set('pos:' + S.ep.id, start); store.del('done:' + S.ep.id);
    S.chapter = i; paintChapter(); paintTime(start); follow();
    if (S.loadedId === S.ep.id) { au.currentTime = start; if (autoplay && au.paused) play(); }
    else if (autoplay) play();
  }

  au.addEventListener('timeupdate', function () {
    if (!S.ep || S.loadedId !== S.ep.id) return;
    var t = au.currentTime;
    paintTime(t); setChapter(chapterAt(t));
    if (Date.now() - S.savedAt > 4000) { S.savedAt = Date.now(); store.set('pos:' + S.ep.id, Math.floor(t)); syncPosition(); }
  });
  ['play', 'playing', 'pause', 'waiting'].forEach(function (ev) { au.addEventListener(ev, paintPlay); });
  au.addEventListener('pause', function () { if (S.ep && S.loadedId === S.ep.id && !au.ended) store.set('pos:' + S.ep.id, Math.floor(au.currentTime)); });
  au.addEventListener('ended', function () {
    if (!S.ep || S.loadedId !== S.ep.id) return;
    store.set('done:' + S.ep.id, true); store.set('pos:' + S.ep.id, 0);
    paintPlay(); status('다 들었습니다.');
  });

  /* ---------- 잠금 화면·이어폰 단추 ---------- */
  function syncSession() {
    if (!('mediaSession' in navigator) || !S.ep || !window.MediaMetadata) return;
    var c = S.ep.chapters[S.chapter];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: c ? c.title : S.ep.title, artist: S.ep.title, album: '경제 오디오 브리핑',
      artwork: [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }]
    });
  }
  function syncPosition() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState || !S.ep || !S.ep.seconds) return;
    try { navigator.mediaSession.setPositionState({ duration: S.ep.seconds, playbackRate: au.playbackRate, position: Math.min(au.currentTime, S.ep.seconds) }); } catch (e) { /* 무시 */ }
  }
  if ('mediaSession' in navigator) {
    var acts = {
      play: play, pause: pause,
      seekbackward: function () { jump(-15); }, seekforward: function () { jump(30); },
      previoustrack: function () { goChapter(S.chapter - 1, true); }, nexttrack: function () { goChapter(S.chapter + 1, true); },
      seekto: function (d) { if (S.ep && S.loadedId === S.ep.id && d && d.seekTime != null) au.currentTime = d.seekTime; }
    };
    Object.keys(acts).forEach(function (k) { try { navigator.mediaSession.setActionHandler(k, acts[k]); } catch (e) { /* 지원하지 않는 단추 */ } });
  }

  /* ---------- 기기 음성으로 읽기(소리 파일이 없는 회차) ---------- */
  function ttsPlay(from) {
    if (!('speechSynthesis' in window) || !window.SpeechSynthesisUtterance) { status('이 회차는 소리 파일이 없고, 이 기기는 음성 읽기를 지원하지 않습니다.', true); return; }
    ttsStop();
    var run = S.tts = { on: true };
    status('소리 파일이 없어 기기 음성으로 읽습니다.');
    var i = from;
    var chapter = function () {
      if (S.tts !== run || !S.ep) return;
      var c = S.ep.chapters[i];
      if (!c) { ttsStop(); store.set('done:' + S.ep.id, true); paintPlay(); status('다 들었습니다.'); return; }
      S.chapter = i; paintChapter();
      var parts = c.text.replace(/([.!?])\s+/g, '$1\n').split('\n'), k = 0;
      var next = function () {
        if (S.tts !== run) return;
        if (k >= parts.length) { i += 1; chapter(); return; }
        var u = new SpeechSynthesisUtterance(parts[k++]);
        u.lang = 'ko-KR'; u.rate = Math.min(S.speed, 2);
        u.onend = next;
        u.onerror = function (ev) { if (ev.error === 'canceled' || ev.error === 'interrupted') return; next(); };
        speechSynthesis.speak(u);
      };
      next();
    };
    chapter(); paintPlay();
  }
  function ttsStop() { if (!S.tts) return; S.tts = null; try { speechSynthesis.cancel(); } catch (e) { /* 무시 */ } }

  /* ---------- 새로 받기 ---------- */
  function refresh(quiet) {
    if (!S.key) return;
    $('refresh').classList.add('spin');
    fetchIndex().then(function (buf) { S.sealed = buf; return openWith(S.key); }).then(function () {
      var before = S.ep && S.ep.id;
      if (S.ep) S.ep = byId(S.ep.id) || S.ep;
      if ($('detail').hidden) renderList(); else if (before && !S.loadedId && !S.tts) renderDetail();
      $('updated').textContent = S.index.updatedMs ? stamp(S.index.updatedMs) + ' 올림' : '';
      pruneAudio();
      var first = episodes()[0];
      if (first && first.audio) getAudio(first).catch(function () {});
      if (!quiet) toast('새 브리핑을 확인했습니다.');
    }).catch(function () { if (!quiet) toast('새로 받지 못했습니다. 인터넷 연결을 확인해 주세요.'); })
      .then(function () { $('refresh').classList.remove('spin'); });
  }
  $('refresh').addEventListener('click', function () { refresh(false); });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && S.key && Date.now() - S.lastFetch > 5 * 60000) refresh(true);
  });

  boot();
})();
