// 我的位置與跟隨（比照 Google 地圖）：定位鈕三段 ─ 只顯示位置 → 置中跟隨（北朝上）→ 行進方向朝上
// 行進方向：移動中（>5 km/h）用 GPS 航向，停下或慢速改用手機羅盤；兩者都平滑，避免地圖抖動。
{
'use strict';
const X = window.XL, { map, S, dist, bearing, toast, norm, store } = X;
const $ = (q) => document.querySelector(q), D = Math.PI / 180;
const F = { mode: 'off', paused: false, me: null, course: null, compass: null, hdg: null, watch: null, lock: null, prev: null, lastCam: 0, lastB: null, resumeT: null, subs: [] };

// ---- 藍點（含朝向扇形）----
const el = document.createElement('div'); el.className = 'meMk';
el.innerHTML = '<svg viewBox="-40 -40 80 80" width="80" height="80"><path class="cone" d="M0,0 L-17,-34 A38,38 0 0 1 17,-34 Z"/><circle class="acc" r="0"/><circle class="dot" r="9"/></svg>';
const mk = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });
let mkOn = false;

// ---- 定位鈕 ----
const btn = document.createElement('button'); btn.id = 'fBtn'; btn.setAttribute('aria-label', '我的位置／跟隨');
const pill = document.createElement('button'); pill.id = 'fResume'; pill.className = 'hidden'; pill.textContent = '⟲ 回到跟隨';
document.body.append(btn, pill);
const ICON = { off: '◎', center: '⦿', heading: '➤' }, TIP = { off: '已關閉跟隨（只顯示位置）', center: '跟隨我：北朝上', heading: '跟隨我：行進方向朝上' };
function paintBtn() { btn.textContent = ICON[F.mode]; btn.className = 'fm-' + F.mode + (F.paused ? ' paused' : ''); pill.classList.toggle('hidden', !(F.paused && F.mode !== 'off')); }

function setMode(m, quiet) {
  const was = F.mode; F.mode = m; F.paused = false; clearTimeout(F.resumeT); paintBtn(); startWatch();
  if (m === 'heading') askCompass();
  else if (was === 'heading') map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 400 });
  if (m === 'off') releaseLock(); else keepAwake();
  if (!quiet) toast(TIP[m]);
  cam(true);
}
btn.onclick = () => { if (F.paused) { F.paused = false; paintBtn(); cam(true); return; } setMode(F.mode === 'off' ? 'center' : F.mode === 'center' ? 'heading' : 'off'); };
pill.onclick = () => { F.paused = false; paintBtn(); cam(true); };

// 手拉、轉地圖 → 暫停跟隨（藍點照樣動）；10 秒沒再碰就自動回到跟隨。縮放不打斷。
function pause(e) { if (!e.originalEvent || F.mode === 'off') return; F.paused = true; paintBtn(); clearTimeout(F.resumeT); }
map.on('dragstart', pause); map.on('rotatestart', pause);
map.on('moveend', (e) => { if (F.paused && e.originalEvent) { clearTimeout(F.resumeT); F.resumeT = setTimeout(() => { if (F.paused) { F.paused = false; paintBtn(); cam(true); } }, 10000); } });

