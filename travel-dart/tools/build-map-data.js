// Builds travel-dart/assets/data/mapdata.js from:
//   1) vuski/admdongkor HangJeongDong_ver20261001.geojson  (통계청 SGIS, CC BY 4.0)
//   2) Natural Earth ne_10m_admin_0_countries.geojson        (public domain)
//
// 원본 파일:
//   https://raw.githubusercontent.com/vuski/admdongkor/master/ver20261001/HangJeongDong_ver20261001.geojson
//   https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson
//
// usage: node build-map-data.js <adm.geojson> <ne10.geojson> <out.js>
// requires: npm i mapshaper@0.6
//
// Output is a compact JS file (const MAP_DATA = {...}) that the sketch decodes:
// arcs and geometries are zigzag varints packed into a 64-char alphabet.

const fs = require('fs');
const ms = require('mapshaper');

const [admPath, nePath, outPath] = process.argv.slice(2);
const SIMPLIFY_M = +(process.env.SIMPLIFY_M || 180);   // South Korea detail (meters)
const NEIGHBOR_M = 1500;     // North Korea / neighbours detail
const Q = 1e4;               // lon/lat -> int (1e-4 deg ~ 11 m)
const LON0 = 118, LAT0 = 30; // integer origin

// ---------- compact varint encoding ----------
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function encVarints(nums) {
  let s = '';
  for (let n of nums) {
    let z = n >= 0 ? n * 2 : -n * 2 - 1;      // zigzag
    do {
      let c = z & 31;
      z = Math.floor(z / 32);
      if (z > 0) c |= 32;                     // continuation bit
      s += ALPHA[c];
    } while (z > 0);
  }
  return s;
}

const SIDO_SHORT = {
  '서울특별시': '서울', '부산광역시': '부산', '대구광역시': '대구', '인천광역시': '인천',
  '전남광주통합특별시': '전남광주', '대전광역시': '대전', '울산광역시': '울산',
  '세종특별자치시': '세종', '경기도': '경기', '강원특별자치도': '강원', '충청북도': '충북',
  '충청남도': '충남', '경상북도': '경북', '경상남도': '경남', '제주특별자치도': '제주',
  '전북특별자치도': '전북',
};
const PROVINCE = new Set(['경기도', '강원특별자치도', '충청북도', '충청남도', '경상북도',
  '경상남도', '제주특별자치도', '전북특별자치도', '전남광주통합특별시']);

