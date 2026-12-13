// 我的位置與跟隨（比照 Google 地圖）：定位鈕三段 ─ 只顯示位置 → 置中跟隨（北朝上）→ 行進方向朝上
// 行進方向：移動中（>5 km/h）用 GPS 航向，停下或慢速改用手機羅盤；兩者都平滑，避免地圖抖動。
{
'use strict';
const X = window.XL, { map, S, dist, bearing, toast, norm, store } = X;
const $ = (q) => document.querySelector(q), D = Math.PI / 180;
const F = { mode: 'off', paused: false, me: null, course: null, compass: null, hdg: null, watch: null, lock: null, prev: null, lastCam: 0, lastB: null, resumeT: null, subs: [], snap: null, disp: null, from: null, to: null, t0: 0, dur: 1000, lastFix: 0, zT: null, pT: null, padT: 0, userZ: 0, touch: false, raf: 0 };

// ---- 藍點（含朝向扇形）----
const el = document.createElement('div'); el.className = 'meMk';
el.innerHTML = '<svg viewBox="-40 -40 80 80" width="80" height="80"><path class="cone" d="M0,0 L-17,-34 A38,38 0 0 1 17,-34 Z"/><circle class="acc" r="0"/><circle class="dot" r="9"/><path class="arw" d="M0,-17 L13,13 L0,6 L-13,13 Z"/></svg>';
const mk = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });
let mkOn = false;

// ---- 定位鈕 ----
const btn = document.createElement('button'); btn.id = 'fBtn'; btn.setAttribute('aria-label', '我的位置／跟隨');
const pill = document.createElement('button'); pill.id = 'fResume'; pill.className = 'hidden'; pill.textContent = '⟲ 回到跟隨';
document.body.append(btn, pill);
const ICON = { off: '◎', center: '⦿', heading: '➤' }, TIP = { off: '已關閉跟隨（只顯示位置）', center: '跟隨我：北朝上', heading: '跟隨我：行進方向朝上' };
function paintBtn() { btn.textContent = ICON[F.mode]; btn.className = 'fm-' + F.mode + (F.paused ? ' paused' : ''); pill.classList.toggle('hidden', !(F.paused && F.mode !== 'off')); }

function setMode(m, quiet) {
  const was = F.mode; F.mode = m; store.set('followMode', m); F.paused = false; clearTimeout(F.resumeT); paintBtn(); startWatch();
  if (m === 'heading') { askCompass(); if (F.snap && map.getPitch() < 40) F.pT = 55; }
  else if (was === 'heading') F.pT = null;
  if (m === 'off') releaseLock(); else keepAwake();
  if (!quiet) toast(TIP[m]);
  cam(true);
}
btn.onclick = () => { if (F.paused) { F.paused = false; paintBtn(); cam(true); return; } setMode(F.mode === 'off' ? 'center' : F.mode === 'center' ? 'heading' : 'off'); };
pill.onclick = () => { F.paused = false; paintBtn(); cam(true); };

// 手拉、轉地圖 → 暫停跟隨（藍點照樣動）；10 秒沒再碰就自動回到跟隨。縮放不打斷。
function pause(e) { if (!e.originalEvent || F.mode === 'off') return; F.paused = true; paintBtn(); clearTimeout(F.resumeT); }
map.on('dragstart', pause); map.on('rotatestart', pause);
map.on('zoomstart', (e) => { if (e.originalEvent) { F.userZ = Date.now(); F.zT = null; } });
map.on('pitchstart', (e) => { if (e.originalEvent) F.pT = null; });
const cv = map.getCanvasContainer();
cv.addEventListener('touchstart', () => { F.touch = true; }, { passive: true });
cv.addEventListener('touchend', (e) => { if (!e.touches.length) F.touch = false; }, { passive: true });
cv.addEventListener('touchcancel', () => { F.touch = false; }, { passive: true });
map.on('moveend', (e) => { if (F.paused && e.originalEvent) { clearTimeout(F.resumeT); F.resumeT = setTimeout(() => { if (F.paused) { F.paused = false; paintBtn(); cam(true); } }, 10000); } });

