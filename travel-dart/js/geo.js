// 여행다트 — 지도 데이터 디코딩, 랜덤 지점 뽑기, 이름·주소·거리 계산
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});

  // ───────── 투영: 위도 36.5°에서 거리 비율이 맞는 등장방형. 월드 1단위 = 위도 1° ─────────
  const LON_C = 127.5, LAT_C = 36.5;
  const KX = Math.cos((LAT_C * Math.PI) / 180);
  const toX = lon => (lon - LON_C) * KX;
  const toY = lat => LAT_C - lat;
  const toLon = X => X / KX + LON_C;
  const toLat = Y => LAT_C - Y;

  // 권역 — 색은 지도 땅 색
  const REGIONS = [
    { id: 'capital', name: '수도권', sido: ['서울', '인천', '경기'], color: '#ffc4d6' },
    { id: 'gangwon', name: '강원', sido: ['강원'], color: '#a3e9cf' },
    { id: 'chung', name: '충청', sido: ['대전', '세종', '충북', '충남'], color: '#ffe48a' },
    { id: 'jeolla', name: '전라', sido: ['전남광주', '전북'], color: '#cdef98' },
    { id: 'gyeong', name: '경상', sido: ['부산', '대구', '울산', '경북', '경남'], color: '#d9ccff' },
    { id: 'jeju', name: '제주', sido: ['제주'], color: '#ffc896' },
  ];
  const METRO = new Set(['서울', '부산', '대구', '인천', '대전', '울산']);
  // 화면에 보일 시도 이름 (칩·주소용)
  const SIDO_LABEL = { 전남광주: '광주·전남' };

  // 출발지 후보 (시청 부근 좌표)
  const CITIES = [
    ['서울', 37.5665, 126.978], ['인천', 37.4563, 126.7052], ['수원', 37.2636, 127.0286],
    ['성남', 37.42, 127.1267], ['고양', 37.6584, 126.832], ['용인', 37.2411, 127.1776],
    ['의정부', 37.7381, 127.0338], ['춘천', 37.8813, 127.7298], ['원주', 37.3422, 127.9202],
    ['강릉', 37.7519, 128.8761], ['속초', 38.207, 128.5918], ['대전', 36.3504, 127.3845],
    ['세종', 36.48, 127.289], ['청주', 36.6424, 127.489], ['충주', 36.991, 127.926],
    ['천안', 36.8151, 127.1139], ['전주', 35.8242, 127.148], ['군산', 35.9676, 126.7366],
    ['광주', 35.1595, 126.8526], ['목포', 34.8118, 126.3922], ['여수', 34.7604, 127.6622],
    ['순천', 34.9506, 127.4872], ['대구', 35.8714, 128.6014], ['포항', 36.019, 129.3435],
    ['안동', 36.5684, 128.7294], ['경주', 35.8562, 129.2247], ['구미', 36.1195, 128.3446],
    ['부산', 35.1796, 129.0756], ['울산', 35.5384, 129.3114], ['창원', 35.228, 128.6811],
    ['진주', 35.18, 128.1076], ['통영', 34.8544, 128.4331], ['제주', 33.4996, 126.5312],
    ['서귀포', 33.2541, 126.56],
  ].map(([name, lat, lng]) => ({ name, lat, lng }));

  // '어디쯤' 설명에만 쓰는 기준 도시 (출발지 목록보다 촘촘하게, 시청 위치)
  const REF_CITIES = CITIES.concat([
    ['평택', 36.9921, 127.1129], ['파주', 37.7599, 126.78], ['제천', 37.1326, 128.1909],
    ['동해', 37.5247, 129.1143], ['삼척', 37.45, 129.1652], ['태백', 37.1641, 128.9856],
    ['공주', 36.4465, 127.119], ['서산', 36.7848, 126.4503], ['보령', 36.3334, 126.6127],
    ['익산', 35.9483, 126.9576], ['정읍', 35.5699, 126.8559], ['남원', 35.4164, 127.3904],
    ['영주', 36.8057, 128.624], ['김천', 36.1398, 128.1136], ['거제', 34.8806, 128.6211],
  ].map(([name, lat, lng]) => ({ name, lat, lng })));

  // 거리 조건 (직선거리 km)
  const RANGES = [
    { id: 'any', name: '상관없어요', min: 0, max: Infinity },
    { id: 'near', name: '가까이', hint: '~60km', min: 0, max: 60 },
    { id: 'day', name: '당일치기', hint: '30~150km', min: 30, max: 150 },
    { id: 'night', name: '1박 2일', hint: '120~300km', min: 120, max: 300 },
    { id: 'far', name: '멀리멀리', hint: '250km~', min: 250, max: Infinity },
  ];

  // ───────── 문자열 → 정수 배열 (zigzag varint, base64url 알파벳) ─────────
  const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const LUT = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) LUT[ALPHA.charCodeAt(i)] = i;
  function decodeVarints(s) {
    const out = [];
    let v = 0, mul = 1;
    for (let i = 0; i < s.length; i++) {
      const c = LUT[s.charCodeAt(i)];
      v += (c & 31) * mul;
      if (c & 32) mul *= 32;
      else { out.push(v % 2 ? -(v + 1) / 2 : v / 2); v = 0; mul = 1; }
    }
    return out;
  }

  function bboxOf(polys, b = [Infinity, Infinity, -Infinity, -Infinity]) {
    for (const rings of polys) for (const r of rings) for (let i = 0; i < r.length; i += 2) {
      if (r[i] < b[0]) b[0] = r[i];
      if (r[i] > b[2]) b[2] = r[i];
      if (r[i + 1] < b[1]) b[1] = r[i + 1];
      if (r[i + 1] > b[3]) b[3] = r[i + 1];
    }
    return b;
  }
  function addRings(path, polys) {
    for (const rings of polys) for (const r of rings) {
      path.moveTo(r[0], r[1]);
      for (let i = 2; i < r.length; i += 2) path.lineTo(r[i], r[i + 1]);
      path.closePath();
    }
    return path;
  }

  // ───────── 지도 불러오기 ─────────
  function loadWorld(D) {
    const ox = D.origin[0], oy = D.origin[1], q = D.q;
    const wx = x => toX(ox + x / q), wy = y => toY(oy + y / q);

    const nums = decodeVarints(D.arcs);
    const arcs = [];
    for (let p = 0; p < nums.length;) {
      const n = nums[p++], a = new Float64Array(n * 2);
      let x = 0, y = 0;
      for (let i = 0; i < n; i++) { x += nums[p++]; y += nums[p++]; a[i * 2] = wx(x); a[i * 2 + 1] = wy(y); }
      arcs.push(a);
    }
    const stitch = refs => {
      const pts = [];
      refs.forEach((r, j) => {
        const a = arcs[r < 0 ? ~r : r], n = a.length / 2;
        for (let i = j > 0 ? 1 : 0; i < n; i++) {
          const k = r < 0 ? n - 1 - i : i;
          pts.push(a[k * 2], a[k * 2 + 1]);
        }
      });
      return Float64Array.from(pts);
    };
    // geometry → { polys, refs }  (refs: 쓰인 arc 번호들 — 해안 판정용)
    const geom = s => {
      const n = decodeVarints(s), polys = [], used = [];
      let p = 0;
      const np = n[p++];
      for (let a = 0; a < np; a++) {
        const nr = n[p++], rings = [];
        for (let b = 0; b < nr; b++) {
          const na = n[p++], refs = [];
          let prev = 0;
          for (let c = 0; c < na; c++) { prev += n[p++]; refs.push(prev); used.push(prev < 0 ? ~prev : prev); }
          rings.push(stitch(refs));
        }
        polys.push(rings);
      }
      return { polys, used };
    };
    const rawRings = s => {
      const n = decodeVarints(s), rings = [];
      let p = 0;
      const nr = n[p++];
      for (let r = 0; r < nr; r++) {
        const cnt = n[p++], a = new Float64Array(cnt * 2);
        let x = 0, y = 0;
        for (let i = 0; i < cnt; i++) { x += n[p++]; y += n[p++]; a[i * 2] = wx(x); a[i * 2 + 1] = wy(y); }
        rings.push(a);
      }
      return [rings];
    };

    const groupOf = short => REGIONS.find(r => r.sido.includes(short));
    const sido = D.sido.map((s, i) => ({
      i, name: s.n, short: s.short, label: SIDO_LABEL[s.short] || s.short,
      region: groupOf(s.short), at: [wx(s.p[0]), wy(s.p[1])], sgg: [],
    }));
    const sgg = D.sgg.map((s, i) => {
      const { polys } = geom(s.g);
      const o = { i, name: s.n, sido: sido[s.s], at: [wx(s.p[0]), wy(s.p[1])], polys, bbox: bboxOf(polys), dongs: [] };
      o.sido.sgg.push(o);
      return o;
    });
    const cls = D.arcClass;
    const dong = D.dong.map((d, i) => {
      const { polys, used } = geom(d.g);
      const o = { i, name: d.n, gu: d.u || '', sgg: sgg[d.k], polys, bbox: bboxOf(polys), coast: used.some(a => cls[a] === '3') };
      o.sgg.dongs.push(o);
      return o;
    });
    for (const sd of sido) {
      sd.bbox = [Infinity, Infinity, -Infinity, -Infinity];
      for (const s of sd.sgg) bboxOf([[Float64Array.of(s.bbox[0], s.bbox[1], s.bbox[2], s.bbox[3])]], sd.bbox);
    }
    const ferry = geom(D.ferry).polys.map(rings => ({ rings: [rings[0]], bbox: bboxOf([[rings[0]]]) }));

    // Path2D (월드 좌표) — 한 번만 만든다
    const sidoPath = sido.map(sd => { const p = new Path2D(); for (const s of sd.sgg) addRings(p, s.polys); return p; });
    const land = new Path2D();
    for (const s of sgg) addRings(land, s.polys);
    const lines = [null, new Path2D(), new Path2D(), new Path2D(), new Path2D()];
    arcs.forEach((a, i) => {
      const c = +cls[i];
      if (!c) return;
      const p = lines[c];
      p.moveTo(a[0], a[1]);
      for (let k = 2; k < a.length; k += 2) p.lineTo(a[k], a[k + 1]);
    });
    const north = addRings(new Path2D(), rawRings(D.north));
    const others = new Path2D();
    for (const s of D.others) addRings(others, rawRings(s));

    return { sido, sgg, dong, ferry, paths: { sido: sidoPath, land, lines, north, others } };
  }

  // ───────── 기하 ─────────
  function inPolys(polys, x, y) {
    let inside = false;
    for (const rings of polys) for (const r of rings) {
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const yi = r[i + 1], yj = r[j + 1];
        if ((yi > y) !== (yj > y) && x < ((r[j] - r[i]) * (y - yi)) / (yj - yi) + r[i]) inside = !inside;
      }
    }
    return inside;
  }
  const inBox = (b, x, y) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];

  // 두 위경도 사이 거리 (km)
  function distKm(lat1, lng1, lat2, lng2) {
    const R = 6371, r = Math.PI / 180;
    const dLat = (lat2 - lat1) * r, dLng = (lng2 - lng1) * r;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  // 8방위 (from → to)
  function bearingName(lat1, lng1, lat2, lng2) {
    const r = Math.PI / 180;
    const y = Math.sin((lng2 - lng1) * r) * Math.cos(lat2 * r);
    const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lng2 - lng1) * r);
    const deg = (Math.atan2(y, x) / r + 360) % 360;
    return ['북', '북동', '동', '남동', '남', '남서', '서', '북서'][Math.round(deg / 45) % 8];
  }

  // 월드 bbox에서 출발지까지 거리의 하한 (km, 여유 있게)
  function boxMinKm(b, o) {
    const X = toX(o.lng), Y = toY(o.lat);
    const dx = Math.max(b[0] - X, 0, X - b[2]), dy = Math.max(b[1] - Y, 0, Y - b[3]);
    return Math.hypot(dx, dy) * 111.2 * 0.93;
  }
  function boxMaxKm(b, o) {
    const X = toX(o.lng), Y = toY(o.lat);
    const dx = Math.max(Math.abs(b[0] - X), Math.abs(b[2] - X)), dy = Math.max(Math.abs(b[1] - Y), Math.abs(b[3] - Y));
    return Math.hypot(dx, dy) * 111.2 * 1.07;
  }

  function inFerry(world, X, Y) {
    for (const f of world.ferry) if (inBox(f.bbox, X, Y) && inPolys([f.rings], X, Y)) return true;
    return false;
  }

  // ───────── 조건에 맞는 후보 시군구 ─────────
  // opts: { sido: Set<sido index> | null, origin: {lat,lng} | null, min, max, noFerry }
  function candidates(world, opts) {
    return world.sgg.filter(s => {
      if (opts.sido && !opts.sido.has(s.sido.i)) return false;
      if (opts.origin) {
        if (boxMinKm(s.bbox, opts.origin) > opts.max) return false;
        if (boxMaxKm(s.bbox, opts.origin) < opts.min) return false;
      }
      if (opts.unit === 'sgg') {
        // 여행지(시군구) 단위: 가는 길을 재는 대표점(군청·시내)도 조건 안에 있어야 한다
        const c = sggCenter(s);
        if (opts.origin) {
          const km = distKm(opts.origin.lat, opts.origin.lng, c.lat, c.lng);
          if (km < opts.min || km > opts.max) return false;
        }
        if (opts.noFerry && inFerry(world, c.X, c.Y)) return false;
      }
      return true;
    });
  }

  // 놀 동네(동 단위): 시군구 후보 안의 동·읍 (시골 면은 빼고)
  function dongCandidates(world, list, opts) {
    const out = [];
    for (const s of list) for (const d of s.dongs) {
      if (/면$/.test(d.name)) continue;
      const c = dongCenter(d);
      if (opts.origin) {
        const km = distKm(opts.origin.lat, opts.origin.lng, c.lat, c.lng);
        if (km < opts.min || km > opts.max) continue;
      }
      if (opts.noFerry && inFerry(world, c.X, c.Y)) continue;
      out.push(d);
    }
    return out;
  }
  // 동 하나 안의 한 점 (동은 크기와 상관없이 같은 확률로 고르고, 다트는 그 동 안에 꽂힌다)
  function sampleInDong(world, d, opts, rnd = Math.random) {
    const b = d.bbox, o = opts.origin;
    for (let t = 0; t < 4000; t++) {
      const X = b[0] + rnd() * (b[2] - b[0]), Y = b[1] + rnd() * (b[3] - b[1]);
      if (!inPolys(d.polys, X, Y)) continue;
      if (o) {
        const km = distKm(o.lat, o.lng, toLat(Y), toLon(X));
        if (km < opts.min || km > opts.max) continue;
      }
      if (opts.noFerry && inFerry(world, X, Y)) continue;
      return { X, Y, lat: toLat(Y), lng: toLon(X), sgg: d.sgg, dong: d, ferry: inFerry(world, X, Y) };
    }
    const c = dongCenter(d);
    return { X: c.X, Y: c.Y, lat: c.lat, lng: c.lng, sgg: d.sgg, dong: d, ferry: inFerry(world, c.X, c.Y) };
  }

  // 후보 안에서 면적 기준으로 고르게 한 점을 뽑는다 (없으면 null)
  function samplePoint(world, list, opts, rnd = Math.random, tries = 60000) {
    if (!list.length) return null;
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const s of list) {
      b[0] = Math.min(b[0], s.bbox[0]); b[1] = Math.min(b[1], s.bbox[1]);
      b[2] = Math.max(b[2], s.bbox[2]); b[3] = Math.max(b[3], s.bbox[3]);
    }
    // 등장방형이라 남쪽일수록 실제 면적이 크게 잡히지 않도록 cos(위도)로 보정
    const cosMax = Math.cos((toLat(b[3]) * Math.PI) / 180);
    const o = opts.origin;
    for (let t = 0; t < tries; t++) {
      const X = b[0] + rnd() * (b[2] - b[0]), Y = b[1] + rnd() * (b[3] - b[1]);
      if (rnd() > Math.cos((toLat(Y) * Math.PI) / 180) / cosMax) continue;
      if (o) {
        const d = distKm(o.lat, o.lng, toLat(Y), toLon(X));
        if (d < opts.min || d > opts.max) continue;
      }
      let hit = null;
      for (const s of list) if (inBox(s.bbox, X, Y) && inPolys(s.polys, X, Y)) { hit = s; break; }
      if (!hit) continue;
      if (opts.noFerry && inFerry(world, X, Y)) continue;
      return locate(world, hit, X, Y);
    }
    return null;
  }

  // 시군구 s 안의 (X,Y) → 읍면동까지 찾아 결과 객체로
  function locate(world, s, X, Y) {
    let d = s.dongs.find(d => inBox(d.bbox, X, Y) && inPolys(d.polys, X, Y));
    if (!d) {   // 단순화 경계 오차 대비: 가장 가까운 읍·면·동
      let best = Infinity;
      for (const c of s.dongs) {
        const dx = (c.bbox[0] + c.bbox[2]) / 2 - X, dy = (c.bbox[1] + c.bbox[3]) / 2 - Y;
        if (dx * dx + dy * dy < best) { best = dx * dx + dy * dy; d = c; }
      }
    }
    const lat = toLat(Y), lng = toLon(X);
    return { X, Y, lat, lng, sgg: s, dong: d, ferry: inFerry(world, X, Y) };
  }

  // 위경도 → 결과 (공유 링크용). 육지가 아니면 null
  function locateLatLng(world, lat, lng) {
    const X = toX(lng), Y = toY(lat);
    const s = world.sgg.find(s => inBox(s.bbox, X, Y) && inPolys(s.polys, X, Y));
    return s ? locate(world, s, X, Y) : null;
  }

  // ───────── 이름·주소·설명 ─────────
  function titleOf(s) {
    const sd = s.sido;
    if (METRO.has(sd.short)) return `${sd.short} ${s.name}`;
    if (sd.short === '전남광주' && s.name.endsWith('구')) return `광주 ${s.name}`;
    if (sd.short === '세종') return '세종시';
    return s.name;
  }
  // 같은 이름의 군(고성군 등)을 구별하기 위한 긴 제목
  function fullTitleOf(s) {
    const t = titleOf(s);
    if (METRO.has(s.sido.short) || s.sido.short === '세종' || t.startsWith('광주 ')) return t;
    return `${s.sido.label} ${t}`;
  }
  function addressOf(r) {
    const parts = [r.sgg.sido.name];
    if (r.sgg.name !== '세종시') parts.push(r.sgg.name);
    if (r.unit === 'sgg') return parts.join(' ');
    if (r.dong && r.dong.gu) parts.push(r.dong.gu);
    if (r.dong) parts.push(r.dong.name);
    return parts.join(' ');
  }
  // 검색용 동 이름: 성수2가1동 → 성수동, 역삼1동 → 역삼동
  function dongBase(name) { return name.replace(/제?\d+(·\d+)*가?(제?\d+)?동$/, '동'); }
  function placeKey(s) { return `${s.sido.short} ${s.name}`; }
  function placeInfo(s) {
    const P = typeof PLACES !== 'undefined' ? PLACES : window.PLACES;   // eslint-disable-line no-undef
    const p = (P && P[placeKey(s)]) || null;
    return p ? { spots: p[0].split(' · '), food: p[1] ? p[1].split(' · ') : [] } : { spots: [], food: [] };
  }

  // 결과를 설명하는 작은 태그들
  function tagsOf(r) {
    const tags = [];
    const dn = r.dong ? r.dong.name : '';
    const ferry = (r.c || r).ferry;
    if (r.sgg.sido.short === '제주' && !ferry) tags.push({ k: 'plane', t: '비행기 타고 제주' });
    if (r.unit === 'sgg') {
      const s = r.sgg;
      if (ferry) tags.push({ k: 'boat', t: '배 타고 가는 섬' });
      else if (s.sido.short !== '제주' && (r.sea !== undefined ? r.sea : s.dongs.some(d => d.coast))) tags.push({ k: 'sea', t: '바다를 끼고 있어요' });
      const nd = s.dongs.filter(d => !/(읍|면)$/.test(d.name)).length;
      if (/구$/.test(s.name) || nd / s.dongs.length >= 0.5) tags.push({ k: 'city', t: '북적북적 도시' });
      else if (/시$/.test(s.name)) tags.push({ k: 'mix', t: '도시와 시골이 함께' });
      else tags.push({ k: 'field', t: '한적한 시골 마을' });
      return tags;
    }
    if (ferry) tags.push({ k: 'boat', t: '배 타고 가는 섬' });
    else if ((r.sea !== undefined ? r.sea : r.dong && r.dong.coast) && r.sgg.sido.short !== '제주') tags.push({ k: 'sea', t: '바다가 가까워요' });
    else if (r.sea !== undefined ? r.sea : r.dong && r.dong.coast) tags.push({ k: 'sea', t: '바닷가 마을' });
    if (/면$/.test(dn)) tags.push({ k: 'field', t: '한적한 시골 마을' });
    else if (/읍$/.test(dn)) tags.push({ k: 'town', t: '아담한 읍내' });
    else if (METRO.has(r.sgg.sido.short) || /구$/.test(r.sgg.name) || (r.dong && r.dong.gu)) tags.push({ k: 'city', t: '북적북적 도시' });
    else tags.push({ k: 'city', t: '시내 동네' });
    return tags;
  }

  // 시군구의 '중심가' — 시는 동(洞) 지역 가운데, 군은 군 이름이 붙은 읍(없으면 첫 읍)
  // 군청이 '군 이름+읍'에 있지 않은 곳 (2026년 기준)
  const GUNCHEONG = {
    '전남광주 신안군': '압해읍', '전북 완주군': '용진읍', '울산 울주군': '청량읍', '경북 칠곡군': '왜관읍',
    '경북 청도군': '화양읍', '경북 고령군': '대가야읍', '경남 함안군': '가야읍', '강원 고성군': '간성읍',
    '강원 철원군': '갈말읍', '대구 달성군': '논공읍',
  };
  const METRO_HALL = { 서울: '서울', 부산: '부산', 대구: '대구', 인천: '인천', 대전: '대전', 울산: '울산' };
  function localCenter(s) {
    if (s._center !== undefined) return s._center;
    let c = null;
    const mid = d => [(d.bbox[0] + d.bbox[2]) / 2, (d.bbox[1] + d.bbox[3]) / 2];
    const base = s.name.replace(/(시|군)$/, '');
    const metroGu = s.name.endsWith('구') && (METRO.has(s.sido.short) || s.sido.short === '전남광주');
    if (metroGu) {
      // 광역시의 구: 그 도시의 시청을 기준으로
      const city = CITIES.find(x => x.name === (METRO_HALL[s.sido.short] || '광주'));
      c = { X: toX(city.lng), Y: toY(city.lat), name: `${city.name} 시청`, urban: new Set(), hall: true };
    } else {
      if (s.name.endsWith('시')) {
        const ds = s.dongs.filter(d => /동$/.test(d.name));
        if (ds.length) {
          const pts = ds.map(mid);
          const X = pts.reduce((a, p) => a + p[0], 0) / pts.length, Y = pts.reduce((a, p) => a + p[1], 0) / pts.length;
          c = { X, Y, name: s.sido.short === '세종' ? '세종 시내' : `${base} 시내`, urban: new Set(ds) };
        }
      } else if (s.name.endsWith('군')) {
        const want = GUNCHEONG[`${s.sido.short} ${s.name}`];
        const eup = (want && s.dongs.find(d => d.name === want)) || s.dongs.find(d => d.name === `${base}읍`) || s.dongs.find(d => /읍$/.test(d.name));
        if (eup) { const [X, Y] = mid(eup); c = { X, Y, name: eup.name, urban: new Set([eup]) }; }
      }
    }
    if (c) { c.lat = toLat(c.Y); c.lng = toLon(c.X); }
    s._center = c;
    return c;
  }

  // 폴리곤 넓이 (km²) — 월드 좌표 신발끈 공식에 위도 보정
  function polysAreaKm2(polys) {
    let total = 0;
    for (const rings of polys) rings.forEach((r, k) => {
      let a = 0, sy = 0;
      const n = r.length / 2;
      for (let i = 0, j = n - 1; i < n; j = i++) { a += (r[j * 2] + r[i * 2]) * (r[j * 2 + 1] - r[i * 2 + 1]); sy += r[i * 2 + 1]; }
      const lat = toLat(sy / n);
      const km2 = Math.abs(a / 2) * 110.57 * 111.32 * Math.cos((lat * Math.PI) / 180) / KX;
      total += k === 0 ? km2 : -km2;
    });
    return total;
  }
  // 시군구 한눈에: 넓이, 읍·면·동 구성
  function sggStats(s) {
    if (s._stats) return s._stats;
    const c = { 읍: 0, 면: 0, 동: 0 };
    for (const d of s.dongs) { const k = d.name.slice(-1); if (k in c) c[k]++; else c.동++; }
    const mix = [c.읍 && `${c.읍}읍`, c.면 && `${c.면}면`, c.동 && `${c.동}동`].filter(Boolean).join(' ');
    s._stats = { km2: polysAreaKm2(s.polys), count: s.dongs.length, mix };
    return s._stats;
  }
  // 읍면동 이름을 쓸 자리 (폴리곤 안쪽)
  function labelPoint(d) {
    if (d._lp) return d._lp;
    const b = d.bbox, cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    let best = inPolys(d.polys, cx, cy) ? [cx, cy] : null;
    if (!best) {
      let bd = Infinity;
      for (let i = 1; i < 8; i++) for (let j = 1; j < 8; j++) {
        const x = b[0] + ((b[2] - b[0]) * i) / 8, y = b[1] + ((b[3] - b[1]) * j) / 8;
        const dd = (x - cx) ** 2 + (y - cy) ** 2;
        if (dd < bd && inPolys(d.polys, x, y)) { bd = dd; best = [x, y]; }
      }
    }
    d._lp = best || [cx, cy];
    return d._lp;
  }
  // 대략 가는 길 (대표점까지)
  function tripOf(o, r) {
    const p = r.c || r;   // 대표점 (시군구: 군청·시내, 동: 동 가운데)
    const km = distKm(o.lat, o.lng, p.lat, p.lng);
    const originJeju = o.lat < 33.7, destJeju = r.sgg.sido.short === '제주';
    if (p.ferry) return { km, mode: 'boat', text: '배를 타야 해요' };
    if (originJeju !== destJeju) return { km, mode: 'plane', text: '비행기나 배로 가요' };
    // 어림 계산: 도로 거리 ≈ 직선 × 1.22
    // (서울→부산 4시간 40분, 서울→춘천 1시간 30분, 부산→대구 1시간 40분, 서울 시내 10km 20분쯤)
    // 40km 아래는 시내 길이라 시속 25 → 50km, 그 위는 고속도로를 타면서 50 → 85km
    const road = km * 1.22;
    const v = road < 40 ? 25 + 25 * (road / 40) : 50 + 35 * Math.min(1, (road - 40) / 160);
    const min = Math.max(10, Math.round((road / v) * 60 / 10) * 10);
    const h = Math.floor(min / 60), m = min % 60;
    return { km, mode: 'car', text: `차로 ${h ? `${h}시간` : ''}${h && m ? ' ' : ''}${m ? `${m}분` : ''}쯤` };
  }

  // 결과가 어디쯤인지 [주요 문장, 보조 문장]
  function whereParts(r) {
    if (r.unit === 'sgg') return sggWhereParts(r.sgg);
    const c = r.c || r;
    const s = whereText(Object.assign({}, r, { lat: c.lat, lng: c.lng })).split(' · ');
    return [s[0], s[1] || sggPos(r.sgg, c)];
  }
  function whereText(r) {
    const parts = [];
    const c = localCenter(r.sgg);
    const km = n => (n < 1 ? '1km 안쪽' : `약 ${Math.round(n)}km`);
    let localName = '';
    if (c) {
      const d = distKm(c.lat, c.lng, r.lat, r.lng);
      if (c.hall && d < 2) parts.push(`${c.name} 바로 근처예요`);
      else if (!c.hall && (c.urban.has(r.dong) || d < 2.5)) parts.push(`${c.name}에 있어요`);
      else parts.push(`${c.name}에서 ${bearingName(c.lat, c.lng, r.lat, r.lng)}쪽으로 ${km(d)}`);
      localName = c.name.replace(/ 시내$| 시청$|읍$/, '');
      if (c.hall) return parts.join(' · ');
    }
    const nc = nearestCity(r.lat, r.lng);
    if (!c || (nc.city.name !== localName && nc.km < 90)) {
      if (nc.km < 4) parts.push(`${nc.city.name} 시내에 있어요`);
      else parts.push(`${nc.city.name}에서 ${nc.dir}쪽으로 ${km(nc.km)}`);
    }
    return parts.join(' · ');
  }

  function nearestCity(lat, lng) {
    let best = null, bd = Infinity;
    for (const c of REF_CITIES) {
      const d = distKm(c.lat, c.lng, lat, lng);
      if (d < bd) { bd = d; best = c; }
    }
    return { city: best, km: bd, dir: bearingName(best.lat, best.lng, lat, lng) };
  }

  // ───────── 대표점과 단위 ─────────
  function dongCenter(d) {
    if (!d._c) { const [X, Y] = labelPoint(d); d._c = { X, Y, lat: toLat(Y), lng: toLon(X) }; }
    return d._c;
  }
  // 시군구를 대표하는 한 점: 군은 군청 읍, 시는 시내(동 지역) 가운데, 광역시 구는 그 구의 동 가운데
  function sggCenter(s) {
    if (s._sc) return s._sc;
    const lc = localCenter(s);
    const towns = s.dongs.filter(d => /(동|읍)$/.test(d.name));
    const use = towns.length ? towns : s.dongs;
    let X = 0, Y = 0;
    if (lc && !lc.hall && lc.urban.size === 1) ({ X, Y } = dongCenter([...lc.urban][0]));
    else if (lc && !lc.hall) { X = lc.X; Y = lc.Y; }
    else {
      for (const d of use) { const c = dongCenter(d); X += c.X; Y += c.Y; }
      X /= use.length; Y /= use.length;
    }
    if (!inPolys(s.polys, X, Y)) {   // 섬이 흩어졌거나 모양이 굽은 곳: 가장 가까운 동·읍 가운데
      let bd = Infinity, bx = X, by = Y;
      for (const d of use) { const c = dongCenter(d), dd = (c.X - X) ** 2 + (c.Y - Y) ** 2; if (dd < bd) { bd = dd; bx = c.X; by = c.Y; } }
      X = bx; Y = by;
    }
    s._sc = { X, Y, lat: toLat(Y), lng: toLon(X) };
    return s._sc;
  }
  // 정말 바다에 닿는지: 경계 자료의 작은 틈도 '해안'으로 잡히기 때문에(세종·송파 등),
  // 경계에서 바깥으로 0.4km 떨어진 곳이 어느 시군구에도 속하지 않아야 바다로 본다
  // (틈은 수십 m 라 0.4km 밖은 이웃 땅이고, 좁은 해협·강 하구는 바다로 남는다)
  function touchesSea(world, d) {
    if (!d || !d.coast) return false;
    if (d._sea !== undefined) return d._sea;
    const m = 0.03, b = d.bbox;
    const near = world.sgg.filter(s => s.bbox[0] < b[2] + m && s.bbox[2] > b[0] - m && s.bbox[1] < b[3] + m && s.bbox[3] > b[1] - m);
    const onLand = (X, Y) => near.some(s => inBox(s.bbox, X, Y) && inPolys(s.polys, X, Y));
    const step = 0.4 / 111.2;
    let sea = false;
    outer: for (const rings of d.polys) {
      const r = rings[0], n = r.length / 2, inc = Math.max(1, Math.floor(n / 80));
      for (let i = 0; i < n; i += inc) {
        const x = r[2 * i], y = r[2 * i + 1];
        for (let k = 0; k < 8; k++) {
          const cx = Math.cos((k * Math.PI) / 4), cy = Math.sin((k * Math.PI) / 4);
          if (!onLand(x + cx * step, y + cy * step)) { sea = true; break outer; }
        }
      }
    }
    d._sea = sea;
    return sea;
  }
  // 결과에 단위('sgg' 여행지 / 'dong' 놀 동네)와 대표점을 붙인다
  function focus(world, r, unit) {
    r.unit = unit === 'dong' && r.dong ? 'dong' : 'sgg';
    const c = r.unit === 'dong' ? dongCenter(r.dong) : sggCenter(r.sgg);
    r.c = { X: c.X, Y: c.Y, lat: c.lat, lng: c.lng, ferry: inFerry(world, c.X, c.Y) };
    r.sea = r.unit === 'dong' ? touchesSea(world, r.dong) : r.sgg.dongs.some(d => touchesSea(world, d));
    return r;
  }
  const MAJOR = new Set(['서울', '부산', '대구', '인천', '광주', '대전', '울산']);
  const kmWord = n => (n < 1 ? '1km 안쪽' : `약 ${Math.round(n)}km`);
  // 시도 안에서 어디쯤 (강원 서쪽, 경북 한가운데)
  function sidoPos(s) {
    const sd = s.sido;
    if (sd.sgg.length < 2) return '';
    if (!sd._pos) {
      let A = 0, X = 0, Y = 0;
      for (const g of sd.sgg) { const a = sggStats(g).km2, c = sggCenter(g); A += a; X += a * c.X; Y += a * c.Y; }
      sd._pos = { lat: toLat(Y / A), lng: toLon(X / A), R: Math.sqrt(A / Math.PI) };
    }
    const c = sggCenter(s), p = sd._pos, d = distKm(p.lat, p.lng, c.lat, c.lng);
    return d < p.R * 0.35 ? `${sd.label} 한가운데` : `${sd.label} ${bearingName(p.lat, p.lng, c.lat, c.lng)}쪽`;
  }
  // 시군구 안에서 어디쯤 (성동구 북쪽)
  function sggPos(s, c) {
    const sc = sggCenter(s), R = Math.sqrt(sggStats(s).km2 / Math.PI), d = distKm(sc.lat, sc.lng, c.lat, c.lng);
    return d < R * 0.35 ? `${s.name} 한가운데` : `${s.name} ${bearingName(sc.lat, sc.lng, c.lat, c.lng)}쪽`;
  }
  // 여행지(시군구) 단위의 '어디쯤': 가까운 큰 도시 기준 + 시도 안 위치
  function sggWhereParts(s) {
    const c = sggCenter(s), lc = localCenter(s);
    if (lc && lc.hall) {
      const d = distKm(lc.lat, lc.lng, c.lat, c.lng);
      return [d < 3 ? `${lc.name} 바로 근처예요` : `${lc.name}에서 ${bearingName(lc.lat, lc.lng, c.lat, c.lng)}쪽으로 ${kmWord(d)}`, ''];
    }
    if (s.sido.short === '제주') {   // 제주는 한라산을 기준으로
      const h = { lat: 33.3617, lng: 126.5292 }, d = distKm(h.lat, h.lng, c.lat, c.lng);
      return [`한라산 ${bearingName(h.lat, h.lng, c.lat, c.lng)}쪽으로 ${kmWord(d)}`, c.lat > h.lat ? '제주공항이 있는 쪽' : '따뜻한 섬 남쪽'];
    }
    const base = s.sido.short === '세종' ? '세종' : s.name.replace(/(시|군)$/, '');
    const inside = x => { const X = toX(x.lng), Y = toY(x.lat); return inBox(s.bbox, X, Y) && inPolys(s.polys, X, Y); };
    // 이름난 도시 자신이면(강릉시 등) 가까운 광역시를, 아니면 가까운 기준 도시를 쓴다
    const self = REF_CITIES.some(x => x.name === base || inside(x));
    const pool = self ? CITIES.filter(x => MAJOR.has(x.name)) : REF_CITIES;
    let best = null, bd = Infinity;
    for (const x of pool) {
      if (x.name === base || inside(x)) continue;
      const d = distKm(x.lat, x.lng, c.lat, c.lng);
      if (d < bd) { bd = d; best = x; }
    }
    return [`${best.name}에서 ${bearingName(best.lat, best.lng, c.lat, c.lng)}쪽으로 ${kmWord(bd)}`, sidoPos(s)];
  }

  Object.assign(TD, {
    LON_C, LAT_C, toX, toY, toLon, toLat, REGIONS, METRO, CITIES, RANGES,
    loadWorld, addRings, inPolys, inBox, distKm, bearingName,
    candidates, samplePoint, locate, locateLatLng,
    titleOf, fullTitleOf, addressOf, placeKey, placeInfo, tagsOf, nearestCity, localCenter, whereText, whereParts,
    sggStats, labelPoint, tripOf, polysAreaKm2,
    dongCandidates, sampleInDong, dongCenter, sggCenter, focus, dongBase, sidoPos, sggPos, touchesSea,
  });
})();
