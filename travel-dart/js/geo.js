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
      return true;
    });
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
    if (r.dong && r.dong.gu) parts.push(r.dong.gu);
    if (r.dong) parts.push(r.dong.name);
    return parts.join(' ');
  }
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
    if (r.sgg.sido.short === '제주' && !r.ferry) tags.push({ k: 'plane', t: '비행기 타고 제주' });
    if (r.ferry) tags.push({ k: 'boat', t: '배 타고 가는 섬' });
    else if (r.dong && r.dong.coast && r.sgg.sido.short !== '제주') tags.push({ k: 'sea', t: '바다가 가까워요' });
    else if (r.dong && r.dong.coast) tags.push({ k: 'sea', t: '바닷가 마을' });
    if (/면$/.test(dn)) tags.push({ k: 'field', t: '한적한 시골 마을' });
    else if (/읍$/.test(dn)) tags.push({ k: 'town', t: '아담한 읍내' });
    else if (METRO.has(r.sgg.sido.short) || /구$/.test(r.sgg.name) || (r.dong && r.dong.gu)) tags.push({ k: 'city', t: '북적북적 도시' });
    else tags.push({ k: 'city', t: '시내 동네' });
    return tags;
  }

  function nearestCity(lat, lng) {
    let best = null, bd = Infinity;
    for (const c of CITIES) {
      const d = distKm(c.lat, c.lng, lat, lng);
      if (d < bd) { bd = d; best = c; }
    }
    return { city: best, km: bd, dir: bearingName(best.lat, best.lng, lat, lng) };
  }

  Object.assign(TD, {
    LON_C, LAT_C, toX, toY, toLon, toLat, REGIONS, METRO, CITIES, RANGES,
    loadWorld, addRings, inPolys, inBox, distKm, bearingName,
    candidates, samplePoint, locate, locateLatLng,
    titleOf, fullTitleOf, addressOf, placeKey, placeInfo, tagsOf, nearestCity,
  });
})();