// ---- 定位 ----
function startWatch() {
  if (F.watch != null || !navigator.geolocation) return;
  F.watch = navigator.geolocation.watchPosition(onPos, (e) => { if (F.mode !== 'off' && e.code === 1) toast('沒有定位權限：請在手機設定允許尋龍盤使用位置'); }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}
function onPos(p) {
  const c = p.coords, me = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, spd: c.speed, t: p.timestamp };
  if (c.heading != null && !isNaN(c.heading) && (c.speed || 0) > 1.5) F.course = { v: c.heading, t: Date.now() };
  else if (F.prev && dist(F.prev, me) > 20 && (me.t - F.prev.t) < 60000) F.course = { v: bearing(F.prev, me), t: Date.now() };
  if (!F.prev || dist(F.prev, me) > 20) F.prev = me;
  F.me = me; S.me = { lat: me.lat, lon: me.lon, acc: me.acc, alt: me.alt };
  // 導航中：貼到路線上（像 Google 地圖，藍箭頭走在路上，不會在路邊亂跳）
  let sp = null; try { sp = F.snap ? F.snap(me) : null; } catch {}
  F.snapped = sp;
  const now = performance.now(), gap = F.lastFix ? now - F.lastFix : 1000; F.lastFix = now;
  const tgt = sp ? { lat: sp.lat, lon: sp.lon } : { lat: me.lat, lon: me.lon };
  if (!F.disp || dist(F.disp, tgt) > 400) F.disp = { ...tgt };
  F.from = { ...F.disp }; F.to = tgt; F.t0 = now; F.dur = Math.max(300, Math.min(1600, gap * 1.05));
  if (!mkOn) { mk.setLngLat([F.disp.lon, F.disp.lat]).addTo(map); mkOn = true; }
  const mpp = 156543.03 * Math.cos(me.lat * D) / 2 ** map.getZoom();
  el.querySelector('.acc').setAttribute('r', sp ? 0 : Math.min(40, Math.max(0, (me.acc || 0) / mpp)));
  pickHeading(); loop();
  if (!F.firstFix) { F.firstFix = true; if (F.mode !== 'off') cam(true); }
  for (const f of F.subs) try { f(me); } catch {}
}
// 方向：移動中且 GPS 航向 8 秒內有更新 → 用航向；否則用羅盤
function pickHeading() {
  const moving = F.course && Date.now() - F.course.t < 8000 && (F.me?.spd == null || F.me.spd > 1.5);
  let raw;
  if (F.snapped && F.snapped.brg != null) raw = F.snapped.brg; // 導航：用路的方向
  else if (F.snap && F.hT != null && !moving) raw = F.hT; // 導航中停下（紅燈）：維持原方向，不跟著手機晃
  else raw = moving ? F.course.v : F.compass;
  if (raw == null) return;
  F.hT = raw; el.classList.add('hasHdg'); loop();
}
const angDiff = (a, b) => ((a - b + 540) % 360) - 180;

