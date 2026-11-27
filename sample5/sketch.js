// 🎯 여행 다트 — 한반도 지도에 마커를 던져 여행지를 랜덤으로 정해요
//
// - 지도: mapdata.js (남한 시·군·구 / 읍·면·동 경계 + 북한·주변국 윤곽)
// - 추천 코스: places.js
// - 마커는 남한 땅 위 "면적 기준으로 균등한" 랜덤 지점에 떨어집니다.

// ───────────────────────── 좌표계 ─────────────────────────
// 위도 36.5°를 기준으로 경도를 cos 보정한 정거원통도법. 단위 = 위도 1°
const LON_C = 127.5, LAT_C = 36.5;
const KX = Math.cos(LAT_C * Math.PI / 180);
const toX = lon => (lon - LON_C) * KX;
const toY = lat => LAT_C - lat;
const toLon = X => X / KX + LON_C;
const toLat = Y => LAT_C - Y;
const OVERVIEW = { lon0: 124.1, lon1: 132.0, lat0: 32.9, lat1: 43.1 };

const REGIONS = [
  { name: '전국', sido: null },
  { name: '수도권', sido: ['서울', '인천', '경기'] },
  { name: '강원', sido: ['강원'] },
  { name: '충청', sido: ['대전', '세종', '충북', '충남'] },
  { name: '전라', sido: ['전남광주', '전북'] },
  { name: '경상', sido: ['부산', '대구', '울산', '경북', '경남'] },
  { name: '제주', sido: ['제주'] },
];
const GROUP_COLOR = {
  수도권: '#ffb3c7', 강원: '#8fe3cf', 충청: '#ffe27a',
  전라: '#c5ec8f', 경상: '#9fd0ff', 제주: '#ffb066',
};
const METRO = new Set(['서울', '부산', '대구', '인천', '대전', '울산']);

const C = {
  bg0: '#12071f', bg1: '#2b0d4f', bg2: '#4c1d95',
  ink: '#1d1630', muted: '#6b6280', card: '#ffffff', soft: '#f6f2fc',
  sea: '#cfe0ff', north: '#e4dfec', dim: '#ebe7f1',
  pin: '#ff3b6b', hi: '#ff4f9a', yellow: '#ffd166',
};
const FONT = 'Jua,sans-serif';   // p5는 공백이 있는 이름을 따옴표로 감싸므로 공백 없이 쓴다

// 연출 타이밍 (ms)
const T_AIM = 1100, T_FLY = 700, T_IMPACT = 420, T_ZOOM = 1100, T_OUT = 700;

// ───────────────────────── 상태 ─────────────────────────
let W, H, L;                 // 캔버스 크기, 레이아웃
let world;                   // 디코딩된 지도
let OV;                      // 전체 보기 view
let view;                    // 현재 view {cx, cy, s}
let viewAnim = null;         // view 전환 애니메이션
let region = 0;              // 선택한 지역 필터
let shot = null;             // 진행 중이거나 마지막 투척
let history = [];            // 지난 결과
let buttons = [];            // 이번 프레임의 클릭 영역
let baseCanvas, baseCtx, baseDirty = true;
let linkEl, linkBox = '';
let stars = [];
let lastPress = 0;
const DEMO = new URLSearchParams(location.search).has('demo');   // 포트폴리오 미리보기 (?demo) 에서는 자동으로 던진다
const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
let demoAt = 1200;

// ───────────────────────── 데이터 디코딩 ─────────────────────────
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

function loadWorld() {
  const D = MAP_DATA, ox = D.origin[0], oy = D.origin[1], q = D.q;
  const wx = x => toX(ox + x / q), wy = y => toY(oy + y / q);

  // 공유 경계선(arc)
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
  const geom = s => {
    const n = decodeVarints(s), polys = [];
    let p = 0;
    const np = n[p++];
    for (let a = 0; a < np; a++) {
      const nr = n[p++], rings = [];
      for (let b = 0; b < nr; b++) {
        const na = n[p++], refs = [];
        let prev = 0;
        for (let c = 0; c < na; c++) { prev += n[p++]; refs.push(prev); }
        rings.push(stitch(refs));
      }
      polys.push(rings);
    }
    return polys;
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
  const bboxOf = polys => {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const rings of polys) for (const r of rings) for (let i = 0; i < r.length; i += 2) {
      if (r[i] < b[0]) b[0] = r[i]; if (r[i] > b[2]) b[2] = r[i];
      if (r[i + 1] < b[1]) b[1] = r[i + 1]; if (r[i + 1] > b[3]) b[3] = r[i + 1];
    }
    return b;
  };

  const groupOf = short => REGIONS.find(r => r.sido && r.sido.includes(short)).name;
  const sido = D.sido.map(s => ({ name: s.n, short: s.short, group: groupOf(s.short), label: [wx(s.p[0]), wy(s.p[1])] }));
  const sgg = D.sgg.map((s, i) => {
    const polys = geom(s.g);
    return { i, name: s.n, sido: s.s, label: [wx(s.p[0]), wy(s.p[1])], polys, bbox: bboxOf(polys), dongs: [] };
  });
  const dong = D.dong.map(d => {
    const polys = geom(d.g);
    const o = { name: d.n, gu: d.u || '', sgg: d.k, polys, bbox: bboxOf(polys) };
    sgg[d.k].dongs.push(o);
    return o;
  });
  for (const sd of sido) sd.bbox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of sgg) {
    const b = sido[s.sido].bbox;
    b[0] = Math.min(b[0], s.bbox[0]); b[1] = Math.min(b[1], s.bbox[1]);
    b[2] = Math.max(b[2], s.bbox[2]); b[3] = Math.max(b[3], s.bbox[3]);
  }

  // Path2D (월드 좌표) — 매 프레임 빠르게 그리기 위해 한 번만 만든다
  const addRings = (path, polys) => {
    for (const rings of polys) for (const r of rings) {
      path.moveTo(r[0], r[1]);
      for (let i = 2; i < r.length; i += 2) path.lineTo(r[i], r[i + 1]);
      path.closePath();
    }
  };
  const sidoPath = sido.map(() => new Path2D());
  const land = new Path2D();
  for (const s of sgg) { addRings(sidoPath[s.sido], s.polys); addRings(land, s.polys); }
  const lines = [null, new Path2D(), new Path2D(), new Path2D()];
  arcs.forEach((a, i) => {
    const cls = +D.arcClass[i];
    if (!cls) return;
    const p = lines[cls];
    p.moveTo(a[0], a[1]);
    for (let k = 2; k < a.length; k += 2) p.lineTo(a[k], a[k + 1]);
  });
  const north = new Path2D(); addRings(north, rawRings(D.north));
  const others = new Path2D(); for (const s of D.others) addRings(others, rawRings(s));

  return { sido, sgg, dong, paths: { sido: sidoPath, land, lines, north, others }, addRings };
}