// ---- 定位 ----
function startWatch() {
  if (F.watch != null || !navigator.geolocation) return;
  F.watch = navigator.geolocation.watchPosition(onPos, (e) => { if (F.mode !== 'off') toast('定位失敗：' + e.message); }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}
function onPos(p) {
  const c = p.coords, me = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, spd: c.speed, t: p.timestamp };
  if (c.heading != null && !isNaN(c.heading) && (c.speed || 0) > 1.5) F.course = { v: c.heading, t: Date.now() };
  else if (F.prev && dist(F.prev, me) > 20 && (me.t - F.prev.t) < 60000) F.course = { v: bearing(F.prev, me), t: Date.now() };
  if (!F.prev || dist(F.prev, me) > 20) F.prev = me;
  F.me = me; S.me = { lat: me.lat, lon: me.lon, acc: me.acc, alt: me.alt };
  mk.setLngLat([me.lon, me.lat]); if (!mkOn) { mk.addTo(map); mkOn = true; }
  const mpp = 156543.03 * Math.cos(me.lat * D) / 2 ** map.getZoom();
  el.querySelector('.acc').setAttribute('r', Math.min(40, Math.max(0, (me.acc || 0) / mpp)));
  pickHeading(); cam(false);
  for (const f of F.subs) try { f(me); } catch {}
}
// 方向：移動中且 GPS 航向 8 秒內有更新 → 用航向；否則用羅盤
function pickHeading() {
  const moving = F.course && Date.now() - F.course.t < 8000 && (F.me?.spd == null || F.me.spd > 1.5);
  const raw = moving ? F.course.v : F.compass;
  if (raw == null) return;
  F.hdg = F.hdg == null ? raw : norm(F.hdg + angDiff(raw, F.hdg) * (moving ? 0.6 : 0.25));
  mk.setRotation(F.hdg); el.classList.add('hasHdg');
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
  if (F.mode === 'heading') cam(false);
  for (const f of F.hsubs) try { f(F.compass); } catch {}
}
F.hsubs = [];
async function askCompass() {
  if (!compOn) { addEventListener('deviceorientationabsolute', onOri, true); addEventListener('deviceorientation', onOri, true); compOn = true; }
  // iOS 要在點按時授權；Android 不用。授權等候不擋住其他功能。
  try { if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function' && /iPhone|iPad/.test(navigator.userAgent)) { const r = await DeviceOrientationEvent.requestPermission(); if (r === 'denied') return false; } } catch {}
  return true;
}

// ---- 鏡頭 ----
function cam(force) {
  if (F.mode === 'off' || F.paused || !F.me) return;
  const now = Date.now();
  if (!force && now - F.lastCam < 250) return;
  const o = { center: [F.me.lon, F.me.lat], duration: force ? 600 : 450, easing: (t) => t };
  if (F.mode === 'heading' && F.hdg != null) {
    if (!force && F.lastB != null && Math.abs(angDiff(F.hdg, F.lastB)) < 3 && now - F.lastCam < 1200 && map.getCenter().distanceTo({ lng: F.me.lon, lat: F.me.lat }) < 3) return;
    o.bearing = F.hdg; F.lastB = F.hdg;
  }
  if (force && map.getZoom() < (F.minZoom ?? 14)) o.zoom = F.minZoom != null ? F.minZoom + 0.5 : 15;
  if (F.mode === 'heading') { o.padding = { top: Math.round(innerHeight * 0.38), bottom: 0, left: 0, right: 0 }; if (force) o.pitch = Math.max(map.getPitch(), 45); }
  F.lastCam = now; map.easeTo(o);
}

// ---- 螢幕常亮 ----
async function keepAwake() { if (window.XLNative) { try { window.XLNative.keepAwake(true); } catch {} return; } try { if ('wakeLock' in navigator && !F.lock && document.visibilityState === 'visible') { F.lock = await navigator.wakeLock.request('screen'); F.lock.addEventListener('release', () => (F.lock = null)); } } catch {} }
function releaseLock() { try { F.lock?.release(); } catch {} F.lock = null; }
document.addEventListener('visibilitychange', () => { if (F.mode !== 'off' && document.visibilityState === 'visible') keepAwake(); });

// 曾允許定位：開 app 就顯示藍點（不自動跟隨）
try { navigator.permissions?.query({ name: 'geolocation' }).then((r) => { if (r.state === 'granted') startWatch(); }).catch(() => {}); } catch {}
paintBtn();

window.Follow = {
  get mode() { return F.mode; }, get me() { return F.me; }, get heading() { return F.hdg; }, get compass() { return F.compass; },
  set: (m, quiet) => setMode(m, quiet), setMinZoom: (z) => { F.minZoom = z; }, start: startWatch, askCompass, onPos: (f) => F.subs.push(f), onCompass: (f) => F.hsubs.push(f),
  locateOnce() { startWatch(); if (F.me) map.easeTo({ center: [F.me.lon, F.me.lat], zoom: Math.max(map.getZoom(), 15) }); else toast('定位中…'); },
};
}