// ---- 羅盤（真北）----
let compOn = false;
function onOri(ev) {
  let h = null;
  if (typeof ev.webkitCompassHeading === 'number') h = ev.webkitCompassHeading;
  else if (ev.absolute && ev.alpha != null) h = norm(360 - ev.alpha);
  if (h == null) return;
  const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  F.compass = norm(h + so + (+S.decl) + (S.cal || 0)); // 磁北 → 真北
  pickHeading();
  for (const f of F.hsubs) try { f(F.compass); } catch {}
}
F.hsubs = [];
async function askCompass() {
  if (!compOn) { addEventListener('deviceorientationabsolute', onOri, true); addEventListener('deviceorientation', onOri, true); compOn = true; }
  // iOS 要在點按時授權；Android 不用。授權等候不擋住其他功能。
  try { if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function' && /iPhone|iPad/.test(navigator.userAgent)) { const r = await DeviceOrientationEvent.requestPermission(); if (r === 'denied') return false; } } catch {}
  return true;
}

// ---- 鏡頭：每一格畫面同步移動藍點與地圖（不再一頓一頓）----
const lerp = (a, b, k) => a + (b - a) * k;
let lastT = 0, idle = 0;
let running = false;
function loop() { if (!F.raf) { if (!running) lastT = performance.now(); running = true; F.raf = requestAnimationFrame(frame); } }
function frame(t) {
  F.raf = 0; const dt = Math.max(0, Math.min(100, t - lastT)); lastT = t; let busy = false;
  if (F.to) {
    const u = Math.min(1, (t - F.t0) / F.dur);
    F.disp = { lat: lerp(F.from.lat, F.to.lat, u), lon: lerp(F.from.lon, F.to.lon, u) };
    if (u < 1) busy = true;
    mk.setLngLat([F.disp.lon, F.disp.lat]);
  }
  if (F.hT != null) {
    const k = 1 - Math.exp(-dt / (F.snapped ? 350 : 220));
    const d = angDiff(F.hT, F.hdg ?? F.hT);
    F.hdg = F.hdg == null ? F.hT : norm(F.hdg + d * k);
    if (Math.abs(d) > 0.3) busy = true;
    mk.setRotation(F.hdg);
  }
  if (F.disp && F.mode !== 'off' && !F.paused && !F.touch) {
    const o = { center: [F.disp.lon, F.disp.lat] };
    if (F.mode === 'heading' && F.hdg != null) o.bearing = F.hdg;
    const zk = 1 - Math.exp(-dt / 600);
    if (F.zT != null && Date.now() - F.userZ > 12000) { const z = map.getZoom(); if (Math.abs(F.zT - z) > 0.01) { o.zoom = lerp(z, F.zT, zk); busy = true; } else if (F.zOnce) F.zT = null; }
    if (F.pT != null) { const p = map.getPitch(); if (Math.abs(F.pT - p) > 0.3) { o.pitch = lerp(p, F.pT, zk); busy = true; } else F.pT = null; }
    const padT = F.mode === 'heading' ? Math.round(innerHeight * (F.snap ? 0.42 : 0.3)) : 0, pad = map.getPadding();
    const pt0 = isFinite(pad.top) ? pad.top : 0;
    if (Math.abs(pt0 - padT) > 1) { o.padding = { top: Math.round(lerp(pt0, padT, Math.min(1, zk * 2))), bottom: 0, left: 0, right: 0 }; busy = true; }
    const c = map.getCenter();
    if (o.zoom != null || o.pitch != null || o.padding || Math.abs(c.lat - F.disp.lat) > 1e-7 || Math.abs(c.lng - F.disp.lon) > 1e-7 || (o.bearing != null && Math.abs(angDiff(o.bearing, map.getBearing())) > 0.05)) { try { map.jumpTo(o); } catch (er) { console.log('jumpTo error', JSON.stringify(o), JSON.stringify(map.getPadding())); } }
  }
  if (busy || F.touch) { idle = 0; loop(); } else if (++idle < 3) loop(); else running = false;
}
function cam(force) {
  if (F.mode === 'off' || !F.me) return;
  if (force && map.getZoom() < (F.minZoom ?? 14)) { F.zT = F.minZoom != null ? F.minZoom + 0.5 : 16; F.zOnce = true; F.userZ = 0; }
  if (force) map.stop();
  loop();
}
// 結束觸控後補一格，讓鏡頭回到藍點
cv.addEventListener('touchend', () => loop(), { passive: true });

// ---- 螢幕常亮 ----
async function keepAwake() { if (window.XLNative) { try { window.XLNative.keepAwake(true); } catch {} return; } try { if ('wakeLock' in navigator && !F.lock && document.visibilityState === 'visible') { F.lock = await navigator.wakeLock.request('screen'); F.lock.addEventListener('release', () => (F.lock = null)); } } catch {} }
function releaseLock() { try { F.lock?.release(); } catch {} F.lock = null; }
document.addEventListener('visibilitychange', () => { if (F.mode !== 'off' && document.visibilityState === 'visible') keepAwake(); });

// 曾允許定位：開 app 就顯示藍點（不自動跟隨）
// 開 app 就跟隨、行進方向朝上（上次自己關掉跟隨就照上次）
const startMode = store.get('followMode', 'heading');
function autoStart() { const go = () => { if (startMode !== 'off' && F.mode === 'off') setMode(startMode, true); else startWatch(); }; if (map.loaded() || map._loaded) go(); else map.once('load', go); }
try { if (navigator.permissions?.query) navigator.permissions.query({ name: 'geolocation' }).then((r) => { if (r.state === 'granted') autoStart(); else if (window.XLNative) autoStart(); }).catch(() => autoStart()); else autoStart(); } catch { autoStart(); }
paintBtn();

window.Follow = {
  get mode() { return F.mode; }, get me() { return F.me; }, get heading() { return F.hdg; }, get compass() { return F.compass; },
  set: (m, quiet) => setMode(m, quiet), setMinZoom: (z) => { F.minZoom = z; },
  setSnap(fn) { F.snap = fn || null; F.snapped = null; el.classList.toggle('nav', !!fn); if (!fn) { F.zT = null; } loop(); },
  setZoom(z, once) { if (Date.now() - F.userZ < 12000 && !once) return; F.zT = z; F.zOnce = !!once; if (once) F.userZ = 0; loop(); },
  setPitch(p) { F.pT = p; loop(); },
  pause() { if (F.mode === 'off') return; F.paused = true; paintBtn(); clearTimeout(F.resumeT); F.resumeT = setTimeout(() => { if (F.paused) { F.paused = false; paintBtn(); cam(true); } }, 15000); },
  get paused() { return F.paused; }, get _F() { return F; }, start: startWatch, askCompass, onPos: (f) => F.subs.push(f), onCompass: (f) => F.hsubs.push(f),
  locateOnce() { startWatch(); if (F.me) map.easeTo({ center: [F.me.lon, F.me.lat], zoom: Math.max(map.getZoom(), 15) }); else toast('定位中…'); },
};
}