// ───────────────────────── 기하 유틸 ─────────────────────────
function inPolys(polys, x, y) {
  let inside = false;
  for (const rings of polys) for (const r of rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const yi = r[i + 1], yj = r[j + 1];
      if ((yi > y) !== (yj > y) && x < (r[j] - r[i]) * (y - yi) / (yj - yi) + r[i]) inside = !inside;
    }
  }
  return inside;
}
const inBox = (b, x, y) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];

function allowedSgg() {
  const R = REGIONS[region];
  return world.sgg.filter(s => !R.sido || R.sido.includes(world.sido[s.sido].short));
}

// 선택 지역 안에서 면적 기준 균등 랜덤 지점
function randomLandPoint(list) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of list) {
    b[0] = Math.min(b[0], s.bbox[0]); b[1] = Math.min(b[1], s.bbox[1]);
    b[2] = Math.max(b[2], s.bbox[2]); b[3] = Math.max(b[3], s.bbox[3]);
  }
  const cosMax = Math.cos(toLat(b[3]) * Math.PI / 180);   // 가장 남쪽이 cos 최대
  for (let tries = 0; tries < 20000; tries++) {
    const X = random(b[0], b[2]), Y = random(b[1], b[3]);
    if (random() > Math.cos(toLat(Y) * Math.PI / 180) / cosMax) continue;
    for (const s of list) {
      if (inBox(s.bbox, X, Y) && inPolys(s.polys, X, Y)) return locate(s, X, Y);
    }
  }
  const s = random(list);
  return locate(s, s.label[0], s.label[1]);
}

function locate(s, X, Y) {
  let d = s.dongs.find(d => inBox(d.bbox, X, Y) && inPolys(d.polys, X, Y));
  if (!d) {   // 단순화 경계 오차 대비: 가장 가까운 읍·면·동
    let best = Infinity;
    for (const c of s.dongs) {
      const dx = (c.bbox[0] + c.bbox[2]) / 2 - X, dy = (c.bbox[1] + c.bbox[3]) / 2 - Y;
      if (dx * dx + dy * dy < best) { best = dx * dx + dy * dy; d = c; }
    }
  }
  return { X, Y, sgg: s, dong: d };
}

// ───────────────────────── 이름 / 추천 ─────────────────────────
function titleOf(s) {
  const sd = world.sido[s.sido];
  if (METRO.has(sd.short)) return `${sd.short} ${s.name}`;
  if (sd.short === '전남광주' && s.name.endsWith('구')) return `광주 ${s.name}`;
  return s.name;
}
function addressOf(t) {
  const sd = world.sido[t.sgg.sido];
  const parts = [sd.name];
  if (t.sgg.name !== '세종시') parts.push(t.sgg.name);
  if (t.dong && t.dong.gu) parts.push(t.dong.gu);
  if (t.dong) parts.push(t.dong.name);
  return parts.join(' ');
}
function placeInfo(s) {
  const key = `${world.sido[s.sido].short} ${s.name}`;
  const p = (typeof PLACES !== 'undefined' && PLACES[key]) || ['아직 알려지지 않은 숨은 여행지! 직접 탐험해 보세요', ''];
  return { spots: p[0], food: p[1] };
}

// ───────────────────────── 레이아웃 / 뷰 ─────────────────────────
function computeLayout() {
  W = width; H = height;
  const landscape = W >= H * 1.1;
  const u = constrain(landscape ? Math.min(W / 640, H / 420) : Math.min(W / 400, H / 720), 0.8, 1.3);
  const g = Math.max(16, Math.round(14 * u)), sh = Math.round(6 * u);
  let map, panel;
  if (landscape) {
    const pw = constrain(Math.round(W * 0.42), 248, Math.round(340 * u));
    map = { x: g, y: g, w: W - pw - g * 3 - sh, h: H - g * 2 - sh };
    panel = { x: map.x + map.w + g, y: g, w: pw, h: map.h };
  } else {
    const mh = Math.round((H - g * 3 - sh * 2) * 0.52);
    map = { x: g, y: g, w: W - g * 2 - sh, h: mh };
    panel = { x: g, y: map.y + mh + sh + g, w: map.w, h: H - mh - g * 3 - sh * 2 };
  }
  L = { u, g, sh, map, panel, r: Math.round(18 * u), landscape };

  const x0 = toX(OVERVIEW.lon0), x1 = toX(OVERVIEW.lon1), y0 = toY(OVERVIEW.lat1), y1 = toY(OVERVIEW.lat0);
  OV = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, s: Math.min(map.w * 0.94 / (x1 - x0), map.h * 0.94 / (y1 - y0)) };
}

function zoomViewFor(t) {
  const b = t.sgg.bbox, m = L.map;
  const bw = Math.max(b[2] - b[0], 0.02), bh = Math.max(b[3] - b[1], 0.02);
  const s = constrain(Math.min(m.w * 0.5 / bw, m.h * 0.5 / bh), OV.s * 2.2, OV.s * 26);
  let cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
  // 마커가 화면 가장자리 근처면 마커 쪽으로 당겨온다
  const lim = 0.32;
  cx = constrain(cx, t.X - m.w * lim / s, t.X + m.w * lim / s);
  cy = constrain(cy, t.Y - m.h * lim / s, t.Y + m.h * lim / s);
  return { cx, cy, s };
}

function animateView(to, dur, anchor) {
  viewAnim = { from: { ...view }, to, t0: millis(), dur, anchor };
}

