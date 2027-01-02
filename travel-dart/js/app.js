// 여행다트 — 화면 상태, 조건, 던지기, 결과, 기록, 공유, 설치
(function () {
  'use strict';
  const TD = window.TD;
  const $ = id => document.getElementById(id);
  const VERSION = '1.0.0';
  const KEY = 'travel-dart:v1';
  const IN_FRAME = (() => { try { return window.self !== window.top; } catch (_) { return true; } })();
  const WEB = /^https?:$/.test(location.protocol);
  // 안드로이드·iOS 앱(Capacitor) 안에서 돌 때
  const NATIVE = !!(window.Capacitor && (typeof window.Capacitor.isNativePlatform === 'function'
    ? window.Capacitor.isNativePlatform() : window.Capacitor.platform && window.Capacitor.platform !== 'web'));
  // 공유 링크가 가리킬 공개 주소 (앱 안에서는 localhost 라서)
  const SITE = 'https://dongbacterium.github.io/p5js-portfolio/travel-dart/';

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* 저장 못 해도 동작은 한다 */ } },
  };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let world, map;
  const S = {
    sido: null,          // 고른 시도 short 이름 Set (null = 전국)
    origin: '서울',      // 도시 이름 또는 {name:'내 위치', lat, lng}
    range: 'any',
    noFerry: false,
    noRepeat: false,     // 한 번 나온 곳은 다시 안 나오게
    unit: 'sgg',         // 'sgg' 여행지(시·군·구) / 'dong' 놀 동네(동·읍)
    history: [],         // {t, lat, lng, title, dong, fav}
    current: null,       // 보여 주는 결과
    currentEntry: null,
    histFilter: 'all',
  };

  // ───────── 저장 ─────────
  function loadPrefs() {
    const d = store.get(KEY, null);
    if (!d) return;
    if (Array.isArray(d.sido) && d.sido.length) S.sido = new Set(d.sido);
    if (d.origin) S.origin = d.origin;
    if (TD.RANGES.some(r => r.id === d.range)) S.range = d.range;
    S.noFerry = !!d.noFerry;
    S.noRepeat = !!d.noRepeat;
    if (d.unit === 'dong') S.unit = 'dong';
    if (Array.isArray(d.history)) S.history = d.history.filter(h => h && isFinite(h.lat) && isFinite(h.lng));
  }
  function savePrefs() {
    store.set(KEY, { v: 1, sido: S.sido ? [...S.sido] : null, origin: S.origin, range: S.range, noFerry: S.noFerry, noRepeat: S.noRepeat, unit: S.unit, history: S.history });
  }

  // ───────── 조건 ─────────
  function originObj() {
    if (S.origin && typeof S.origin === 'object') return S.origin;
    return TD.CITIES.find(c => c.name === S.origin) || TD.CITIES[0];
  }
  function rangeObj() { return TD.RANGES.find(r => r.id === S.range) || TD.RANGES[0]; }
  function sidoIdxSet() {
    if (!S.sido) return null;
    return new Set(world.sido.filter(sd => S.sido.has(sd.short)).map(sd => sd.i));
  }
  function opts() {
    const R = rangeObj();
    return { sido: sidoIdxSet(), origin: R.id === 'any' ? null : originObj(), min: R.min, max: R.max, noFerry: S.noFerry, unit: S.unit };
  }
  function applyFilter() {
    const R = rangeObj(), o = originObj();
    map.setFilter(sidoIdxSet(), R.id === 'any' ? null : { lat: o.lat, lng: o.lng, min: R.min, max: R.max, name: o.name });
    $('c-region-v').textContent = regionLabel();
    $('c-dist-k').textContent = R.id === 'any' ? '거리' : `${o.name}에서`;
    $('c-dist-v').textContent = R.id === 'any' ? '상관없어요' : R.name;
    $('c-island').setAttribute('aria-pressed', String(S.noFerry));
    $('c-island-v').textContent = S.noFerry ? '빼기' : '포함';
  }
  // 무엇을 고를지: 여행지(시·군·구) / 놀 동네(동·읍)
  function applyUnit() {
    const dong = S.unit === 'dong';
    $('u-sgg').setAttribute('aria-pressed', String(!dong));
    $('u-dong').setAttribute('aria-pressed', String(dong));
    $('hello-t').textContent = dong ? '오늘은 어느 동네에서 놀까요?' : '이번 여행, 어디로 갈까요?';
    $('hello-s').textContent = dong
      ? '동네(동·읍) 하나를 콕 골라 줘요. 지역이나 거리를 정해 두면 더 좋아요!'
      : '고민될 땐 다트를 던져요. 시·군·구 하나를 골라 줄게요!';
  }
  function regionLabel() {
    if (!S.sido) return '전국';
    const full = TD.REGIONS.filter(g => g.sido.every(s => S.sido.has(s)));
    const covered = new Set(full.flatMap(g => g.sido));
    if ([...S.sido].every(s => covered.has(s))) return full.length <= 2 ? full.map(g => g.name).join('·') : `${full.length}개 권역`;
    const names = world.sido.filter(sd => S.sido.has(sd.short)).map(sd => sd.label);
    return names.length === 1 ? names[0] : `${names[0]} 외 ${names.length - 1}곳`;
  }

  // ───────── 화면 전환 ─────────
  let viewName = 'loading';
  function setView(name) {
    viewName = name;
    for (const v of ['loading', 'idle', 'roll', 'result']) $('v-' + v).hidden = v !== name;
    const btn = $('btn-throw'), t = $('btn-throw-t');
    btn.disabled = name === 'loading' || name === 'roll';
    t.textContent = name === 'roll' ? '날아가는 중…' : name === 'result' ? '한 번 더 던지기' : '다트 던지기';
    btn.classList.toggle('wiggle', name === 'idle');
    $('dock-body').scrollTop = 0;
    requestAnimationFrame(() => { updateSafe(true); updateFade(); });
  }

  // ───────── 던지기 ─────────
  let roll = null;
  function doThrow() {
    if (!map || map.busy() || viewName === 'loading') return;
    const o = opts();
    let list = TD.candidates(world, o);
    const allSeen = () => toast(`조건 안의 ${S.unit === 'dong' ? '동네가' : '곳이'} 모두 한 번씩 나왔어요! 조건을 넓히거나 기록 창에서 ‘다시 안 나오게’를 꺼 보세요.`, 5000);
    let r = null;
    const aim = [], names = [];
    if (S.unit === 'dong') {
      // 놀 동네: 조건 안의 동·읍 가운데 하나를 똑같은 확률로
      let ds = TD.dongCandidates(world, list, o);
      if (S.noRepeat && ds.length) {
        const seen = seenPlaces('dong');
        ds = ds.filter(d => !seen.has(d));
        if (!ds.length) { allSeen(); return; }
      }
      if (!ds.length) { toast('조건에 맞는 동네가 없어요. 지역이나 거리를 바꿔 볼까요?'); return; }
      const pick = () => ds[(Math.random() * ds.length) | 0];
      r = TD.sampleInDong(world, pick(), o);
      for (let i = 0; i < 5; i++) { const p = TD.sampleInDong(world, pick(), o); aim.push([p.X, p.Y]); }
      for (let i = 0; i < 60; i++) names.push(pick().name);
    } else {
      // 여행지: 땅 넓이에 비례해 시군구를 고른다
      if (S.noRepeat && list.length) {
        const seen = seenPlaces('sgg');
        list = list.filter(s => !seen.has(s));
        if (!list.length) { allSeen(); return; }
      }
      r = TD.samplePoint(world, list, o);
      if (!r) { toast('조건에 맞는 땅이 없어요. 거리나 지역을 바꿔 볼까요?'); return; }
      for (let i = 0; i < 5; i++) {
        const p = TD.samplePoint(world, list, o, Math.random, 4000);
        if (p) aim.push([p.X, p.Y]);
      }
      for (let i = 0; i < 60; i++) names.push(TD.titleOf(list[(Math.random() * list.length) | 0]));
    }
    TD.focus(world, r, S.unit);
    const b = $('btn-throw').getBoundingClientRect();
    closeCollapse();
    setView('roll');
    startRoll(names);
    map.throwTo(r, aim, [b.left + b.width / 2, b.top + b.height / 2]);
  }

  function startRoll(names) {
    const el = $('roll-name'), k = $('roll-k');
    el.classList.remove('hit');
    k.textContent = '두구두구…';
    const t0 = performance.now(), T = TD.MAP_T.T_AIM + TD.MAP_T.T_FLY;
    let i = 0, next = 0;
    const me = { stop: false };
    roll = me;
    const tick = now => {
      if (me.stop) return;
      const e = Math.min(1, (now - t0) / T);
      if (now >= next) { el.textContent = names[i++ % names.length]; next = now + 55 + e * e * 240; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function onImpact(r) {
    if (roll) roll.stop = true;
    const el = $('roll-name');
    el.textContent = `${TD.titleOf(r.sgg)} ${r.dong ? r.dong.name : ''}`.trim();
    el.classList.add('hit');
    $('roll-k').textContent = '쿵! 여기로 정했어요';
    try { if (navigator.vibrate) navigator.vibrate(35); } catch (_) { /* 무시 */ }
  }

  function onResult(r) {
    const entry = addHistory(r);
    showResult(r, entry, 'fresh');
    $('live').textContent = `${r.unit === 'dong' ? '오늘 놀 동네는' : '다음 여행지는'} ${TD.addressOf(r)}. 다트가 꽂혔어요.`;
  }

  // ───────── 결과 ─────────
  function searchName(s) {
    const sd = s.sido;
    if (TD.METRO.has(sd.short)) return `${sd.short} ${s.name}`;
    if (sd.short === '전남광주' && s.name.endsWith('구')) return `광주 ${s.name}`;
    if (sd.short === '세종') return '세종';
    const base = s.name.length > 2 ? s.name.replace(/(시|군)$/, '') : s.name;
    // 같은 이름(고성군 둘)이나 광역시와 겹치는 이름(경기 광주시 ↔ 광주광역시)은 시도를 붙인다
    const dup = world.sgg.filter(x => x.name === s.name).length > 1 || TD.METRO.has(base) || base === '광주';
    return dup ? `${sd.label} ${base}` : base;
  }
  function hash(n) { let h = 2166136261; for (const c of String(n)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  const COMMENTS = {
    boat: ['배 타고 떠나는 섬 여행, 낭만 가득!', '뱃시간표부터 확인하고 떠나요!'],
    plane: ['제주행 비행기 표를 찾아볼 시간!', '귤 먹으러 제주 가자!'],
    sea: ['바다 냄새가 솔솔 나는 곳이에요.', '바다 보면서 멍 때리기 딱 좋아요.'],
    field: ['조용히 쉬다 오기 딱 좋은 곳이에요.', '별 보기 좋은 시골 밤이 기다려요.'],
    town: ['읍내 시장 구경부터 해 볼까요?', '정겨운 읍내 골목 산책 어때요?'],
    city: ['맛집 탐방 가기 좋은 동네예요.', '골목골목 구경하는 재미가 있을 거예요.'],
  };
  function kmText(km) { return km < 1 ? '1km 안쪽' : `약 ${Math.round(km)}km`; }

  function showResult(r, entry, mode) {
    S.mode = mode;
    S.current = r;
    S.currentEntry = entry || null;
    if (!r.unit) TD.focus(world, r, S.unit);
    const isDong = r.unit === 'dong';
    const title = isDong ? r.dong.name : TD.titleOf(r.sgg);
    $('res-kicker').textContent = {
      shared: isDong ? '친구가 보낸 동네' : '친구가 보낸 여행지',
      history: entry ? `${dateText(entry.t)}에 던진 곳` : '기록',
      pick: '지도에서 고른 곳',
    }[mode] || (isDong ? '오늘 놀 동네는' : '다음 여행지는');
    $('res-title').textContent = title;
    // 여행지: 시도 이름 / 놀 동네: 어느 시군구(구)의 동인지
    $('res-dong').textContent = isDong ? `${TD.fullTitleOf(r.sgg)}${r.dong.gu ? ` ${r.dong.gu}` : ''}` : r.sgg.sido.name;
    $('res-addr').textContent = '';

    // 한눈에 보기 ① 어디쯤
    const [w1, w2] = TD.whereParts(r).map(t => t.replace('쪽으로 약 ', '쪽 '));
    $('g-where').textContent = w1;
    $('g-where2').textContent = w2;
    // ② 가는 길 (출발지 기준 어림)
    const o = originObj(), trip = TD.tripOf(o, r);
    $('g-trip-k').textContent = '가는 길';
    $('g-trip').textContent = trip.text;
    $('g-trip2').textContent = `${o.name}에서 직선 ${kmText(trip.km)}`;
    // ③ 분위기
    const tags = TD.tagsOf(r);
    $('res-tags').innerHTML = tags.map(t => `<li class="${t.k}">${esc(t.t)}</li>`).join('');
    // ④ 넓이 (여행지는 읍·면·동 구성과 서울 대비, 놀 동네는 여의도 대비)
    if (isDong) {
      const km2 = TD.polysAreaKm2(r.dong.polys);
      $('g-size-k').textContent = '넓이';
      $('g-size').textContent = `약 ${km2 < 10 ? km2.toFixed(1) : Math.round(km2)}km²`;
      $('g-size2').textContent = `여의도(2.9km²)의 ${Math.max(0.1, km2 / 2.9).toFixed(1)}배`;
    } else {
      const st = TD.sggStats(r.sgg);
      $('g-size-k').textContent = '넓이·구성';
      $('g-size').textContent = `약 ${st.km2 >= 100 ? Math.round(st.km2 / 10) * 10 : Math.round(st.km2)}km²`;
      const seoul = st.km2 / 605;
      $('g-size2').textContent = `${st.mix} · 서울의 ${seoul >= 0.95 ? `${seoul.toFixed(1)}배` : `1/${Math.max(2, Math.round(1 / seoul))}`}`;
    }

    const lead = tags.find(t => COMMENTS[t.k]);
    const pool = COMMENTS[lead ? lead.k : 'city'];
    $('res-comment').textContent = pool[hash(`${r.lat.toFixed(3)},${r.lng.toFixed(3)}`) % pool.length];

    const info = TD.placeInfo(r.sgg), sn = searchName(r.sgg);
    const q = isDong ? `${sn} ${TD.dongBase(r.dong.name)}` : sn;   // 검색어
    const naver = q => `https://search.naver.com/search.naver?query=${encodeURIComponent(q)}`;
    $('res-spots').innerHTML = info.spots.length
      ? info.spots.map(x => `<li><a href="${naver(`${sn} ${x}`)}" target="_blank" rel="noopener">${esc(x)}</a></li>`).join('')
      : '<li class="none">숨은 여행지예요. 직접 탐험해 봐요!</li>';
    $('res-food').innerHTML = info.food.length
      ? info.food.map(x => `<li><a href="${naver(`${sn} ${x}`)}" target="_blank" rel="noopener">${esc(x)}</a></li>`).join('')
      : `<li><a href="https://map.kakao.com/?q=${encodeURIComponent(`${q} 맛집`)}" target="_blank" rel="noopener">${isDong ? '동네' : '근처'} 맛집 찾아보기</a></li>`;

    // 지도 링크는 대표점(군청·시내 또는 동 가운데)으로
    const label = (isDong ? `${TD.titleOf(r.sgg)} ${r.dong.name}` : TD.titleOf(r.sgg)).replace(/,/g, ' ');
    $('l-kakao').href = `https://map.kakao.com/link/map/${encodeURIComponent(label)},${r.c.lat.toFixed(6)},${r.c.lng.toFixed(6)}`;
    $('l-naver').href = `https://map.naver.com/p/search/${encodeURIComponent(TD.addressOf(r))}`;
    $('l-spots').href = naver(`${q} 가볼만한곳`);
    $('l-food').href = `https://map.kakao.com/?q=${encodeURIComponent(`${q} 맛집`)}`;
    $('l-food-t').textContent = isDong ? '동네 맛집' : '맛집 찾기';
    updateFavBtn();
    setView('result');
  }

  function updateFavBtn() {
    const e = S.currentEntry, on = !!(e && e.fav);
    $('btn-fav').setAttribute('aria-pressed', String(on));
    $('btn-fav-t').textContent = on ? '찜했어요' : '찜하기';
  }

  // ───────── 기록 ─────────
  function addHistory(r) {
    const e = { t: Date.now(), lat: +r.lat.toFixed(5), lng: +r.lng.toFixed(5), title: TD.fullTitleOf(r.sgg), dong: r.dong ? r.dong.name : '', unit: r.unit || 'sgg', fav: false };
    S.history.unshift(e);
    // 찜은 계속 남기고, 나머지는 최근 60개까지
    let n = 0;
    S.history = S.history.filter(h => h.fav || ++n <= 60);
    savePrefs();
    refreshHistory();
    return e;
  }
  function entryResult(e) { return TD.locateLatLng(world, e.lat, e.lng); }
  // 기록에 나온 시군구(여행지) 또는 동(놀 동네). 위치 → 지역 찾기는 한 번만
  const placeCache = new Map();
  function seenPlaces(unit) {
    const set = new Set();
    for (const e of S.history) {
      if (unit === 'dong' && e.unit !== 'dong') continue;
      const k = `${e.lat},${e.lng}`;
      if (!placeCache.has(k)) placeCache.set(k, entryResult(e));
      const r = placeCache.get(k);
      if (r) set.add(unit === 'dong' ? r.dong : r.sgg);
    }
    return set;
  }
  function refreshHistory() {
    const n = S.history.length, c = $('hist-count');
    c.hidden = !n;
    c.textContent = n > 99 ? '99+' : String(n);
    map.setHistory(S.history.map(h => ({ X: TD.toX(h.lng), Y: TD.toY(h.lat), fav: h.fav })));
    const favs = S.history.filter(h => h.fav).length;
    const st = $('stats');
    st.hidden = !n;
    st.textContent = `지금까지 ${n}번 던졌어요${favs ? ` · 찜 ${favs}곳` : ''}${S.noRepeat ? ' · 나온 곳은 빼고 던져요' : ''}`;
  }
  function dateText(t) {
    const d = new Date(t), now = new Date();
    const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (d.toDateString() === now.toDateString()) return `오늘 ${hm}`;
    return `${d.getFullYear() !== now.getFullYear() ? d.getFullYear() + '년 ' : ''}${d.getMonth() + 1}월 ${d.getDate()}일`;
  }
  function renderHistory() {
    const list = S.history.filter(h => S.histFilter === 'all' || h.fav);
    $('hist-empty').hidden = !!list.length;
    $('hist-empty').innerHTML = S.histFilter === 'fav' && S.history.length ? '아직 찜한 곳이 없어요.<br>마음에 드는 곳은 하트를 눌러 두세요.' : '아직 던진 기록이 없어요.<br>첫 다트를 던져 볼까요?';
    $('hist-clear').hidden = !S.history.some(h => !h.fav);
    $('hist-list').innerHTML = list.map(h => {
      const i = S.history.indexOf(h);
      return `<li class="h-item${h.fav ? ' fav' : ''}">
        <button class="h-main" type="button" data-show="${i}"><i class="h-dot"></i><span><span class="h-t">${esc(h.title)}${h.unit === 'dong' && h.dong ? ` ${esc(h.dong)}<span class="h-u">동네</span>` : ''}</span><span class="h-s">${esc(dateText(h.t))}</span></span></button>
        <button class="h-ic" type="button" data-fav="${i}" aria-pressed="${h.fav}" aria-label="${h.fav ? '찜 빼기' : '찜하기'}"><svg viewBox="0 0 24 24"><use href="#i-heart"/></svg></button>
        <button class="h-ic" type="button" data-del="${i}" aria-label="기록에서 지우기"><svg viewBox="0 0 24 24"><use href="#i-x"/></svg></button>
      </li>`;
    }).join('');
  }
  function showEntry(i) {
    const e = S.history[i];
    if (!e) return;
    const r = entryResult(e);
    if (!r) { toast('이 기록의 위치를 찾지 못했어요.'); return; }
    TD.focus(world, r, e.unit === 'dong' ? 'dong' : 'sgg');
    closeCollapse();
    map.show(r, true);
    showResult(r, e, 'history');
  }

  // ───────── 공유 ─────────
  function shareUrl(r) {
    const q = `?at=${r.lat.toFixed(5)},${r.lng.toFixed(5)}${r.unit === 'dong' ? '&u=dong' : ''}`;
    if (NATIVE) return SITE + q;
    if (!WEB || IN_FRAME) return '';
    return `${location.origin}${location.pathname}${q}`;
  }
  async function share() {
    const r = S.current;
    if (!r) return;
    const text = r.unit === 'dong'
      ? `여행다트가 골라 준 오늘 놀 동네는 ${TD.fullTitleOf(r.sgg)} ${r.dong.name}! 🎯`
      : `여행다트가 골라 준 다음 여행지는 ${TD.fullTitleOf(r.sgg)}! 🎯`;
    const url = shareUrl(r);
    if (navigator.share && !IN_FRAME) {
      try { await navigator.share(url ? { title: '여행다트', text, url } : { title: '여행다트', text }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const full = `${text}\n${url || TD.addressOf(r)}`;
    try { await navigator.clipboard.writeText(full); toast('공유할 글을 복사했어요. 붙여 넣어 보내 보세요!'); } catch (_) { toast(full, 6000); }
  }

  // ───────── 대화상자 ─────────
  function openSheet(d) {
    if (typeof d.showModal === 'function') { if (!d.open) d.showModal(); } else d.setAttribute('open', '');
  }
  function closeSheet(d) { if (typeof d.close === 'function') d.close(); else d.removeAttribute('open'); }

  function buildRegionDialog() {
    const box = $('region-groups');
    box.innerHTML = TD.REGIONS.map(g => {
      const chips = world.sido.filter(sd => g.sido.includes(sd.short))
        .map(sd => `<button type="button" class="sido" data-sido="${esc(sd.short)}" aria-pressed="false">${esc(sd.label)}</button>`).join('');
      return `<div class="grp" style="--c:${g.color}"><button type="button" class="grp-b" data-grp="${g.id}"><i></i>${esc(g.name)}</button><div class="sido-chips">${chips}</div></div>`;
    }).join('');
  }
  let regionDraft = null;
  function syncRegionDialog() {
    for (const b of document.querySelectorAll('#region-groups .sido')) b.setAttribute('aria-pressed', String(!regionDraft || regionDraft.has(b.dataset.sido)));
  }
  function allShorts() { return world.sido.map(sd => sd.short); }

  function buildDistDialog() {
    const sel = $('origin');
    const opts = TD.CITIES.map(c => `<option value="${esc(c.name)}">${esc(c.name)}</option>`);
    if (typeof S.origin === 'object') opts.unshift(`<option value="__me">${esc(S.origin.name)}</option>`);
    sel.innerHTML = opts.join('');
    sel.value = typeof S.origin === 'object' ? '__me' : S.origin;
    $('ranges').innerHTML = '<legend>거리</legend>' + TD.RANGES.map(r =>
      `<label class="range"><input type="radio" name="range" value="${r.id}"${r.id === S.range ? ' checked' : ''}><b>${esc(r.name)}</b><span>${esc(r.hint || '어디든 좋아요')}</span></label>`).join('');
    $('btn-geo').hidden = !('geolocation' in navigator) || IN_FRAME || !(WEB || NATIVE);
  }

  // ───────── 알림 ─────────
  let toastTimer = 0;
  // 알림 띄우기. 열린 대화상자보다 위에 보이도록 popover(맨 위 층)를 쓴다.
  const canPop = typeof HTMLElement.prototype.showPopover === 'function';
  function toast(msg, ms = 2600) {
    const t = $('toast');
    t.textContent = msg;
    $('live').textContent = msg;
    clearTimeout(toastTimer);
    if (canPop) {
      try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch (_) { /* 무시 */ }
      requestAnimationFrame(() => requestAnimationFrame(() => t.classList.add('on')));
    } else t.classList.add('on');
    toastTimer = setTimeout(() => {
      t.classList.remove('on');
      if (canPop) toastTimer = setTimeout(() => { try { t.hidePopover(); } catch (_) { /* 무시 */ } }, 260);
    }, ms);
  }

  // ───────── 레이아웃 ─────────
  const dock = $('dock');
  function updateSafe(animate) {
    if (!map) return;
    const W = window.innerWidth, H = window.innerHeight;
    const top = document.querySelector('.top').getBoundingClientRect().bottom + 6;
    const d = dock.getBoundingClientRect();
    let rect;
    if (W >= 860) rect = { x: 16, y: top, w: d.left - 32, h: H - top - 30 };
    else rect = { x: 6, y: top, w: W - 12, h: d.top - top - 8 };
    rect.w = Math.max(rect.w, 140);
    rect.h = Math.max(rect.h, 140);
    map.setSafe(rect, animate);
    const credit = $('credit');
    if (W < 860) { credit.style.bottom = `${Math.max(8, H - d.top + 8)}px`; } else credit.style.bottom = '';
  }
  function updateFade() {
    const b = $('dock-body');
    b.classList.toggle('more', b.scrollHeight - b.scrollTop - b.clientHeight > 8);
  }
  function closeCollapse() {
    dock.classList.remove('collapsed');
    $('grab').setAttribute('aria-expanded', 'true');
    $('grab').setAttribute('aria-label', '패널 접기');
  }

  // ───────── 설치 (PWA) ─────────
  let installEvt = null;
  function setupInstall() {
    if (NATIVE) { $('install').hidden = true; return; }
    const standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
    if (standalone) {
      $('install-text').textContent = '지금 앱으로 쓰고 있어요! 홈 화면에서 언제든 바로 열 수 있어요.';
      $('howto').hidden = true;
    }
    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();
      installEvt = e;
      $('btn-install').hidden = false;
    });
    $('btn-install').addEventListener('click', async () => {
      if (!installEvt) return;
      installEvt.prompt();
      try { await installEvt.userChoice; } catch (_) { /* 무시 */ }
      installEvt = null;
      $('btn-install').hidden = true;
    });
    window.addEventListener('appinstalled', () => toast('홈 화면에 여행다트를 설치했어요!'));
    if ('serviceWorker' in navigator && WEB && !IN_FRAME) {
      window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => { /* 오프라인 기능만 빠진다 */ }); });
    }
  }

  // ───────── 이벤트 ─────────
  function bind() {
    $('btn-throw').addEventListener('click', doThrow);
    document.addEventListener('keydown', e => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (document.querySelector('dialog[open]')) return;
      const tag = (e.target && e.target.tagName) || '';
      if (/^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(tag)) return;
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); doThrow(); }
    });
    $('btn-back').addEventListener('click', () => { S.current = null; S.currentEntry = null; map.clear(); setView('idle'); });
    $('btn-share').addEventListener('click', share);
    $('btn-fav').addEventListener('click', () => {
      let e = S.currentEntry;
      if (!e && S.current) e = addHistory(S.current);
      if (!e) return;
      e.fav = !e.fav;
      S.currentEntry = e;
      savePrefs();
      refreshHistory();
      updateFavBtn();
      toast(e.fav ? '찜 목록에 담았어요!' : '찜을 뺐어요.');
    });
    $('btn-reset').addEventListener('click', () => map.resetView());
    $('grab').addEventListener('click', () => {
      const c = dock.classList.toggle('collapsed');
      $('grab').setAttribute('aria-expanded', String(!c));
      $('grab').setAttribute('aria-label', c ? '패널 펼치기' : '패널 접기');
      requestAnimationFrame(() => updateSafe(true));
    });

    // 지역
    $('c-region').addEventListener('click', () => { regionDraft = S.sido ? new Set(S.sido) : null; syncRegionDialog(); openSheet($('d-region')); });
    $('region-groups').addEventListener('click', e => {
      const chip = e.target.closest('.sido'), grp = e.target.closest('.grp-b');
      if (!regionDraft) regionDraft = new Set(allShorts());
      if (chip) {
        const s = chip.dataset.sido;
        if (regionDraft.has(s)) regionDraft.delete(s); else regionDraft.add(s);
      } else if (grp) {
        const g = TD.REGIONS.find(x => x.id === grp.dataset.grp);
        const everyOn = g.sido.every(s => regionDraft.has(s));
        // 전국 상태에서 권역을 누르면 그 권역'만' 고른다
        if (regionDraft.size === allShorts().length) { regionDraft = new Set(g.sido); }
        else if (everyOn) g.sido.forEach(s => regionDraft.delete(s));
        else g.sido.forEach(s => regionDraft.add(s));
      } else return;
      syncRegionDialog();
    });
    $('region-all').addEventListener('click', () => { regionDraft = null; syncRegionDialog(); });
    $('d-region').addEventListener('close', () => {
      if ($('d-region').returnValue !== 'ok') return;
      if (regionDraft && !regionDraft.size) { toast('한 곳도 고르지 않아서 전국으로 할게요.'); regionDraft = null; }
      if (regionDraft && regionDraft.size === allShorts().length) regionDraft = null;
      S.sido = regionDraft;
      savePrefs();
      applyFilter();
    });

    // 거리
    let distBackup = null;
    $('c-dist').addEventListener('click', () => openDist());
    $('origin').addEventListener('change', e => {
      const v = e.target.value;
      if (v !== '__me') S.origin = v;
      applyFilter();
    });
    $('ranges').addEventListener('change', e => { if (e.target.name === 'range') { S.range = e.target.value; applyFilter(); } });
    $('btn-geo').addEventListener('click', () => {
      toast('위치를 찾는 중이에요…', 8000);
      navigator.geolocation.getCurrentPosition(p => {
        const { latitude: lat, longitude: lng } = p.coords;
        if (lat < 32.8 || lat > 38.9 || lng < 124 || lng > 132) { toast('지금 위치가 우리나라 밖이라 쓸 수 없어요.'); return; }
        S.origin = { name: '내 위치', lat: +lat.toFixed(3), lng: +lng.toFixed(3) };
        buildDistDialog();
        applyFilter();
        toast('내 위치를 출발지로 정했어요!');
      }, () => toast('위치를 가져오지 못했어요. 도시를 골라 주세요.'), { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
    });
    $('d-dist').addEventListener('close', () => {
      if ($('d-dist').returnValue !== 'ok' && distBackup) { S.origin = distBackup.origin; S.range = distBackup.range; }
      savePrefs();
      applyFilter();
      if (viewName === 'result' && S.current) showResult(S.current, S.currentEntry, S.mode);
    });
    const openDist = () => { distBackup = { origin: S.origin, range: S.range }; buildDistDialog(); openSheet($('d-dist')); };
    // 타일 어디를 눌러도 열리고, 키보드는 '바꾸기' 버튼으로
    $('g-trip-box').addEventListener('click', openDist);

    // 섬
    $('c-island').addEventListener('click', () => {
      S.noFerry = !S.noFerry;
      savePrefs();
      applyFilter();
      toast(S.noFerry ? '배를 타야 하는 작은 섬은 빼고 던질게요.' : '작은 섬에도 떨어질 수 있어요!');
    });

    // 기록
    $('btn-history').addEventListener('click', () => { renderHistory(); openSheet($('d-history')); });
    for (const [id, u] of [['u-sgg', 'sgg'], ['u-dong', 'dong']]) {
      $(id).addEventListener('click', () => {
        if (S.unit === u) return;
        S.unit = u;
        savePrefs();
        applyUnit();
        if (u === 'dong' && !S.sido && S.range === 'any') toast('놀 동네는 지역이나 거리를 정해 두면 가까운 곳이 나와요.', 3600);
      });
    }
    $('h-norepeat').checked = S.noRepeat;
    $('h-norepeat').addEventListener('change', e => {
      S.noRepeat = e.target.checked;
      savePrefs();
      refreshHistory();
      toast(S.noRepeat ? '이제 한 번 나온 곳은 다시 안 나와요. (여행지는 시군구, 놀 동네는 동 기준)' : '이제 나왔던 곳도 다시 나올 수 있어요.', 3400);
    });
    for (const [id, f] of [['h-all', 'all'], ['h-fav', 'fav']]) {
      $(id).addEventListener('click', () => {
        S.histFilter = f;
        $('h-all').setAttribute('aria-pressed', String(f === 'all'));
        $('h-fav').setAttribute('aria-pressed', String(f === 'fav'));
        renderHistory();
      });
    }
    $('hist-list').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.show != null) { closeSheet($('d-history')); showEntry(+b.dataset.show); return; }
      const i = +(b.dataset.fav != null ? b.dataset.fav : b.dataset.del), h = S.history[i];
      if (!h) return;
      if (b.dataset.fav != null) h.fav = !h.fav;
      else { S.history.splice(i, 1); if (S.currentEntry === h) S.currentEntry = null; }
      savePrefs(); refreshHistory(); renderHistory(); updateFavBtn();
    });
    let clearArm = 0;
    $('hist-clear').addEventListener('click', () => {
      const b = $('hist-clear');
      if (Date.now() - clearArm > 3000) { clearArm = Date.now(); b.textContent = '한 번 더 누르면 지워져요'; setTimeout(() => { b.textContent = '기록 지우기'; }, 3000); return; }
      clearArm = 0;
      b.textContent = '기록 지우기';
      S.history = S.history.filter(h => h.fav);
      if (S.currentEntry && !S.currentEntry.fav) S.currentEntry = null;
      savePrefs(); refreshHistory(); renderHistory(); updateFavBtn();
      toast('찜한 곳만 남기고 지웠어요.');
    });

    // 도움말
    $('btn-info').addEventListener('click', () => openSheet($('d-info')));
    for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', () => closeSheet(b.closest('dialog')));
    // 바깥(배경) 누르면 닫기
    for (const d of document.querySelectorAll('dialog.sheet')) {
      d.addEventListener('click', e => {
        if (e.target !== d) return;
        const r = d.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeSheet(d);
      });
    }

    map.onImpact = onImpact;
    map.onResult = onResult;
    map.onMoved = moved => { $('btn-reset').hidden = !moved; };
    map.onPinTap = i => {
      // 지도 핀 순서 = 기록 순서
      if (!map.busy()) showEntry(i);
    };
    map.onLandTap = (X, Y) => {
      if (map.busy() || viewName === 'loading' || viewName === 'roll') return;
      const r = TD.locateLatLng(world, TD.toLat(Y), TD.toLon(X));
      if (!r) return;
      TD.focus(world, r, S.unit);
      const cur = S.current;
      if (cur && cur.unit === r.unit && cur.sgg === r.sgg && (r.unit === 'sgg' || cur.dong === r.dong)) return;
      closeCollapse();
      map.show(r, true);
      showResult(r, null, 'pick');
      $('live').textContent = `${TD.addressOf(r)} 정보를 보여 드려요.`;
    };

    let rz = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(rz);
      rz = requestAnimationFrame(() => { map.resize(); updateSafe(false); });
    });
    if (window.ResizeObserver) new ResizeObserver(() => { updateSafe(true); updateFade(); }).observe(dock);
    $('dock-body').addEventListener('scroll', updateFade, { passive: true });
  }

  // ───────── 시작 ─────────
  function boot() {
    $('ver').textContent = VERSION;
    loadPrefs();
    try {
      world = TD.loadWorld(MAP_DATA);   // eslint-disable-line no-undef
    } catch (e) {
      $('v-loading').innerHTML = '<p class="hello"><strong>지도를 불러오지 못했어요</strong><span>새로고침해 주세요.</span></p>';
      return;
    }
    map = new TD.MapView($('map'), world);
    TD.world = world; TD.map = map;   // 디버깅·테스트용
    buildRegionDialog();
    bind();
    applyFilter();
    applyUnit();
    refreshHistory();
    setupInstall();
    updateSafe(false);
    if (document.fonts && document.fonts.load) document.fonts.load('16px Jua').then(() => map.markDirty(), () => {});

    // 공유 링크 (?at=위도,경도)
    const at = new URLSearchParams(location.search).get('at');
    const m = at && at.match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
    const r = m ? TD.locateLatLng(world, +m[1], +m[2]) : null;
    if (r) {
      TD.focus(world, r, new URLSearchParams(location.search).get('u') === 'dong' ? 'dong' : 'sgg');
      map.show(r, false);
      showResult(r, null, 'shared');
    } else {
      setView('idle');
    }
    document.documentElement.classList.add('ready');

    // 포트폴리오 미리보기 (?demo): 알아서 계속 던진다
    if (new URLSearchParams(location.search).has('demo')) {
      document.documentElement.classList.add('demo');
      dock.classList.add('collapsed');
      requestAnimationFrame(() => updateSafe(false));
      const loop = () => { if (!map.busy() && viewName !== 'roll') doThrow(); dock.classList.add('collapsed'); setTimeout(loop, 5200); };
      setTimeout(loop, 900);
    }
  }

  boot();
})();
