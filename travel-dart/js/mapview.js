// 여행다트 — 캔버스 지도: 그리기, 시점 애니메이션, 던지기 연출, 확대·이동 제스처
(function () {
  'use strict';
  const TD = window.TD;
  const { toX, toY, toLat } = TD;

  const COL = {
    sea: '#a3d8ff', ink: '#2a2440', north: '#efeaf6', dim: '#ebe7f1',
    pin: '#ff4f7b', pinDark: '#c8245a', hi: '#ff6f9c', yellow: '#ffd84d', hist: '#9d84ff',
  };
  const FONT = 'Jua, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
  const REDUCED = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const T_AIM = REDUCED ? 350 : 1150, T_FLY = REDUCED ? 250 : 720, T_IMPACT = REDUCED ? 150 : 420;
  const T_ZOOM = REDUCED ? 300 : 1100, T_OUT = REDUCED ? 250 : 650;
  // 처음 보이는 범위: 남한 전체 + 독도 + 북한 남쪽 조금
  const OVERVIEW = { lon0: 124.5, lon1: 131.95, lat0: 33.05, lat1: 38.75 };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = {
    inOut: t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
    out: t => 1 - (1 - t) ** 3,
    back: t => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2,
  };

  // 핀 모양 (끝이 (0,0), 머리 중심 (0,-24), 반지름 13)
  function pinPath(ctx, ox = 0, oy = 0) {
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.bezierCurveTo(ox - 4, oy - 8, ox - 13, oy - 14, ox - 13, oy - 24);
    ctx.bezierCurveTo(ox - 13, oy - 31.5, ox - 7.2, oy - 37, ox, oy - 37);
    ctx.bezierCurveTo(ox + 7.2, oy - 37, ox + 13, oy - 31.5, ox + 13, oy - 24);
    ctx.bezierCurveTo(ox + 13, oy - 14, ox + 4, oy - 8, ox, oy);
    ctx.closePath();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  class MapView {
    constructor(canvas, world) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.world = world;
      this.base = document.createElement('canvas');
      this.bctx = this.base.getContext('2d');
      this.safe = { x: 0, y: 0, w: 1, h: 1 };
      this.view = null;
      this.anim = null;
      this.sidoOn = null;        // 선택한 시도 index Set (null = 전부)
      this.ring = null;          // 거리 조건 {lat,lng,min,max,name}
      this.history = [];         // [{X,Y,key}]
      this.shot = null;          // 던지는 중
      this.res = null;           // 보여 주는 결과 {r, at, sggPath, dongPath}
      this.userMoved = false;
      this.dirty = true;
      this.running = false;
      this.quietUntil = 0;
      this.pointers = new Map();
      this.onMoved = null;       // (userMoved) => void
      this.onPinTap = null;      // (index) => void
      this.onImpact = null;
      this.onResult = null;
      this.u = 1;
      this.waves = this.makeWaves();
      this.bindInput();
      this.resize();
    }

    // ───────── 크기·시점 ─────────
    resize() {
      const W = Math.max(1, this.cv.clientWidth), H = Math.max(1, this.cv.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.W = W; this.H = H; this.dpr = dpr;
      for (const c of [this.cv, this.base]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
      this.u = clamp(Math.min(W, H) / 420, 0.85, 1.25);
      this.fitOverview(false);
      this.dirty = true;
      this.kick();
    }

    // UI가 가리지 않는 영역. 바뀌어도 지금 그림은 그대로 두고, 목표 시점만 새로 맞춘다
    setSafe(rect, animate = true) {
      const s = this.safe;
      if (Math.abs(s.x - rect.x) < 1 && Math.abs(s.y - rect.y) < 1 && Math.abs(s.w - rect.w) < 1 && Math.abs(s.h - rect.h) < 1) return;
      const dx = rect.x + rect.w / 2 - (s.x + s.w / 2), dy = rect.y + rect.h / 2 - (s.y + s.h / 2);
      this.safe = { ...rect };
      if (this.view && animate) {
        this.view.cx += dx / this.view.s; this.view.cy += dy / this.view.s;
        if (this.anim) { const f = this.anim.from; f.cx += dx / f.s; f.cy += dy / f.s; }
      }
      this.OV = this.overviewView();
      this.dirty = true;
      if (!this.view || !animate) { this.fitOverview(false); this.kick(); return; }
      if (this.shot) { this.kick(); return; }
      const target = this.res ? this.zoomViewFor(this.res.r) : this.OV;
      if (this.anim && this.anim.anchor) { this.anim.to = target; this.kick(); return; }
      if (this.userMoved) { this.kick(); return; }
      this.animateTo(target, 380);
    }

    overviewView() {
      const s = this.safe;
      const x0 = toX(OVERVIEW.lon0), x1 = toX(OVERVIEW.lon1), y0 = toY(OVERVIEW.lat1), y1 = toY(OVERVIEW.lat0);
      const k = Math.min((s.w * 0.96) / (x1 - x0), (s.h * 0.96) / (y1 - y0));
      return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, s: Math.max(k, 1) };
    }

    // 지금 상태에 맞는 기본 시점으로 (결과가 있으면 결과, 아니면 전체)
    fitOverview(animate) {
      this.OV = this.overviewView();
      if (this.shot) return;
      const target = this.res ? this.zoomViewFor(this.res.r) : this.OV;
      if (!this.view || !animate) { this.view = { ...target }; this.anim = null; this.dirty = true; return; }
      if (this.userMoved) return;
      this.animateTo(target, 380);
    }

    zoomViewFor(r) {
      const m = this.safe;
      // 놀 동네(동 단위)는 그 동과 둘레 동네가 보이게, 여행지는 시군구 전체가 보이게
      const dongUnit = r.unit === 'dong' && r.dong;
      const b = dongUnit ? r.dong.bbox : r.sgg.bbox, pad = dongUnit ? 2.6 : 1;
      const bw = Math.max((b[2] - b[0]) * pad, 0.03), bh = Math.max((b[3] - b[1]) * pad, 0.03);
      const s = clamp(Math.min((m.w * 0.55) / bw, (m.h * 0.5) / bh), this.OV.s * 2.4, this.OV.s * 26);
      let cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
      // 핀과 이름표가 화면 안에 잘 들어오도록 핀 쪽으로 당긴다 (이름표가 위에 있으니 약간 아래로)
      const lim = 0.28;
      cx = clamp(cx, r.X - (m.w * lim) / s, r.X + (m.w * lim) / s);
      cy = clamp(cy, r.Y - (m.h * 0.18) / s, r.Y + (m.h * 0.3) / s);
      return { cx, cy, s };
    }

    animateTo(to, dur, anchor) {
      this.anim = { from: { ...this.view }, to: { ...to }, t0: performance.now(), dur, anchor };
      this.kick();
    }

    updateAnim(now) {
      const A = this.anim;
      if (!A) return;
      const k = clamp((now - A.t0) / A.dur, 0, 1), e = ease.inOut(k);
      const s = Math.exp(lerp(Math.log(A.from.s), Math.log(A.to.s), e));
      if (A.anchor) {
        // 기준점(핀)이 화면에서 곧게 움직이도록 중심을 역산
        const [ax, ay] = A.anchor;
        const sx = lerp((ax - A.from.cx) * A.from.s, (ax - A.to.cx) * A.to.s, e);
        const sy = lerp((ay - A.from.cy) * A.from.s, (ay - A.to.cy) * A.to.s, e);
        this.view = { cx: ax - sx / s, cy: ay - sy / s, s };
      } else {
        this.view = { cx: lerp(A.from.cx, A.to.cx, e), cy: lerp(A.from.cy, A.to.cy, e), s };
      }
      this.dirty = true;
      if (k >= 1) { this.view = { ...A.to }; this.anim = null; }
    }

    toScreen(X, Y) {
      const v = this.view, m = this.safe;
      return [m.x + m.w / 2 + (X - v.cx) * v.s, m.y + m.h / 2 + (Y - v.cy) * v.s];
    }
    toWorld(x, y) {
      const v = this.view, m = this.safe;
      return [v.cx + (x - m.x - m.w / 2) / v.s, v.cy + (y - m.y - m.h / 2) / v.s];
    }

    resetView() {
      this.userMoved = false;
      if (this.onMoved) this.onMoved(false);
      this.animateTo(this.res ? this.zoomViewFor(this.res.r) : this.OV, 600);
    }

    // ───────── 상태 바꾸기 ─────────
    setFilter(sidoOn, ring) { this.sidoOn = sidoOn; this.ring = ring; this.dirty = true; this.kick(); }
    setHistory(list) { this.history = list; this.kick(); }
    markDirty() { this.dirty = true; this.kick(); }

    busy() { return !!this.shot; }

    // 던지기: aim = 조준선 경유지 [[X,Y]...], launch = 날아오기 시작할 화면 좌표
    throwTo(r, aim, launch) {
      const from = this.res ? [this.res.r.X, this.res.r.Y] : null;
      this.res = null;
      this.userMoved = false;
      if (this.onMoved) this.onMoved(false);
      const ov = this.overviewView();
      if (Math.abs(this.view.s - ov.s) > 1e-6 || Math.abs(this.view.cx - ov.cx) > 1e-6 || Math.abs(this.view.cy - ov.cy) > 1e-6)
        this.animateTo(ov, T_OUT, from);
      this.OV = ov;
      this.shot = { r, aim: [from || [toX(127.8), toY(36.3)], ...aim, [r.X, r.Y]], launch, t0: performance.now(), phase: 'aim', confetti: [] };
      this.dirty = true;
      this.kick();
    }

    // 애니메이션 없이(또는 짧게) 결과 보여 주기 — 기록·공유 링크에서
    show(r, animate = true) {
      this.shot = null;
      this.userMoved = false;
      if (this.onMoved) this.onMoved(false);
      this.res = this.makeRes(r, performance.now() - (animate ? 0 : 5000));
      this.res.impactAt = animate ? performance.now() : -1e9;
      const to = this.zoomViewFor(r);
      if (animate) this.animateTo(to, T_ZOOM * 0.8); else { this.view = to; this.dirty = true; }
      this.kick();
    }

    clear() {
      this.res = null;
      this.shot = null;
      this.userMoved = false;
      if (this.onMoved) this.onMoved(false);
      this.animateTo(this.overviewView(), T_OUT);
    }

    makeRes(r, at) {
      const sggPath = TD.addRings(new Path2D(), r.sgg.polys);
      const dongPath = r.unit === 'dong' && r.dong ? TD.addRings(new Path2D(), r.dong.polys) : null;
      return { r, at, sggPath, dongPath, impactAt: at };
    }

    updateShot(now) {
      const S = this.shot;
      if (!S) return;
      const e = now - S.t0, prev = S.phase;
      S.phase = e < T_AIM ? 'aim' : e < T_AIM + T_FLY ? 'fly' : e < T_AIM + T_FLY + T_IMPACT ? 'impact' : 'done';
      if (prev !== 'impact' && (S.phase === 'impact' || S.phase === 'done')) {
        S.impactAt = now;
        const cols = TD.REGIONS.map(r => r.color).concat([COL.pin, COL.yellow, '#ffffff']);
        const n = REDUCED ? 0 : 30;
        for (let i = 0; i < n; i++) {
          const a = -Math.PI * (0.06 + Math.random() * 0.88), sp = (140 + Math.random() * 300) * this.u;
          S.confetti.push({ x: 0, y: 0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 14, c: cols[(Math.random() * cols.length) | 0], s: (5 + Math.random() * 4) * this.u });
        }
        if (this.onImpact) this.onImpact(S.r);
      }
      if (S.phase === 'done') {
        const res = this.makeRes(S.r, now);
        res.impactAt = S.impactAt;
        res.confetti = S.confetti;
        this.res = res;
        this.shot = null;
        this.animateTo(this.zoomViewFor(S.r), T_ZOOM, [S.r.X, S.r.Y]);
        if (this.onResult) this.onResult(S.r);
      }
    }

    // ───────── 루프 ─────────
    kick() {
      this.quietUntil = Math.max(this.quietUntil, performance.now() + 400);
      if (this.running) return;
      this.running = true;
      const loop = now => {
        this.frame(now);
        const active = this.anim || this.shot || this.pointers.size || now < this.quietUntil ||
          (this.res && now - this.res.at < 7000);
        if (active) requestAnimationFrame(loop); else this.running = false;
      };
      requestAnimationFrame(loop);
    }

    frame(now) {
      this.updateAnim(now);
      this.updateShot(now);
      if (this.dirty) { this.renderBase(); this.dirty = false; }
      const ctx = this.ctx, d = this.dpr;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.fillStyle = COL.sea;
      ctx.fillRect(0, 0, this.W, this.H);
      const sh = this.shake(now);
      ctx.drawImage(this.base, sh, sh * 0.6, this.W, this.H);
      ctx.save();
      ctx.translate(sh, sh * 0.6);
      this.drawOverlay(ctx, now);
      ctx.restore();
    }

    shake(now) {
      const t = this.res || this.shot;
      if (!t || !t.impactAt || REDUCED) return 0;
      const k = (now - t.impactAt) / 1000;
      if (k < 0 || k > 0.5) return 0;
      return 4 * this.u * Math.exp(-k * 9) * Math.sin(k * 70);
    }

    // ───────── 바탕 지도 ─────────
    renderBase() {
      const ctx = this.bctx, d = this.dpr, v = this.view, s = v.s, u = this.u, m = this.safe;
      const W = this.W, H = this.H, P = this.world.paths;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = COL.sea;
      ctx.fillRect(0, 0, W, H);

      const ox = m.x + m.w / 2 - v.cx * s, oy = m.y + m.h / 2 - v.cy * s;
      const px = n => n / s;   // 화면 px → 월드 단위

      // 잔물결 (화면에서 크기 고정)
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 2 * u;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const ww = 7 * u;
      for (const [X, Y] of this.waves) {
        const x = ox + X * s, y = oy + Y * s;
        if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
        ctx.moveTo(x - ww * 2, y);
        ctx.quadraticCurveTo(x - ww * 1.5, y + ww * 0.7, x - ww, y);
        ctx.quadraticCurveTo(x - ww * 0.5, y + ww * 0.7, x, y);
      }
      ctx.stroke();

      ctx.save();
      ctx.transform(s, 0, 0, s, ox, oy);

      // 주변국
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fill(P.others);
      ctx.strokeStyle = 'rgba(42,36,64,0.2)';
      ctx.lineWidth = px(1);
      ctx.stroke(P.others);

      // 스티커 그림자
      ctx.save();
      ctx.translate(px(3 * u), px(3.5 * u));
      ctx.fillStyle = COL.ink;
      ctx.fill(P.north);
      ctx.fill(P.land);
      ctx.restore();

      ctx.fillStyle = COL.north;
      ctx.fill(P.north);
      ctx.strokeStyle = 'rgba(42,36,64,0.5)';
      ctx.lineWidth = px(1.1);
      ctx.stroke(P.north);

      // 남한 시도 색
      const on = this.sidoOn;
      this.world.sido.forEach((sd, i) => {
        ctx.fillStyle = !on || on.has(i) ? sd.region.color : COL.dim;
        ctx.fill(P.sido[i]);
      });

      // 거리 조건: 범위 밖을 살짝 어둡게
      if (this.ring) {
        const R = this.ring, cx = toX(R.lng), cy = toY(R.lat), k = 1 / 111.2;
        const rO = isFinite(R.max) ? R.max * k : 0, rI = R.min * k;
        ctx.beginPath();
        if (rO) {
          ctx.rect(toX(115), toY(47), toX(140) - toX(115), toY(28) - toY(47));
          ctx.moveTo(cx + rO, cy); ctx.arc(cx, cy, rO, 0, Math.PI * 2, true);
        }
        if (rI > 0) { ctx.moveTo(cx + rI, cy); ctx.arc(cx, cy, rI, 0, Math.PI * 2); }
        ctx.fillStyle = 'rgba(42,36,64,0.22)';
        ctx.fill('evenodd');
        ctx.setLineDash([px(6), px(5)]);
        ctx.lineWidth = px(2);
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.beginPath();
        if (rO) { ctx.moveTo(cx + rO, cy); ctx.arc(cx, cy, rO, 0, Math.PI * 2); }
        if (rI > 0) { ctx.moveTo(cx + rI, cy); ctx.arc(cx, cy, rI, 0, Math.PI * 2); }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 경계선
      const zk = clamp(s / this.OV.s, 1, 8);
      ctx.lineJoin = 'round';
      ctx.strokeStyle = `rgba(42,36,64,${clamp(0.12 + zk * 0.05, 0.15, 0.4)})`;
      ctx.lineWidth = px(0.6 + zk * 0.1);
      ctx.stroke(P.lines[1]);
      ctx.strokeStyle = 'rgba(42,36,64,0.62)';
      ctx.lineWidth = px(1 + zk * 0.12);
      ctx.stroke(P.lines[2]);
      ctx.strokeStyle = COL.ink;
      ctx.lineWidth = px(1.4 + zk * 0.1);
      ctx.stroke(P.lines[3]);
      ctx.setLineDash([px(5), px(4)]);
      ctx.lineWidth = px(1.6);
      ctx.stroke(P.lines[4]);
      ctx.setLineDash([]);
      ctx.restore();

      this.drawLabels(ctx);
    }

    drawLabels(ctx) {
      const u = this.u, s = this.view.s, W = this.W, H = this.H;
      const placed = [];
      const fits = (x, y, w, h) => {
        if (x < 4 || y < 4 || x + w > W - 4 || y + h > H - 4) return false;
        for (const r of placed) if (x < r[0] + r[2] && x + w > r[0] && y < r[1] + r[3] && y + h > r[1]) return false;
        placed.push([x, y, w, h]);
        return true;
      };
      const label = (txt, X, Y, size, color, halo) => {
        const [sx, sy] = this.toScreen(X, Y);
        ctx.font = `${size}px ${FONT}`;
        const w = ctx.measureText(txt).width;
        if (!fits(sx - w / 2 - 3, sy - size / 2 - 2, w + 6, size + 4)) return;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (halo) { ctx.strokeStyle = halo; ctx.lineWidth = 3.5; ctx.lineJoin = 'round'; ctx.strokeText(txt, sx, sy); }
        ctx.fillStyle = color;
        ctx.fillText(txt, sx, sy);
      };
      // 결과 이름표와 핀 자리는 비워 둔다
      const R = this.res || this.shot;
      if (R && this.res) {
        const [x, y] = this.toScreen(this.res.r.X, this.res.r.Y);
        placed.push([x - 90 * u, y - 96 * u, 180 * u, 104 * u]);
      }
      const seaC = 'rgba(40,90,170,0.6)';
      label('동해', toX(130.2), toY(37.9), Math.round(15 * u), seaC);
      label('서해', toX(125.0), toY(36.2), Math.round(15 * u), seaC);
      label('남해', toX(127.9), toY(34.05), Math.round(14 * u), seaC);
      label('독도', toX(131.87), toY(37.32), Math.round(11 * u), 'rgba(42,36,64,0.75)', 'rgba(255,255,255,0.85)');
      label('울릉도', toX(130.86), toY(37.61), Math.round(11 * u), 'rgba(42,36,64,0.75)', 'rgba(255,255,255,0.85)');
      label('북한', toX(126.9), toY(38.55), Math.round(12 * u), 'rgba(42,36,64,0.45)');

      const zoomed = s > this.OV.s * 1.8;
      // 놀 동네: 고른 시군구 안의 다른 동 이름
      if (this.res && zoomed && this.res.r.unit === 'dong') {
        const fs = Math.round(11.5 * u);
        ctx.font = `${fs}px ${FONT}`;
        for (const d of this.res.r.sgg.dongs) {
          if (d === this.res.r.dong) continue;
          const bw = (d.bbox[2] - d.bbox[0]) * s, bh = (d.bbox[3] - d.bbox[1]) * s;
          if (bw < ctx.measureText(d.name).width * 1.05 || bh < fs * 1.6) continue;
          const [X, Y] = TD.labelPoint(d);
          label(d.name, X, Y, fs, 'rgba(140,20,70,0.95)', 'rgba(255,255,255,0.85)');
        }
      }
      if (zoomed) {
        const fs = Math.round(clamp(12 * u * Math.sqrt(s / (this.OV.s * 3)), 11 * u, 15 * u));
        ctx.font = `${fs}px ${FONT}`;
        for (const sg of this.world.sgg) {
          if (this.res && sg === this.res.r.sgg) continue;
          const name = sg.name;
          const bwPx = (sg.bbox[2] - sg.bbox[0]) * s;
          if (bwPx < ctx.measureText(name).width * 0.9) continue;
          label(name, sg.at[0], sg.at[1], fs, 'rgba(42,36,64,0.82)', 'rgba(255,255,255,0.8)');
        }
      }
      const sfs = Math.round((zoomed ? 14 : 13) * u);
      ctx.font = `${sfs}px ${FONT}`;
      const order = [...this.world.sido].sort((a, b) => TD.METRO.has(a.short) - TD.METRO.has(b.short));
      for (const sd of order) {
        const metro = TD.METRO.has(sd.short) || sd.short === '세종';
        if (metro && !zoomed) continue;
        const bwPx = (sd.bbox[2] - sd.bbox[0]) * s;
        if (bwPx < ctx.measureText(sd.label).width * (metro ? 1.6 : 1.0)) continue;
        if (zoomed && bwPx > W * 3) continue;
        label(sd.label, sd.at[0], sd.at[1], sfs, COL.ink, 'rgba(255,255,255,0.92)');
      }
    }

    makeWaves() {
      // 바다 위 고정 위치의 잔물결 (땅과 해안선 바로 옆은 피한다)
      const out = [], c = document.createElement('canvas').getContext('2d'), P = this.world.paths, W = this.world;
      const isLand = (X, Y) => W.sgg.some(s => TD.inBox(s.bbox, X, Y) && TD.inPolys(s.polys, X, Y)) ||
        c.isPointInPath(P.north, X, Y) || c.isPointInPath(P.others, X, Y);
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < 260 && out.length < 64; i++) {
        const X = toX(123.2 + rnd() * 9.5), Y = toY(32.2 + rnd() * 7.5);
        // 너무 붙지 않게
        if (out.some(([x, y]) => Math.abs(x - X) < 0.35 && Math.abs(y - Y) < 0.25)) continue;
        let ok = !isLand(X, Y);
        if (ok) for (const [dx, dy] of [[0.13, 0], [-0.13, 0], [0, 0.11], [0, -0.11]]) if (isLand(X + dx, Y + dy)) { ok = false; break; }
        if (ok) out.push([X, Y]);
      }
      return out;
    }

    // ───────── 움직이는 것들 ─────────
    drawOverlay(ctx, now) {
      const u = this.u, v = this.view;
      const s = v.s, m = this.safe;
      const ox = m.x + m.w / 2 - v.cx * s, oy = m.y + m.h / 2 - v.cy * s;

      // 결과 강조: 시군구 → 읍면동
      if (this.res) {
        const R = this.res, k = clamp((now - R.at) / 500, 0, 1);
        const pulse = 0.5 + 0.5 * Math.sin(now / 380);
        const settle = clamp((now - R.at - 4500) / 2000, 0, 1);
        const pz = lerp(pulse, 0.5, settle);
        ctx.save();
        ctx.transform(s, 0, 0, s, ox, oy);
        ctx.globalAlpha = k * 0.5;
        ctx.fillStyle = '#ffffff';
        ctx.fill(R.sggPath);
        ctx.globalAlpha = k * (0.32 + 0.12 * pz);
        ctx.fillStyle = COL.hi;
        ctx.fill(R.sggPath);
        if (R.dongPath) {
          ctx.globalAlpha = k * 0.62;
          ctx.fillStyle = COL.pin;
          ctx.fill(R.dongPath);
          ctx.globalAlpha = k;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.2 / s;
          ctx.lineJoin = 'round';
          ctx.stroke(R.dongPath);
        }
        ctx.globalAlpha = k;
        ctx.strokeStyle = COL.pinDark;
        ctx.lineWidth = 2.6 / s;
        ctx.lineJoin = 'round';
        ctx.stroke(R.sggPath);
        ctx.restore();
      }

      // 출발지
      if (this.ring) {
        const [x, y] = this.toScreen(toX(this.ring.lng), toY(this.ring.lat));
        this.drawOrigin(ctx, x, y, this.ring.name);
      }

      // 지난 기록 핀
      const cur = this.res && this.res.r;
      this.history.forEach((h, i) => {
        if (cur && Math.abs(h.X - cur.X) < 1e-9 && Math.abs(h.Y - cur.Y) < 1e-9) return;
        const [x, y] = this.toScreen(h.X, h.Y);
        if (x < -30 || y < -30 || x > this.W + 30 || y > this.H + 60) return;
        this.drawPin(ctx, x, y, 0.5 * u, { col: h.fav ? COL.yellow : COL.hist, alpha: Math.max(0.55, 1 - i * 0.03), face: false });
      });

      const S = this.shot;
      if (S) {
        const e = now - S.t0, r = S.r;
        const [tx, ty] = this.toScreen(r.X, r.Y);
        if (S.phase === 'aim') this.drawReticleTrail(ctx, e, now);
        if (S.phase === 'fly') {
          this.drawReticle(ctx, tx, ty, now);
          const k = (e - T_AIM) / T_FLY;
          const [sx, sy] = S.launch || [this.W / 2, this.H + 40];
          const gx = lerp(sx, tx, k), gy = lerp(sy, ty, k);
          const h = (1 - k) * 30 * u + 4 * k * (1 - k) * 120 * u;
          ctx.fillStyle = `rgba(42,36,64,${0.18 + 0.4 * k})`;
          ctx.beginPath();
          ctx.ellipse(gx, gy, (8 + h * 0.06) * u, (3 + h * 0.02) * u, 0, 0, Math.PI * 2);
          ctx.fill();
          const sc = u * (1 + 0.9 * (1 - k));
          this.drawPin(ctx, gx, gy - h, sc, { rot: (1 - k) * (1 - k) * Math.PI * 4.4, face: true });
        }
        if (S.phase === 'impact') this.drawLanded(ctx, tx, ty, now, S, false);
      }
      if (this.res) {
        const [tx, ty] = this.toScreen(this.res.r.X, this.res.r.Y);
        this.drawLanded(ctx, tx, ty, now, this.res, true);
      }
    }

    drawLanded(ctx, tx, ty, now, R, done) {
      const u = this.u, k = (now - R.impactAt) / 1000;
      // 물결
      for (let i = 0; i < 2; i++) {
        const kk = k - i * 0.14;
        if (kk <= 0 || kk > 0.9) continue;
        ctx.strokeStyle = `rgba(200,36,90,${1 - kk / 0.9})`;
        ctx.lineWidth = 2.5 * u;
        ctx.beginPath();
        ctx.ellipse(tx, ty, (5 + kk * 65) * u, (2 + kk * 26) * u, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      // 꽃가루
      if (R.confetti && k < 1.6) {
        const dt = Math.min(0.05, (now - (R.lastT || now)) / 1000);
        R.lastT = now;
        for (const c of R.confetti) {
          c.x += c.vx * dt; c.y += c.vy * dt; c.vy += 900 * this.u * dt; c.vx *= 1 - 1.2 * dt; c.r += c.vr * dt;
          ctx.save();
          ctx.translate(tx + c.x, ty - 30 * u + c.y);
          ctx.rotate(c.r);
          ctx.globalAlpha = clamp(1.6 - k, 0, 1);
          ctx.fillStyle = c.c;
          ctx.fillRect(-c.s / 2, -c.s / 4, c.s, c.s / 2);
          ctx.restore();
        }
      }
      const sq = k > 2 ? 1 : 1 - 0.42 * Math.exp(-k * 7) * Math.cos(k * 26);
      const alive = done && now - R.at < 6500;
      const bob = alive ? Math.sin(now / 300) * 1.6 * u * clamp((6500 - (now - R.at)) / 1500, 0, 1) : 0;
      this.drawPin(ctx, tx, ty, u, { sx: 1 / Math.sqrt(sq), sy: sq, bob, face: true, happy: k > 0.35 });
      if (done) this.drawTag(ctx, tx, ty, k, R.r);
    }

    drawPin(ctx, x, y, sc, o = {}) {
      const col = o.col || COL.pin, alpha = o.alpha == null ? 1 : o.alpha;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y + (o.bob || 0));
      if (o.rot) ctx.rotate(o.rot);
      ctx.scale(sc * (o.sx || 1), sc * (o.sy || 1));
      // 그림자 + 몸통
      ctx.fillStyle = COL.ink;
      pinPath(ctx, 2.5, 2);
      ctx.fill();
      ctx.fillStyle = col;
      pinPath(ctx);
      ctx.fill();
      ctx.strokeStyle = COL.ink;
      ctx.lineWidth = 2.4 / Math.max(sc, 0.4);
      ctx.lineJoin = 'round';
      ctx.stroke();
      // 하이라이트
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.ellipse(-6, -30, 3, 4.5, -0.5, 0, Math.PI * 2);
      ctx.fill();
      if (o.face) {
        ctx.fillStyle = COL.ink;
        if (o.happy) {   // ^ ^ 눈
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-6.5, -24); ctx.lineTo(-4.5, -26.2); ctx.lineTo(-2.5, -24);
          ctx.moveTo(2.5, -24); ctx.lineTo(4.5, -26.2); ctx.lineTo(6.5, -24);
          ctx.stroke();
        } else {
          ctx.beginPath(); ctx.arc(-4.5, -25, 1.8, 0, Math.PI * 2); ctx.arc(4.5, -25, 1.8, 0, Math.PI * 2); ctx.fill();
        }
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, -21.6, 2.6, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath(); ctx.ellipse(-8.2, -20.5, 2.4, 1.5, 0, 0, Math.PI * 2); ctx.ellipse(8.2, -20.5, 2.4, 1.5, 0, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(0, -24, 4.8, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    drawReticle(ctx, x, y, t) {
      const u = this.u, r = 16 * u;
      ctx.save();
      ctx.translate(x, y);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 5 * u;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = COL.pinDark;
      ctx.lineWidth = 2.4 * u;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, r * 0.35, 0, Math.PI * 2); ctx.stroke();
      ctx.rotate(t / 400);
      ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath(); ctx.moveTo(r * 1.25, 0); ctx.lineTo(r * 1.75, 0); ctx.stroke();
      }
      ctx.restore();
    }

    // 조준선: 경유지를 돌다가 점점 느려지며 목표에 멈춘다
    drawReticleTrail(ctx, e, now) {
      const pts = this.shot.aim;
      const n = pts.length - 1;
      const wts = Array.from({ length: n }, (_, i) => 1 + i * i * 0.08);
      const total = wts.reduce((a, b) => a + b, 0);
      const k = clamp(e / (T_AIM * 0.9), 0, 1) * total;
      let acc = 0, i = 0;
      while (i < n - 1 && acc + wts[i] < k) { acc += wts[i]; i++; }
      const f = ease.inOut(clamp((k - acc) / wts[i], 0, 1));
      const a = pts[i], b = pts[i + 1];
      const [x, y] = this.toScreen(lerp(a[0], b[0], f), lerp(a[1], b[1], f));
      this.drawReticle(ctx, x, y, now);
    }

    drawOrigin(ctx, x, y, name) {
      const u = this.u;
      ctx.save();
      ctx.fillStyle = COL.ink;
      ctx.beginPath(); ctx.arc(x + 1.5, y + 2, 7 * u, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = COL.ink;
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(x, y, 7 * u, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = COL.pin;
      ctx.beginPath(); ctx.arc(x, y, 3 * u, 0, Math.PI * 2); ctx.fill();
      if (name) {
        ctx.font = `${Math.round(12 * u)}px ${FONT}`;
        const txt = `출발 · ${name}`, w = ctx.measureText(txt).width + 14 * u, h = 21 * u;
        const bx = x - w / 2, by = y + 11 * u;
        ctx.fillStyle = COL.ink;
        roundRect(ctx, bx + 2, by + 2, w, h, h / 2); ctx.fill();
        ctx.fillStyle = '#ffffff';
        roundRect(ctx, bx, by, w, h, h / 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = COL.ink;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(txt, x, by + h / 2 + 1);
      }
      ctx.restore();
    }

    drawTag(ctx, x, y, k, r) {
      const u = this.u, a = clamp((k - 0.25) / 0.3, 0, 1);
      if (a <= 0) return;
      const txt = r.unit === 'dong' && r.dong ? `${TD.titleOf(r.sgg)} ${r.dong.name}` : TD.titleOf(r.sgg);
      ctx.save();
      ctx.font = `${Math.round(15 * u)}px ${FONT}`;
      const w = ctx.measureText(txt).width + 22 * u, h = 30 * u;
      const lift = (1 - ease.back(a)) * 10 * u;
      const bx = clamp(x - w / 2, 8, this.W - w - 8);
      const by = y - 50 * u - h + lift;
      ctx.globalAlpha = a;
      ctx.fillStyle = COL.ink;
      roundRect(ctx, bx + 3 * u, by + 3 * u, w, h, 10 * u); ctx.fill();
      ctx.fillStyle = COL.yellow;
      ctx.strokeStyle = COL.ink;
      ctx.lineWidth = 2.2;
      roundRect(ctx, bx, by, w, h, 10 * u); ctx.fill(); ctx.stroke();
      ctx.fillStyle = COL.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, bx + w / 2, by + h / 2 + 1);
      ctx.restore();
    }

    // ───────── 입력: 끌어서 이동, 두 손가락·휠 확대, 두 번 탭 확대 ─────────
    bindInput() {
      const cv = this.cv;
      let lastTap = 0, lastTapXY = [0, 0], tapTimer = 0;
      const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      const startGesture = () => {
        const pts = [...this.pointers.values()];
        if (pts.length === 1) this.g = { type: 'pan', last: pts[0].slice(), moved: 0, start: pts[0].slice() };
        else if (pts.length >= 2) {
          const [a, b] = pts;
          const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          this.g = { type: 'pinch', d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, s0: this.view.s, w0: this.toWorld(...mid), moved: 99 };
        }
      };
      cv.addEventListener('pointerdown', e => {
        if (this.shot) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        try { cv.setPointerCapture(e.pointerId); } catch (_) { /* 무시 */ }
        this.pointers.set(e.pointerId, pos(e));
        this.anim = null;
        startGesture();
        this.kick();
      });
      cv.addEventListener('pointermove', e => {
        if (!this.pointers.has(e.pointerId) || !this.g) return;
        this.pointers.set(e.pointerId, pos(e));
        const pts = [...this.pointers.values()];
        if (this.g.type === 'pan' && pts.length === 1) {
          const p = pts[0], dx = p[0] - this.g.last[0], dy = p[1] - this.g.last[1];
          this.g.moved = Math.max(this.g.moved, Math.hypot(p[0] - this.g.start[0], p[1] - this.g.start[1]));
          this.g.last = p.slice();
          if (this.g.moved > 6) this.pan(dx, dy);
        } else if (this.g.type === 'pinch' && pts.length >= 2) {
          const [a, b] = pts;
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
          const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          this.zoomKeep(this.g.s0 * (d / this.g.d0), this.g.w0, mid);
        }
      });
      const end = e => {
        if (!this.pointers.has(e.pointerId)) return;
        const g = this.g;
        const p = this.pointers.get(e.pointerId);
        this.pointers.delete(e.pointerId);
        if (g && g.type === 'pan' && g.moved <= 6 && e.type === 'pointerup') {
          // 탭: 두 번 탭이면 확대, 한 번이면 (잠깐 기다렸다가) 핀이나 땅 누르기
          const now = performance.now();
          clearTimeout(tapTimer);
          if (now - lastTap < 300 && Math.hypot(p[0] - lastTapXY[0], p[1] - lastTapXY[1]) < 30) {
            this.zoomAt(p[0], p[1], 2, true);
            lastTap = 0;
          } else {
            lastTap = now; lastTapXY = p;
            tapTimer = setTimeout(() => { if (!this.shot) this.tapAt(p[0], p[1]); }, 300);
          }
        }
        this.g = null;
        if (this.pointers.size) startGesture();
        this.kick();
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      cv.addEventListener('wheel', e => {
        if (this.shot) return;
        e.preventDefault();
        const [x, y] = pos(e);
        this.anim = null;
        this.zoomAt(x, y, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)), false);
      }, { passive: false });
    }

    tapAt(x, y) {
      const u = this.u;
      let best = -1, bd = 26 * u;
      this.history.forEach((h, i) => {
        const [px, py] = this.toScreen(h.X, h.Y);
        const d = Math.hypot(px - x, py - 12 * u - y);
        if (d < bd) { bd = d; best = i; }
      });
      if (best >= 0 && this.onPinTap) { this.onPinTap(best); return; }
      if (this.onLandTap) { const [X, Y] = this.toWorld(x, y); this.onLandTap(X, Y); }
    }

    limits() { return [this.OV.s * 0.75, this.OV.s * 60]; }

    clampView() {
      const v = this.view, [lo, hi] = this.limits();
      v.s = clamp(v.s, lo, hi);
      v.cx = clamp(v.cx, toX(124.0), toX(132.2));
      v.cy = clamp(v.cy, toY(39.2), toY(32.8));
    }

    userMove() {
      this.clampView();
      this.dirty = true;
      if (!this.userMoved) { this.userMoved = true; if (this.onMoved) this.onMoved(true); }
      this.kick();
    }

    pan(dx, dy) {
      this.view.cx -= dx / this.view.s;
      this.view.cy -= dy / this.view.s;
      this.userMove();
    }

    // 월드 좌표 w 가 화면 좌표 p 에 오도록 하면서 배율 s 로
    zoomKeep(s, w, p) {
      const [lo, hi] = this.limits();
      s = clamp(s, lo, hi);
      const m = this.safe;
      this.view = { s, cx: w[0] - (p[0] - m.x - m.w / 2) / s, cy: w[1] - (p[1] - m.y - m.h / 2) / s };
      this.userMove();
    }

    zoomAt(x, y, f, animate) {
      const w = this.toWorld(x, y);
      if (!animate) { this.zoomKeep(this.view.s * f, w, [x, y]); return; }
      const [lo, hi] = this.limits();
      const s = clamp(this.view.s * f, lo, hi), m = this.safe;
      const to = { s, cx: w[0] - (x - m.x - m.w / 2) / s, cy: w[1] - (y - m.y - m.h / 2) / s };
      this.animateTo(to, 320);
      this.userMoved = true;
      if (this.onMoved) this.onMoved(true);
    }
  }

  TD.MapView = MapView;
  TD.MAP_T = { T_AIM, T_FLY, T_IMPACT, T_ZOOM, REDUCED };
  TD.toLatY = toLat;
})();