(async () => {
  // ---------- prepare South Korea features ----------
  const adm = JSON.parse(fs.readFileSync(admPath, 'utf8'));
  for (const f of adm.features) {
    const p = f.properties;
    let city = p.sggnm;
    // 일반구(수원시장안구 …)는 시 단위로 묶는다
    const m = PROVINCE.has(p.sidonm) && city.match(/^(.+?시)(.+구)$/);
    if (m) city = m[1];
    f.properties = {
      key: p.sidonm + '|' + city,
      sido: p.sidonm,
      dn: p.adm_nm.split(' ').pop(),
      gu: m ? m[2] : '',          // 일반구 이름은 주소 표시용으로 남겨 둔다
      code: +p.sgg,
    };
  }

  const out = await ms.applyCommands(
    `-i adm.json name=dong ` +
    `-simplify interval=${SIMPLIFY_M} keep-shapes ` +
    `-dissolve key copy-fields=sido,code + name=sgg ` +
    `-points inner + name=sggpt target=sgg ` +
    `-dissolve sido + name=sido target=sgg ` +
    `-points inner + name=sidopt target=sido ` +
    `-dissolve + name=land target=sido ` +
    `-explode target=land ` +
    `-o format=topojson target=dong,sgg,sido,sggpt,sidopt,land out.json`,
    { 'adm.json': JSON.stringify(adm) });
  const topo = JSON.parse(out['out.json']);

  // ---------- decode topojson arcs to absolute lon/lat ----------
  const tf = topo.transform;
  const absArcs = topo.arcs.map(arc => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => {
      if (tf) { x += dx; y += dy; return [x * tf.scale[0] + tf.translate[0], y * tf.scale[1] + tf.translate[1]]; }
      return [dx, dy];
    });
  });
  const qArcs = absArcs.map(a => a.map(([lon, lat]) => [Math.round((lon - LON0) * Q), Math.round((lat - LAT0) * Q)]));

  const geomsOf = name => topo.objects[name].geometries;
  const polysOf = g => g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [];

  // ---------- classify arcs by which sgg polygons use them ----------
  const sggGeoms = geomsOf('sgg');
  const sidoNames = [...new Set(sggGeoms.map(g => g.properties.sido))];
  const users = topo.arcs.map(() => []);
  sggGeoms.forEach((g, gi) => {
    for (const poly of polysOf(g)) for (const ring of poly) for (const r of ring) users[r < 0 ? ~r : r].push(gi);
  });
  // 0 = only inside a 시군구 (dong border, not drawn), 1 = 시군구 border, 2 = 시도 border, 3 = coast/edge, 4 = 휴전선(아래에서 분류)
  const arcClass = users.map(u => {
    if (u.length === 0) return 0;
    if (u.length === 1) return 3;
    const a = sggGeoms[u[0]].properties.sido, b = sggGeoms[u[1]].properties.sido;
    return a === b ? 1 : 2;
  });

  // arcs: [n, x0, y0, dx, dy, ...] per arc
  const arcNums = [];
  for (const a of qArcs) {
    arcNums.push(a.length);
    let px = 0, py = 0;
    for (const [x, y] of a) { arcNums.push(x - px, y - py); px = x; py = y; }
  }

  // geometry: [nPoly, (nRing, (nArc, ref deltas...)...)...]
  function encGeom(g) {
    const polys = polysOf(g);
    const nums = [polys.length];
    for (const poly of polys) {
      nums.push(poly.length);
      for (const ring of poly) {
        nums.push(ring.length);
        let prev = 0;
        for (const r of ring) { nums.push(r - prev); prev = r; }
      }
    }
    return encVarints(nums);
  }
  const ptOf = (layer, keyField, key) => {
    const g = geomsOf(layer).find(g => g.properties[keyField] === key);
    let [x, y] = g.type === 'Point' ? g.coordinates : g.coordinates[0];
    if (tf) { x = x * tf.scale[0] + tf.translate[0]; y = y * tf.scale[1] + tf.translate[1]; }
    return [Math.round((x - LON0) * Q), Math.round((y - LAT0) * Q)];
  };

  const sgg = sggGeoms.map(g => {
    const [sido, name] = g.properties.key.split('|');
    return { n: name, s: sidoNames.indexOf(sido), c: g.properties.code, p: ptOf('sggpt', 'key', g.properties.key), g: encGeom(g) };
  });
  const keyIndex = new Map(sggGeoms.map((g, i) => [g.properties.key, i]));
  const dong = geomsOf('dong').map(g => {
    const d = { n: g.properties.dn, k: keyIndex.get(g.properties.key), g: encGeom(g) };
    if (g.properties.gu) d.u = g.properties.gu;
    return d;
  });
  const sido = sidoNames.map(n => ({ n, short: SIDO_SHORT[n], p: ptOf('sidopt', 'sido', n) }));

  // ---------- 배·비행기로만 갈 수 있는 섬 ----------
  // 남한 땅을 한 덩어리로 합친 뒤 조각(part)으로 나눈다. 본토(가장 큰 조각)와
  // 다리·방조제로 이어진 섬(아래 대표 지점이 들어 있는 조각)을 빼면 나머지가 '배 타는 섬'.
  const ringCoords = ring => {
    const pts = [];
    ring.forEach((r, j) => {
      const a = absArcs[r < 0 ? ~r : r];
      const seq = r < 0 ? [...a].reverse() : a;
      pts.push(...(j > 0 ? seq.slice(1) : seq));
    });
    return pts;
  };
  const pip = (pts, x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const areaKm2 = pts => {
    let a = 0;
    const k = Math.cos(36 * Math.PI / 180) * 111.32 * 110.57;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
    return Math.abs(a / 2) * k;
  };
  const BRIDGED = {   // [경도, 위도] — 차로 갈 수 있는 섬 (2026년 기준)
    강화도: [126.46, 37.70], 교동도: [126.27, 37.78], 석모도: [126.35, 37.69],
    영종도: [126.48, 37.47], 무의도: [126.42, 37.39], 신도: [126.447, 37.520], 시도: [126.430, 37.533], 모도: [126.408, 37.533],
    영흥도: [126.47, 37.25], 선재도: [126.526, 37.245], 대부도: [126.58, 37.25], 제부도: [126.623, 37.168],
    안면도: [126.37, 36.50], 원산도: [126.42, 36.38],
    선유도: [126.41, 35.81], 무녀도: [126.427, 35.802], 신시도: [126.47, 35.82],
    거제도: [128.62, 34.87], 칠천도: [128.524, 34.952], 가덕도: [128.83, 35.04], 영도: [129.06, 35.08], 을숙도: [128.94, 35.10],
    미륵도: [128.40, 34.80], 남해도: [127.92, 34.79], 창선도: [128.00, 34.86],
    돌산도: [127.77, 34.65], 소록도: [127.13, 34.52], 거금도: [127.19, 34.44], 외나로도: [127.495, 34.444], 내나로도: [127.470, 34.512],
    금호도: [127.744, 34.918], 묘도: [127.721, 34.884], 태인도: [127.754, 34.947], 낭도: [127.545, 34.607], 사옥도: [126.164, 35.033],
    진도: [126.26, 34.47], 완도: [126.73, 34.33], 신지도: [126.83, 34.33], 고금도: [126.80, 34.40], 약산도: [126.89, 34.39],
    고하도: [126.362, 34.765], 압해도: [126.300, 34.868], 암태도: [126.108, 34.840], 자은도: [126.05, 34.90],
    팔금도: [126.16, 34.79], 안좌도: [126.12, 34.75], 증도: [126.15, 35.00], 임자도: [126.08, 35.08],
  };
  const landParts = geomsOf('land').map(g => {
    const rings = polysOf(g)[0].map(ringCoords);
    return { g, outer: rings[0], area: areaKm2(rings[0]) };
  }).sort((a, b) => b.area - a.area);
  const mainland = landParts[0];
  const bridgedHit = {};
  for (const p of landParts.slice(1)) {
    const name = Object.keys(BRIDGED).find(n => pip(p.outer, ...BRIDGED[n]));
    if (name) { p.bridged = name; bridgedHit[name] = true; }
  }
  // 대표 지점이 단순화된 해안선 바로 바깥에 떨어진 경우: 1.2km 안의 가장 가까운 조각
  const distKm = (p, px, py) => Math.min(...p.outer.map(([x, y]) => Math.hypot((x - px) * 88.2, (y - py) * 111)));
  for (const n of Object.keys(BRIDGED)) {
    if (bridgedHit[n]) continue;
    const cands = landParts.slice(1).map(p => [p, distKm(p, ...BRIDGED[n])]).filter(([, d]) => d < 1.2).sort((a, b) => a[1] - b[1]);
    if (cands.length) { cands[0][0].bridged = cands[0][0].bridged || n; bridgedHit[n] = true; }
  }
  // 대표 지점이 본토 조각에 들어가면 (방조제 등으로 이미 붙어 있음) 그것도 괜찮다
  for (const n of Object.keys(BRIDGED)) if (!bridgedHit[n] && pip(mainland.outer, ...BRIDGED[n])) bridgedHit[n] = 'mainland';
  const missed = Object.keys(BRIDGED).filter(n => !bridgedHit[n]);
  if (process.env.DIAG) for (const n of missed) {
    const [px, py] = BRIDGED[n];
    const near = landParts.map((p, i) => {
      let best = Infinity, bx = 0, by = 0;
      for (const [x, y] of p.outer) { const d = Math.hypot((x - px) * 88.2, (y - py) * 111); if (d < best) { best = d; bx = x; by = y; } }
      const xs = p.outer.map(q => q[0]), ys = p.outer.map(q => q[1]);
      return { i, best, area: p.area, bridged: p.bridged, c: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2] };
    }).sort((a, b) => a.best - b.best).slice(0, 3);
    console.log('DIAG', n, near.map(q => `#${q.i} ${q.best.toFixed(1)}km ${q.area.toFixed(1)}km2 center=${q.c[0].toFixed(3)},${q.c[1].toFixed(3)}${q.i === 0 ? ' MAINLAND' : ''}${q.bridged ? ' =' + q.bridged : ''}`).join(' | '));
  }
  // 제주도 본섬은 '섬 빼기'에서도 남겨 둔다 (비행기로 가는 큰 여행지) — 따로 표시
  const JEJU = [126.53, 33.38];
  const ferryParts = landParts.slice(1).filter(p => !p.bridged && !pip(p.outer, ...JEJU));
  const ferry = encGeom({ type: 'MultiPolygon', arcs: ferryParts.map(p => polysOf(p.g)[0]) });
  console.log('land parts', landParts.length, 'mainland km2', mainland.area.toFixed(0),
    'ferry parts', ferryParts.length, 'ferry km2', ferryParts.reduce((s, p) => s + p.area, 0).toFixed(0));
  console.log('bridged matched', Object.entries(bridgedHit).map(([k, v]) => v === 'mainland' ? k + '(본토)' : k).join(' '));
  if (missed.length) console.log('!! bridged points not on any land part:', missed.join(' '));
  console.log('largest ferry islands', ferryParts.filter(p => p.area > 4).map(p => {
    const xs = p.outer.map(q => q[0]), ys = p.outer.map(q => q[1]);
    return `${p.area.toFixed(1)}km2@${((Math.min(...xs) + Math.max(...xs)) / 2).toFixed(3)},${((Math.min(...ys) + Math.max(...ys)) / 2).toFixed(3)}`;
  }).join(' | '));

  // ---------- neighbours (North Korea + China/Russia/Japan context) ----------
  const ne = JSON.parse(fs.readFileSync(nePath, 'utf8'));
  ne.features = ne.features.filter(f => ['PRK', 'CHN', 'RUS', 'JPN'].includes(f.properties.ADM0_A3));
  for (const f of ne.features) f.properties = { iso: f.properties.ADM0_A3 };
  const neOut = await ms.applyCommands(
    `-i ne.json -clip bbox=119,30.5,136,46 -simplify interval=${NEIGHBOR_M} -filter-islands min-area=20km2 ` +
    `-o format=geojson precision=0.0001 out.json`, { 'ne.json': JSON.stringify(ne) });
  const neG = JSON.parse(neOut['out.json']);
  function encRings(geom) {
    const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    const nums = [];
    let rings = 0;
    for (const poly of polys) for (const ring of poly) {
      rings++;
      nums.push(ring.length);
      let px = 0, py = 0;
      for (const [lon, lat] of ring) {
        const x = Math.round((lon - LON0) * Q), y = Math.round((lat - LAT0) * Q);
        nums.push(x - px, y - py); px = x; py = y;
      }
    }
    return encVarints([rings, ...nums]);
  }
  const prkGeom = neG.features.find(f => f.properties.iso === 'PRK').geometry;
  const north = encRings(prkGeom);

  // 해안/가장자리(3) 중 북한 경계에 붙은 선은 휴전선(4)으로 따로 분류
  const prkSegs = [];
  for (const poly of (prkGeom.type === 'Polygon' ? [prkGeom.coordinates] : prkGeom.coordinates))
    for (const ring of poly) for (let i = 1; i < ring.length; i++) prkSegs.push([ring[i - 1], ring[i]]);
  const segDistKm = ([lon, lat], [[ax, ay], [bx, by]]) => {
    const k = Math.cos(lat * Math.PI / 180) * 111.32, m = 110.57;
    const px = (lon - ax) * k, py = (lat - ay) * m, vx = (bx - ax) * k, vy = (by - ay) * m;
    const t = Math.max(0, Math.min(1, (px * vx + py * vy) / (vx * vx + vy * vy || 1)));
    return Math.hypot(px - t * vx, py - t * vy);
  };
  let dmz = 0;
  absArcs.forEach((a, i) => {
    if (arcClass[i] !== 3) return;
    const mid = a[Math.floor(a.length / 2)];
    if (mid[1] < 37.55) return;
    const near = pt => prkSegs.some(sg => segDistKm(pt, sg) < 3.5);
    if (near(mid) && near(a[0]) && near(a[a.length - 1])) { arcClass[i] = 4; dmz++; }
  });
  console.log('dmz arcs', dmz);
  const others = neG.features.filter(f => f.properties.iso !== 'PRK').map(f => encRings(f.geometry));

  const data = {
    origin: [LON0, LAT0], q: Q,
    sido, sgg, dong,
    arcs: encVarints(arcNums),
    arcClass: arcClass.join(''),
    ferry,
    north, others,
  };
  const header = '// 자동 생성 파일 — tools/build-map-data.js\n' +
    '// 남한 행정경계: 통계청 SGIS 행정동 경계 기반 vuski/admdongkor (ver20261001, CC BY 4.0)\n' +
    '// 북한·주변국 윤곽: Natural Earth (public domain)\n';
  fs.writeFileSync(outPath, header + 'const MAP_DATA = ' + JSON.stringify(data) + ';\n');
  console.log('arcs', topo.arcs.length, 'sgg', sgg.length, 'dong', dong.length, 'bytes', fs.statSync(outPath).size);
  console.log('arc classes', [0, 1, 2, 3, 4].map(c => arcClass.filter(x => x === c).length));
  console.log(sido.map(s => s.short).join(' '));
})();