function updateView() {
  if (!viewAnim) return;
  const { from, to, t0, dur, anchor } = viewAnim;
  const k = constrain((millis() - t0) / dur, 0, 1), e = easeInOutCubic(k);
  const s = Math.exp(lerp(Math.log(from.s), Math.log(to.s), e));
  if (anchor) {
    // 기준점(마커)이 화면에서 부드럽게 직선 이동하도록 중심을 역산
    const [ax, ay] = anchor;
    const sx = lerp((ax - from.cx) * from.s, (ax - to.cx) * to.s, e);
    const sy = lerp((ay - from.cy) * from.s, (ay - to.cy) * to.s, e);
    view = { cx: ax - sx / s, cy: ay - sy / s, s };
  } else {
    view = { cx: lerp(from.cx, to.cx, e), cy: lerp(from.cy, to.cy, e), s };
  }
  baseDirty = true;
  if (k >= 1) { view = { ...to }; viewAnim = null; }
}

const toScreen = (X, Y) => [
  L.map.x + L.map.w / 2 + (X - view.cx) * view.s,
  L.map.y + L.map.h / 2 + (Y - view.cy) * view.s,
];

const easeInOutCubic = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
const easeOutBack = t => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);

// ───────────────────────── p5 ─────────────────────────
// 캔버스는 #stage 요소 크기를 따른다 (없으면 창 전체)
function stageSize() {
  const st = document.getElementById('stage');
  if (st && st.clientWidth > 0 && st.clientHeight > 0) return [st.clientWidth, st.clientHeight];
  return [windowWidth, windowHeight];
}

function setup() {
  const [sw, sh] = stageSize();
  const cnv = createCanvas(sw, sh);
  const stage = document.getElementById('stage');
  if (stage) cnv.parent(stage);
  cnv.elt.addEventListener('pointerdown', onPointerDown);
  world = loadWorld();
  computeLayout();
  view = { ...OV };
  makeBase();
  for (let i = 0; i < 40; i++) stars.push({ x: random(), y: random(), r: random(0.6, 1.8), p: random(TWO_PI) });

  linkEl = createA('#', '카카오맵에서 보기 ↗', '_blank');
  linkEl.addClass('map-link');
  linkEl.attribute('rel', 'noopener');
  if (stage) linkEl.parent(stage);   // 캔버스와 같은 기준점에서 위치를 잡는다
  linkEl.hide();

  if (document.fonts) document.fonts.load("16px Jua").then(() => { baseDirty = true; });
}

function windowResized() {
  resizeCanvas(...stageSize());
  computeLayout();
  viewAnim = null;
  view = shot && shot.phase === 'result' ? zoomViewFor(shot.t) : { ...OV };
  makeBase();
}

function makeBase() {
  const pd = pixelDensity();
  baseCanvas = document.createElement('canvas');
  baseCanvas.width = Math.ceil(W * pd);
  baseCanvas.height = Math.ceil(H * pd);
  baseCtx = baseCanvas.getContext('2d');
  baseDirty = true;
}

function draw() {
  buttons = [];
  updateView();
  updateShot();
  if (DEMO) demoLoop();

  drawBackground();
  if (baseDirty) { renderBase(baseCtx); baseDirty = false; }

  const shake = shakeOffset();
  push();
  translate(shake, shake * 0.6);
  drawingContext.drawImage(baseCanvas, 0, 0, W, H);
  drawMapOverlay();
  pop();

  drawPanel();
  updateCursor();
}

// ───────────────────────── 배경 ─────────────────────────
function drawBackground() {
  const ctx = drawingContext;
  const grd = ctx.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, C.bg0); grd.addColorStop(0.45, C.bg1); grd.addColorStop(1, C.bg2);
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, W, H);
  noStroke();
  const t = millis() / 1000;
  for (const s of stars) {
    fill(255, 255, 255, REDUCED ? 150 : 90 + 120 * (0.5 + 0.5 * Math.sin(t * 1.6 + s.p)));
    circle(s.x * W, s.y * H, s.r * 2);
  }
}

