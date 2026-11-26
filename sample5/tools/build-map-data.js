// Builds sample5/mapdata.js from:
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
const SIMPLIFY_M = 300;      // South Korea detail (meters)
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
    `-o format=topojson target=dong,sgg,sido,sggpt,sidopt out.json`,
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
  // 0 = only inside a 시군구 (dong border, not drawn), 1 = 시군구 border, 2 = 시도 border, 3 = coast/edge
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
  const north = encRings(neG.features.find(f => f.properties.iso === 'PRK').geometry);
  const others = neG.features.filter(f => f.properties.iso !== 'PRK').map(f => encRings(f.geometry));

  const data = {
    origin: [LON0, LAT0], q: Q,
    sido, sgg, dong,
    arcs: encVarints(arcNums),
    arcClass: arcClass.join(''),
    north, others,
  };
  const header = '// 자동 생성 파일 — tools/build-map-data.js\n' +
    '// 남한 행정경계: 통계청 SGIS 행정동 경계 기반 vuski/admdongkor (ver20261001, CC BY 4.0)\n' +
    '// 북한·주변국 윤곽: Natural Earth (public domain)\n';
  fs.writeFileSync(outPath, header + 'const MAP_DATA = ' + JSON.stringify(data) + ';\n');
  console.log('arcs', topo.arcs.length, 'sgg', sgg.length, 'dong', dong.length, 'bytes', fs.statSync(outPath).size);
  console.log('arc classes', [0, 1, 2, 3].map(c => arcClass.filter(x => x === c).length));
  console.log(sido.map(s => s.short).join(' '));
})();