// ───────────────────────── 지도 (정적 레이어) ─────────────────────────
function renderBase(ctx) {
  const pd = pixelDensity(), m = L.map, u = L.u, v = view, s = v.s;
  ctx.setTransform(pd, 0, 0, pd, 0, 0);
  ctx.clearRect(0, 0, W, H);

  // 카드 그림자 + 바다
  ctx.fillStyle = '#000';
  roundRectPath(ctx, m.x + L.sh, m.y + L.sh, m.w, m.h, L.r); ctx.fill();
  ctx.fillStyle = C.sea;
  roundRectPath(ctx, m.x, m.y, m.w, m.h, L.r); ctx.fill();

  ctx.save();
  roundRectPath(ctx, m.x, m.y, m.w, m.h, L.r); ctx.clip();

  ctx.save();
  ctx.transform(s, 0, 0, s, m.x + m.w / 2 - v.cx * s, m.y + m.h / 2 - v.cy * s);
  const px = n => n / s;   // 화면 px → 월드 단위

  // 경위선
  ctx.strokeStyle = 'rgba(70,100,180,0.16)';
  ctx.lineWidth = px(1);
  ctx.setLineDash([px(4), px(4)]);
  ctx.beginPath();
  for (let lon = 118; lon <= 137; lon++) { ctx.moveTo(toX(lon), toY(47)); ctx.lineTo(toX(lon), toY(29)); }
  for (let lat = 29; lat <= 47; lat++) { ctx.moveTo(toX(117), toY(lat)); ctx.lineTo(toX(138), toY(lat)); }
  ctx.stroke();
  ctx.setLineDash([]);

  const P = world.paths;
  // 주변국 (희미하게)
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fill(P.others);
  ctx.strokeStyle = 'rgba(29,22,48,0.18)';
  ctx.lineWidth = px(1);
  ctx.stroke(P.others);

  // 한반도 그림자 (네오브루탈 오프셋)
  ctx.save();
  ctx.translate(px(3.5 * u), px(3.5 * u));
  ctx.fillStyle = C.ink;
  ctx.fill(P.north); ctx.fill(P.land);
  ctx.restore();

  // 북한
  ctx.fillStyle = C.north;
  ctx.fill(P.north);
  ctx.strokeStyle = 'rgba(29,22,48,0.55)';
  ctx.lineWidth = px(1.1);
  ctx.stroke(P.north);

  // 남한 시도별 색
  const R = REGIONS[region];
  world.sido.forEach((sd, i) => {
    const on = !R.sido || R.sido.includes(sd.short);
    ctx.fillStyle = on ? GROUP_COLOR[sd.group] : C.dim;
    ctx.fill(P.sido[i]);
  });

  // 경계선
  const zoomK = constrain(s / OV.s, 1, 6);
  ctx.strokeStyle = 'rgba(29,22,48,0.22)';
  ctx.lineWidth = px(0.5 + zoomK * 0.12);
  ctx.stroke(P.lines[1]);
  ctx.strokeStyle = 'rgba(29,22,48,0.6)';
  ctx.lineWidth = px(0.9 + zoomK * 0.15);
  ctx.stroke(P.lines[2]);
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = px(1.3 + zoomK * 0.12);
  ctx.lineJoin = 'round';
  ctx.stroke(P.lines[3]);
  ctx.restore();

  // ── 라벨 (화면 좌표) ──
  const placed = [];
  const fits = (x, y, w, h) => {
    if (x < m.x + 4 || y < m.y + 4 || x + w > m.x + m.w - 4 || y + h > m.y + m.h - 4) return false;
    for (const r of placed) if (x < r[0] + r[2] && x + w > r[0] && y < r[1] + r[3] && y + h > r[1]) return false;
    placed.push([x, y, w, h]);
    return true;
  };
  const label = (txt, X, Y, size, color, halo, force) => {
    const [sx, sy] = toScreen(X, Y);
    ctx.font = `${size}px ${FONT}`;
    const w = ctx.measureText(txt).width;
    if (!fits(sx - w / 2 - 2, sy - size / 2 - 1, w + 4, size + 2) && !force) return;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (halo) { ctx.strokeStyle = halo; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.strokeText(txt, sx, sy); }
    ctx.fillStyle = color;
    ctx.fillText(txt, sx, sy);
  };
  // 선택된 시군구 라벨 자리는 비워 둔다
  if (shot && shot.t && shot.phase === 'result') {
    const [sx, sy] = toScreen(shot.t.X, shot.t.Y);
    placed.push([sx - 70 * u, sy - 80 * u, 140 * u, 90 * u]);
  }

  const seaC = 'rgba(55,85,165,0.55)';
  label('동 해', toX(130.4), toY(38.4), Math.round(13 * u), seaC);
  label('서 해', toX(124.9), toY(36.0), Math.round(13 * u), seaC);
  label('남 해', toX(127.6), toY(34.0), Math.round(12 * u), seaC);
  label('북한', toX(127.1), toY(40.2), Math.round(12 * u), 'rgba(29,22,48,0.45)');
  label('독도', toX(131.87), toY(37.15), Math.round(10 * u), 'rgba(29,22,48,0.6)', 'rgba(255,255,255,0.8)');

  const zoomed = s > OV.s * 1.8;
  if (zoomed) {
    const fs = Math.round(constrain(11 * u * Math.sqrt(s / (OV.s * 3)), 10 * u, 14 * u));
    ctx.font = `${fs}px ${FONT}`;
    for (const sg of world.sgg) {
      if (shot && shot.t && sg === shot.t.sgg && shot.phase === 'result') continue;
      const name = sg.name;
      const bwPx = (sg.bbox[2] - sg.bbox[0]) * s;
      if (bwPx < ctx.measureText(name).width * 0.9) continue;
      label(name, sg.label[0], sg.label[1], fs, 'rgba(29,22,48,0.78)', 'rgba(255,255,255,0.75)');
    }
  }
  // 시도 라벨: 도 단위를 먼저, 광역시는 확대했을 때만
  const sfs = Math.round((zoomed ? 13 : 11) * u);
  ctx.font = `${sfs}px ${FONT}`;
  const sidoOrder = [...world.sido].sort((a, b) => METRO.has(a.short) - METRO.has(b.short));
  for (const sd of sidoOrder) {
    const metro = METRO.has(sd.short) || sd.short === '세종';
    if (metro && !zoomed) continue;
    const bwPx = (sd.bbox[2] - sd.bbox[0]) * s;
    if (bwPx < ctx.measureText(sd.short).width * (metro ? 1.6 : 1.0)) continue;
    if (zoomed && bwPx > m.w * 3) continue;
    label(sd.short, sd.label[0], sd.label[1], sfs, C.ink, 'rgba(255,255,255,0.9)');
  }

  // 출처 표기
  ctx.font = `${Math.round(9.5 * u)}px sans-serif`;
  const credit = '지도: 통계청 SGIS · vuski/admdongkor (CC BY 4.0) · Natural Earth';
  const cw = ctx.measureText(credit).width;
  if (cw < m.w - 16) {
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillRect(m.x + m.w - cw - 14, m.y + m.h - 18 * u, cw + 14, 18 * u);
    ctx.fillStyle = 'rgba(29,22,48,0.7)';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(credit, m.x + m.w - 7, m.y + m.h - 9 * u);
  }
  ctx.restore();

  // 카드 테두리
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 3;
  roundRectPath(ctx, m.x, m.y, m.w, m.h, L.r); ctx.stroke();
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ───────────────────────── 투척 ─────────────────────────
function throwMarker() {
  if (isBusy()) return;
  const list = allowedSgg();
  const t = randomLandPoint(list);
  // 조준선이 돌아다닐 경유지 + 슬롯머신용 이름들
  const aim = [shot && shot.t ? [shot.t.X, shot.t.Y] : [toX(127.8), toY(36.4)]];
  for (let i = 0; i < 6; i++) { const p = randomLandPoint(list); aim.push([p.X, p.Y]); }
  aim.push([t.X, t.Y]);
  const names = [];
  for (let i = 0; i < 80; i++) names.push(titleOf(random(list)));

  if (shot && shot.t && shot.phase === 'result') {
    history.unshift({ X: shot.t.X, Y: shot.t.Y, title: titleOf(shot.t.sgg) });
    history = history.slice(0, 12);
  }
  const from = shot && shot.t ? [shot.t.X, shot.t.Y] : null;
  if (Math.abs(view.s - OV.s) > 1e-6 || viewAnim) animateView({ ...OV }, T_OUT, from);

  shot = { t, aim, names, t0: millis(), phase: 'aim', confetti: [] };
  linkEl.hide(); linkBox = '';
  baseDirty = true;
}

function isBusy() { return shot && shot.phase !== 'result'; }

function updateShot() {
  if (!shot) return;
  const e = millis() - shot.t0;
  const prev = shot.phase;
  if (e < T_AIM) shot.phase = 'aim';
  else if (e < T_AIM + T_FLY) shot.phase = 'fly';
  else if (e < T_AIM + T_FLY + T_IMPACT) shot.phase = 'impact';
  else shot.phase = 'result';

  if (prev !== 'impact' && shot.phase === 'impact') {
    shot.impactAt = millis();
    const cols = Object.values(GROUP_COLOR).concat([C.pin, C.yellow]);
    for (let i = 0; i < 26; i++) {
      const a = random(-PI * 0.95, -PI * 0.05), sp = random(2.2, 6.5) * L.u;
      shot.confetti.push({ x: 0, y: 0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: random(TWO_PI), vr: random(-0.3, 0.3), c: random(cols), s: random(4, 7) * L.u });
    }
  }
  if (prev !== 'result' && shot.phase === 'result') {
    if (!shot.impactAt) shot.impactAt = millis() - T_IMPACT;
    shot.resultAt = millis();
    animateView(zoomViewFor(shot.t), T_ZOOM, [shot.t.X, shot.t.Y]);
    baseDirty = true;
  }
}

function shakeOffset() {
  if (!shot || !shot.impactAt || REDUCED) return 0;
  const k = (millis() - shot.impactAt) / 1000;
  if (k > 0.5) return 0;
  return 4 * L.u * Math.exp(-k * 9) * Math.sin(k * 70);
}

// 포트폴리오 미리보기에서는 알아서 계속 던진다
function demoLoop() {
  if (isBusy()) return;
  const since = shot ? millis() - shot.resultAt : millis();
  if (since > (shot ? 4200 : demoAt)) throwMarker();
}

// ───────────────────────── 지도 위 움직이는 것들 ─────────────────────────
function drawMapOverlay() {
  const m = L.map, u = L.u, ctx = drawingContext;
  ctx.save();
  roundRectPath(ctx, m.x, m.y, m.w, m.h, L.r);
  ctx.clip();

  // 선택된 시군구 하이라이트
  if (shot && shot.phase === 'result') {
    const t = shot.t, k = constrain((millis() - shot.resultAt) / 500, 0, 1);
    if (!t.path) { t.path = new Path2D(); world.addRings(t.path, t.sgg.polys); }
    const pulse = 0.5 + 0.5 * Math.sin(millis() / 380);
    const s = view.s;
    ctx.save();
    ctx.transform(s, 0, 0, s, m.x + m.w / 2 - view.cx * s, m.y + m.h / 2 - view.cy * s);
    ctx.globalAlpha = k * 0.55;             // 바탕색과 섞여 탁해지지 않게 먼저 밝혀 준다
    ctx.fillStyle = '#ffffff';
    ctx.fill(t.path);
    ctx.globalAlpha = k * (0.5 + 0.18 * pulse);
    ctx.fillStyle = C.hi;
    ctx.fill(t.path);
    ctx.globalAlpha = k;
    ctx.strokeStyle = '#b0125b';
    ctx.lineWidth = 2.6 / s;
    ctx.lineJoin = 'round';
    ctx.stroke(t.path);
    ctx.restore();
  }

  // 지난 기록 핀
  history.forEach((h, i) => {
    const [x, y] = toScreen(h.X, h.Y);
    drawPin(x, y, 0.42 * u, 0, 1, 1, '#a78bfa', 0.9 - i * 0.05);
  });

  if (shot) {
    const e = millis() - shot.t0, t = shot.t;
    const [tx, ty] = toScreen(t.X, t.Y);
    if (shot.phase === 'aim') drawReticle(e);
    if (shot.phase === 'fly') {
      drawReticleAt(tx, ty, 1, millis());   // 착지할 때까지 조준선은 목표에 머문다
      const k = (e - T_AIM) / T_FLY;
      const sx = m.x + m.w + 40 * u, sy = m.y + m.h + 60 * u;
      const gx = lerp(sx, tx, k), gy = lerp(sy, ty, k);
      const h = (1 - k) * 60 * u + 4 * k * (1 - k) * 100 * u;
      // 그림자
      noStroke();
      fill(29, 22, 48, 60 + 110 * k);
      ellipse(gx, gy, (16 + h * 0.12) * u, (6 + h * 0.04) * u);
      const sc = 0.95 * u * (1 + 1.6 * (1 - k));
      drawPin(gx, gy - h, sc, (1 - k) * (1 - k) * TWO_PI * 2.2, 1, 1, C.pin, 1);
    }
    if (shot.phase === 'impact' || shot.phase === 'result') {
      const k = (millis() - shot.impactAt) / 1000;
      // 물결
      noFill();
      for (let i = 0; i < 2; i++) {
        const kk = k - i * 0.14;
        if (kk <= 0 || kk > 0.9) continue;
        stroke(176, 18, 91, 255 * (1 - kk / 0.9));
        strokeWeight(2.5 * u);
        ellipse(tx, ty, (10 + kk * 130) * u, (4 + kk * 52) * u);
      }
      // 꽃가루
      noStroke();
      for (const c of shot.confetti) {
        if (k > 1.3) break;
        c.x += c.vx; c.y += c.vy; c.vy += 0.22 * u; c.vx *= 0.985; c.r += c.vr;
        push();
        translate(tx + c.x, ty - 30 * u + c.y);
        rotate(c.r);
        fill(c.c);
        rect(-c.s / 2, -c.s / 4, c.s, c.s / 2);
        pop();
      }
      // 꽂힌 마커 (찌그러졌다 튕기기)
      const sq = 1 - 0.42 * Math.exp(-k * 7) * Math.cos(k * 26);
      const bob = shot.phase === 'result' ? Math.sin(millis() / 300) * 1.5 * u : 0;
      drawPin(tx, ty, 0.95 * u, 0, 1 / Math.sqrt(sq), sq, C.pin, 1, bob);
      if (shot.phase === 'result') drawTag(tx, ty, k);
    }
  }
  ctx.restore();
}

// 조준선: 경유지를 돌다가 점점 느려지며 목표에 멈춘다 (룰렛 느낌)
function drawReticle(e) {
  const pts = shot.aim;                       // [시작, 경유지 ×6, 목표]
  const wts = [1, 1.1, 1.25, 1.45, 1.7, 2.0, 2.5];
  const total = wts.reduce((a, b) => a + b, 0);
  const k = constrain(e / (T_AIM * 0.88), 0, 1) * total;
  let acc = 0, i = 0;
  while (i < wts.length - 1 && acc + wts[i] < k) { acc += wts[i]; i++; }
  const f = easeInOutCubic(constrain((k - acc) / wts[i], 0, 1));
  const a = pts[i], b = pts[i + 1];
  const [x, y] = toScreen(lerp(a[0], b[0], f), lerp(a[1], b[1], f));
  drawReticleAt(x, y, 1, millis());
}

function drawReticleAt(x, y, a, t) {
  const u = L.u, r = 15 * u;
  push();
  translate(x, y);
  noFill();
  stroke(255, 255, 255, 200 * a); strokeWeight(5 * u);
  circle(0, 0, r * 2);
  stroke(176, 18, 91, 255 * a); strokeWeight(2.2 * u);
  circle(0, 0, r * 2);
  circle(0, 0, r * 0.7);
  rotate(t / 400);
  for (let i = 0; i < 4; i++) {
    rotate(HALF_PI);
    line(r * 1.25, 0, r * 1.75, 0);
  }
  pop();
}

function pinShape(ox, oy) {
  beginShape();
  vertex(ox, oy);
  bezierVertex(ox - 4, oy - 8, ox - 13, oy - 14, ox - 13, oy - 24);
  bezierVertex(ox - 13, oy - 31.5, ox - 7.2, oy - 37, ox, oy - 37);
  bezierVertex(ox + 7.2, oy - 37, ox + 13, oy - 31.5, ox + 13, oy - 24);
  bezierVertex(ox + 13, oy - 14, ox + 4, oy - 8, ox, oy);
  endShape(CLOSE);
}

function drawPin(x, y, sc, rot, sx, sy, col, alpha, bob = 0) {
  push();
  translate(x, y + bob);
  rotate(rot);
  scale(sc * sx, sc * sy);
  noStroke();
  fill(29, 22, 48, 230 * alpha);
  pinShape(2.5, 1.5);
  const c = color(col); c.setAlpha(255 * alpha);
  fill(c);
  stroke(29, 22, 48, 255 * alpha);
  strokeWeight(2.2 / sc);
  pinShape(0, 0);
  noStroke();
  fill(255, 255, 255, 255 * alpha);
  circle(0, -24, 9.5);
  pop();
}

// 마커 위 이름표
function drawTag(x, y, k) {
  const u = L.u, a = constrain((k - 0.25) / 0.3, 0, 1);
  if (a <= 0) return;
  const t = shot.t;
  const txt = `${titleOf(t.sgg)} ${t.dong ? t.dong.name : ''}`.trim();
  textFont(FONT);
  textSize(13 * u);
  const w = textWidth(txt) + 18 * u, h = 24 * u;
  const lift = (1 - easeOutBack(a)) * 10 * u;
  let bx = constrain(x - w / 2, L.map.x + 6, L.map.x + L.map.w - w - 6);
  const by = y - 48 * u - h + lift;
  push();
  drawingContext.globalAlpha = a;
  noStroke(); fill(C.ink);
  rect(bx + 3 * u, by + 3 * u, w, h, 8 * u);
  stroke(C.ink); strokeWeight(2); fill(C.yellow);
  rect(bx, by, w, h, 8 * u);
  noStroke(); fill(C.ink);
  textAlign(CENTER, CENTER);
  text(txt, bx + w / 2, by + h / 2 + 1);
  pop();
}

// ───────────────────────── 패널 UI ─────────────────────────
function drawPanel() {
  const P = L.panel, u = L.u;
  const pad = Math.round(15 * u);
  noStroke(); fill(0);
  rect(P.x + L.sh, P.y + L.sh, P.w, P.h, L.r);
  stroke(C.ink); strokeWeight(3); fill(C.card);
  rect(P.x, P.y, P.w, P.h, L.r);

  const x = P.x + pad, w = P.w - pad * 2;
  let y = P.y + pad;
  textFont(FONT);
  textAlign(LEFT, TOP);
  noStroke();
  fill(C.ink); textSize(Math.round(23 * u));
  text('🎯 여행 다트', x, y);
  y += 29 * u;
  fill(C.muted); textSize(Math.round(12.5 * u));
  text('한반도에 마커를 던져 여행지를 정해요', x, y, w);
  y += 22 * u;

  y = drawChips(x, y, w) + 12 * u;

  // 하단 버튼
  const bh = Math.round(42 * u);
  const by = P.y + P.h - pad - bh - 4 * u;
  const busy = isBusy();
  const done = shot && shot.phase === 'result';
  if (done) {
    const w1 = Math.round(w * 0.5);
    drawButton(x, by, w1, bh, '🎯 다시 던지기', C.yellow, false, throwMarker);
    placeLink(x + w1 + 10 * u, by, w - w1 - 10 * u, bh);
  } else {
    drawButton(x, by, w, bh, busy ? '날아가는 중…' : '🎯 마커 던지기!', busy ? '#e6e1ee' : C.yellow, busy, throwMarker);
  }

  // 최근 기록
  let bottom = by - 10 * u;
  if (history.length && !busy) {
    textSize(Math.round(11.5 * u));
    fill(C.muted);
    let line = '최근: ' + history.slice(0, 4).map(h => h.title).join(' · ');
    while (textWidth(line) > w && line.length > 6) line = line.slice(0, -2) + '…';
    text(line, x, bottom - 15 * u);
    bottom -= 22 * u;
  }

  if (!shot) drawIntro(x, y, w, bottom - y);
  else if (busy) drawRolling(x, y, w, bottom - y);
  else drawResult(x, y, w, bottom - y);
}

function drawChips(x, y, w) {
  const u = L.u, h = Math.round(25 * u), gap = Math.round(6 * u);
  textSize(Math.round(13 * u));
  let cx = x, cy = y;
  const busy = isBusy();
  REGIONS.forEach((r, i) => {
    const cw = textWidth(r.name) + 18 * u;
    if (cx + cw > x + w) { cx = x; cy += h + gap; }
    const sel = i === region;
    const hover = !busy && hit(cx, cy, cw, h);
    stroke(C.ink); strokeWeight(2);
    fill(sel ? C.yellow : hover ? '#efe7ff' : C.soft);
    rect(cx, cy - (hover && !sel ? 1 : 0), cw, h, h / 2);
    noStroke(); fill(busy && !sel ? '#a59cb8' : C.ink);
    textAlign(CENTER, CENTER);
    text(r.name, cx + cw / 2, cy + h / 2 + 1);
    if (!busy) buttons.push({ x: cx, y: cy, w: cw, h, fn: () => { if (region !== i) { region = i; baseDirty = true; } } });
    cx += cw + gap;
  });
  textAlign(LEFT, TOP);
  return cy + h;
}

function drawButton(x, y, w, h, label, col, disabled, fn) {
  const u = L.u;
  const hover = !disabled && hit(x, y, w, h);
  const lift = hover ? 2 : 0;
  noStroke(); fill(C.ink);
  rect(x + 4 * u, y + 4 * u, w, h, 12 * u);
  stroke(C.ink); strokeWeight(2.5); fill(col);
  rect(x - lift, y - lift, w, h, 12 * u);
  noStroke(); fill(disabled ? '#7d7591' : C.ink);
  textSize(Math.round(17 * u));
  textAlign(CENTER, CENTER);
  text(label, x - lift + w / 2, y - lift + h / 2 + 1);
  textAlign(LEFT, TOP);
  if (!disabled) buttons.push({ x, y, w, h, fn });
}

// 카카오맵 링크는 진짜 <a> 요소 (팝업 차단 없이 새 탭으로 열리도록)
function placeLink(x, y, w, h) {
  const t = shot.t;
  const name = `${titleOf(t.sgg)} ${t.dong ? t.dong.name : ''}`.trim();
  const href = `https://map.kakao.com/link/map/${encodeURIComponent(name)},${toLat(t.Y).toFixed(6)},${toLon(t.X).toFixed(6)}`;
  const box = [x, y, w, h, href, L.u].map(v => typeof v === 'number' ? Math.round(v) : v).join('|');
  if (box !== linkBox) {
    linkBox = box;
    linkEl.attribute('href', href);
    linkEl.attribute('title', `${name} — 카카오맵에서 열기`);
    linkEl.html(w >= 150 * L.u ? '카카오맵에서 보기 ↗' : '카카오맵 ↗');
    linkEl.position(x, y);
    linkEl.size(w, h);
    linkEl.style('font-size', `${Math.round(16 * L.u)}px`);
    linkEl.style('border-radius', `${Math.round(12 * L.u)}px`);
    linkEl.style('box-shadow', `${Math.round(4 * L.u)}px ${Math.round(4 * L.u)}px 0 ${C.ink}`);
    linkEl.style('display', 'flex');
  }
}

function drawIntro(x, y, w, h) {
  const u = L.u, cx = x + w / 2;
  let yy = y + Math.max(0, (h - 150 * u) / 2);
  // 작은 과녁 그림
  const t = millis() / 1000;
  push();
  translate(cx, yy + 34 * u + Math.sin(t * 2) * 2 * u);
  stroke(C.ink); strokeWeight(2.5);
  fill(C.pin); circle(0, 0, 56 * u);
  fill(255); circle(0, 0, 38 * u);
  fill(C.pin); circle(0, 0, 20 * u);
  pop();
  yy += 78 * u;
  noStroke(); fill(C.ink);
  textAlign(CENTER, TOP);
  textSize(Math.round(17 * u));
  text('이번 여행, 어디로 갈까?', cx, yy);
  yy += 25 * u;
  fill(C.muted);
  textSize(Math.round(12.5 * u));
  const n = allowedSgg().length;
  text(`${REGIONS[region].name} ${n}개 시·군·구 중 한 곳으로!`, cx, yy);
  yy += 19 * u;
  text('버튼 · 지도 탭 · Space 키로 던지기', cx, yy);
  textAlign(LEFT, TOP);
}

function drawRolling(x, y, w, h) {
  const u = L.u, cx = x + w / 2, e = millis() - shot.t0;
  const cy = y + h / 2;
  noStroke();
  textAlign(CENTER, CENTER);
  // 점점 느려지는 슬롯머신 → 착지하면 진짜 이름에서 멈춤
  const landed = shot.phase === 'impact';
  fill(C.muted); textSize(Math.round(13 * u));
  text(landed ? '쿵!' : '두구두구' + '.'.repeat(1 + Math.floor(e / 250) % 3), cx, cy - 36 * u);
  const idx = Math.floor(Math.sqrt(e) * 0.75) % shot.names.length;
  const name = landed ? titleOf(shot.t.sgg) : shot.names[idx];
  const k = landed ? constrain((millis() - shot.impactAt) / 250, 0, 1) : 0;
  let ts = Math.round(30 * u * (1 + 0.15 * Math.sin(k * PI)));
  textSize(ts);
  while (textWidth(name) > w && ts > 14) textSize(--ts);
  fill(landed ? '#b0125b' : C.ink);
  text(name, cx, cy + 2 * u);
  fill(C.muted); textSize(Math.round(12 * u));
  text(landed ? '여기다! 📍' : shot.phase === 'aim' ? '조준 중…' : '마커가 날아가요!', cx, cy + 38 * u);
  textAlign(LEFT, TOP);
}

// "A · B · C" 목록은 항목 단위로 줄을 바꾸고(줄 끝에 · 가 남지 않게), 그 외에는 단어 단위
function wrapLines(str, maxW) {
  const sep = str.includes(' · ') ? ' · ' : ' ';
  const items = str.split(sep), lines = [];
  let cur = '';
  for (const it of items) {
    const test = cur ? cur + sep + it : it;
    if (textWidth(test) <= maxW || !cur) cur = test;
    else { lines.push(cur); cur = it; }
  }
  if (cur) lines.push(cur);
  if (sep === ' ') return lines;
  return lines.flatMap(ln => textWidth(ln) > maxW ? wrapLines(ln.replace(/ · /g, ' '), maxW) : [ln]);
}

function drawResult(x, y, w, h) {
  const t = shot.t, info = placeInfo(t.sgg), sd = world.sido[t.sgg.sido];
  const since = millis() - (shot.resultAt || millis());
  const lat = toLat(t.Y), lon = toLon(t.X);
  const title = titleOf(t.sgg);

  // 내용이 넘치면 글자 크기를 줄여서 맞춘다
  let f = L.u;
  for (let tries = 0; tries < 6; tries++) {
    if (layoutResult(x, y, w, f, t, info, title, lat, lon, sd, since, true) <= h) break;
    f *= 0.92;
  }
  layoutResult(x, y, w, f, t, info, title, lat, lon, sd, since, false);
}

function layoutResult(x, y, w, f, t, info, title, lat, lon, sd, since, measure) {
  let yy = y, row = 0;
  const reveal = () => {
    const a = constrain((since - 120 - row * 90) / 260, 0, 1);
    row++;
    if (!measure) drawingContext.globalAlpha = a;
    return (1 - easeOutCubic(a)) * 8 * f;
  };
  push();
  noStroke();
  textAlign(LEFT, TOP);

  // 시도 배지 + 안내
  let dy = reveal();
  textSize(Math.round(12 * f));
  const bw = textWidth(sd.short) + 14 * f, bh = 20 * f;
  if (!measure) {
    stroke(C.ink); strokeWeight(1.8); fill(GROUP_COLOR[sd.group]);
    rect(x, yy + dy, bw, bh, bh / 2);
    noStroke(); fill(C.ink); textAlign(CENTER, CENTER);
    text(sd.short, x + bw / 2, yy + dy + bh / 2 + 1);
    textAlign(LEFT, CENTER); fill(C.muted);
    text('이번 여행지는', x + bw + 8 * f, yy + dy + bh / 2 + 1);
    textAlign(LEFT, TOP);
  }
  yy += bh + 6 * f;

  // 큰 제목
  dy = reveal();
  let ts = Math.round(31 * f);
  textSize(ts);
  while (textWidth(title) > w && ts > 14) { ts--; textSize(ts); }
  if (!measure) { fill(C.ink); text(title, x, yy + dy); }
  yy += ts * 1.12;

  // 주소 + 좌표
  dy = reveal();
  textSize(Math.round(12.5 * f));
  const addr = wrapLines(addressOf(t), w);
  if (!measure) { fill(C.ink); addr.forEach((ln, i) => text(ln, x, yy + dy + i * 16 * f)); }
  yy += addr.length * 16 * f + 2 * f;
  if (!measure) {
    fill(C.muted); textSize(Math.round(11.5 * f));
    text(`📍 ${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`, x, yy + dy);
  }
  yy += 18 * f;

  // 구분선
  if (!measure) { stroke(C.ink); strokeWeight(1.5); drawingContext.setLineDash([4, 4]); line(x, yy + 4 * f, x + w, yy + 4 * f); drawingContext.setLineDash([]); noStroke(); }
  yy += 12 * f;

  // 추천 코스 / 먹거리
  const block = (label, body) => {
    const d = reveal();
    textSize(Math.round(11.5 * f));
    if (!measure) { fill('#b0125b'); text(label, x, yy + d); }
    yy += 16 * f;
    textSize(Math.round(13.5 * f));
    const lines = wrapLines(body, w);
    if (!measure) { fill(C.ink); lines.forEach((ln, i) => text(ln, x, yy + d + i * 18 * f)); }
    yy += lines.length * 18 * f + 7 * f;
  };
  block('추천 코스', info.spots);
  if (info.food) block('먹거리', info.food);

  pop();
  drawingContext.globalAlpha = 1;
  return yy - y;
}

// ───────────────────────── 입력 ─────────────────────────
function hit(x, y, w, h, px = mouseX, py = mouseY) {
  return px >= x && px <= x + w && py >= y && py <= y + h;
}

// 탭·클릭은 캔버스의 pointerdown 으로 직접 받는다.
// (p5 의 mousePressed 는 터치 뒤 브라우저가 흉내 내는 마우스 이벤트에 기대는데,
//  iPhone(사파리·앱 웹뷰)은 그 이벤트를 보내지 않을 때가 있어 버튼이 안 눌린다)
function onPointerDown(e) {
  if (e.button !== undefined && e.button > 0) return;   // 오른쪽 클릭 등은 무시
  const r = e.currentTarget.getBoundingClientRect();
  const x = (e.clientX - r.left) * (W / r.width);
  const y = (e.clientY - r.top) * (H / r.height);
  if (handlePress(x, y)) e.preventDefault();
}

function handlePress(x, y) {
  const now = performance.now();
  if (now - lastPress < 280) return true;
  lastPress = now;
  for (const b of buttons) {
    if (hit(b.x, b.y, b.w, b.h, x, y)) { b.fn(); return true; }
  }
  const m = L.map;
  if (hit(m.x, m.y, m.w, m.h, x, y) && !isBusy()) { throwMarker(); return true; }
  return false;
}

function keyPressed() {
  if (key === ' ' || keyCode === ENTER) { throwMarker(); return false; }
}

function updateCursor() {
  let c = ARROW;
  if (buttons.some(b => hit(b.x, b.y, b.w, b.h))) c = HAND;
  else if (hit(L.map.x, L.map.y, L.map.w, L.map.h) && !isBusy()) c = CROSS;
  cursor(c);
}
