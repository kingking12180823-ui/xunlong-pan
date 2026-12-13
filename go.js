// 一般導航（比照 Google 地圖）：搜尋地址／地名、地圖長按、貼座標或 Google 連結 → 先看全程路線 → 開始逐段導航。
// 導航時畫面只留：頂部一條轉彎提示、底部一行時間距離。沿途穴場、平洋龍穴、過峽、水口在路旁圈出，點一下就能繞過去，看完再回原路線。
{
'use strict';
// 新程式配到舊畫面（手機快取）→ 重新載入最新版，不要讓導航半殘
if (!document.querySelector('#goPrev') || !document.querySelector('#goTop')) { let done = false; try { done = sessionStorage.getItem('xl.reloaded') === 'go'; sessionStorage.setItem('xl.reloaded', 'go'); } catch {} if (!done) location.replace(location.pathname + '?r=' + Date.now()); throw new Error('stale page'); }
const X = window.XL, { map, S, dist, bearing, esc, toast, store } = X;
const $ = (q) => document.querySelector(q);
const G = { on: false, nav: false, dest: null, back: null, opt: {}, mode: store.get('goMode', store.get('navMode', 'driving')), route: null, busy: false, last: 0, off: 0, said: {}, fail: 0, along: [], alerted: {}, alertT: null, cfgAlert: store.get('goAlert', true), arrived: false, here: 0, manAt: null };
const F = () => window.Field, FL = () => window.Follow;
const fmtD = (m) => (m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' 公里' : (m >= 100 ? Math.round(m / 10) * 10 : Math.round(m)) + ' 公尺');
const fmtT = (s) => (s >= 3600 ? Math.floor(s / 3600) + ' 小時 ' + Math.round((s % 3600) / 60) + ' 分' : Math.max(1, Math.round(s / 60)) + ' 分');
const hhmm = (d) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
const KIND = { site: '穴場', py: '平洋龍穴', xia: '過峽', kou: '水口', star: '踏勘點' };

// ---- 按鈕與面板 ----
const btn = document.createElement('button'); btn.id = 'goBtn'; btn.textContent = '導航'; document.body.append(btn);
btn.onclick = () => X.openPanel('pGo');
function paintMode() { document.querySelectorAll('.goModeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.m === G.mode)); }
document.querySelectorAll('.goModeSeg button').forEach((b) => { b.onclick = () => { G.mode = b.dataset.m; store.set('goMode', G.mode); paintMode(); if (G.on) { G.route = null; G.last = 0; getRoute(G.nav ? 'reroute' : 'preview'); } }; });
paintMode();
$('#goAlertOn').checked = G.cfgAlert; $('#goAlertOn').onchange = (e) => { G.cfgAlert = e.target.checked; store.set('goAlert', G.cfgAlert); };

// ---- 搜尋 ----
// 地址搜尋：ArcGIS（台灣門牌最準，依目前位置補縣市）＋ OpenStreetMap 同時查，每個最多等 8 秒
const tfetch = (u, ms = 8000) => { const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms); return fetch(u, { signal: ac.signal }).then((r) => { clearTimeout(t); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }); };
async function geocode(q) {
  const c = FL()?.me || S.me || { lat: map.getCenter().lat, lon: map.getCenter().lng };
  const arc = async () => { const u = new URL('https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates'); Object.entries({ f: 'json', SingleLine: q, countryCode: 'TWN', maxLocations: 8, location: c.lon.toFixed(2) + ',' + c.lat.toFixed(2), outFields: 'PlaceName,Addr_type', langCode: 'ZH' }).forEach(([k, v]) => u.searchParams.set(k, v)); const j = await tfetch(u); return (j.candidates || []).filter((x) => x.score >= 75).map((x) => ({ name: x.attributes?.PlaceName || x.address.split(',')[0], addr: x.address, lat: x.location.y, lon: x.location.x })); };
  const osm = async () => { const u = new URL('https://nominatim.openstreetmap.org/search'); Object.entries({ q, format: 'jsonv2', countrycodes: 'tw', 'accept-language': 'zh-TW', limit: 5 }).forEach(([k, v]) => u.searchParams.set(k, v)); const j = await tfetch(u); return j.map((r) => ({ name: r.name || r.display_name.split(',')[0], addr: r.display_name, lat: +r.lat, lon: +r.lon })); };
  const rs = await Promise.allSettled([arc(), osm()]);
  const out = [];
  for (const r of rs) if (r.status === 'fulfilled') for (const x of r.value) if (isFinite(x.lat) && !out.some((o) => dist(o, x) < 40)) out.push(x);
  if (!out.length && rs.every((r) => r.status === 'rejected')) throw new Error('連不到地址搜尋服務（' + rs.map((r) => r.reason?.name === 'AbortError' ? '逾時' : r.reason?.message || '失敗').join('、') + '）');
  return out;
}
function parseCoord(t) {
  t = t.trim();
  const m = t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || t.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || t.match(/[?&](?:q|query|destination|ll|daddr)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/) || t.match(/^(-?\d{1,2}\.\d+)\s*[,，\s]\s*(-?\d{2,3}\.\d+)$/);
  if (!m) return null;
  let a = +m[1], b = +m[2]; if (Math.abs(a) > 90) [a, b] = [b, a];
  return isFinite(a) && isFinite(b) ? { lat: a, lon: b } : null;
}
$('#goQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });
$('#goSearch').onclick = search;
async function search() {
  const q = $('#goQ').value.trim(); if (!q) return;
  const c = parseCoord(q);
  if (c) { showResults([{ name: `座標 ${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`, addr: '', ...c }]); return; }
  if (/goo\.gl|maps\.app/.test(q)) { toast('短網址讀不到座標：請在 Google 地圖長按該點，複製座標貼上'); return; }
  $('#goRes').innerHTML = '<p class="note">搜尋中…</p>';
  try { showResults(await geocode(q)); }
  catch (e) { $('#goRes').innerHTML = `<p class="note">⚠ ${esc(e.message)}。請確認手機有網路，或在 Google 地圖長按該點、複製座標貼上。</p>`; }
}
function showResults(r) {
  const me = FL()?.me || S.me;
  $('#goRes').innerHTML = r.length ? r.map((x, i) => `<div class="site" data-i="${i}"><span>${esc(x.name)}<br><small>${esc(x.addr)}</small></span><small>${me ? fmtD(dist(me, x)) : ''}</small></div>`).join('') : '<p class="note">找不到。鄉間門牌在開放地圖常缺，可改打地名、在地圖上長按，或貼上 Google 地圖的座標。</p>';
  $('#goRes').onclick = (e) => { const el = e.target.closest('.site'); if (el) setDest(r[+el.dataset.i]); };
}
function renderRecent() {
  const rec = store.get('goRecent', []);
  $('#goRecent').innerHTML = rec.length ? '<p class="note">最近</p>' + rec.map((x, i) => `<div class="site" data-i="${i}"><span>${esc(x.name)}</span><small>${x.lat.toFixed(4)}, ${x.lon.toFixed(4)}</small></div>`).join('') : '';
  $('#goRecent').onclick = (e) => { const el = e.target.closest('.site'); if (el) setDest(rec[+el.dataset.i]); };
}
X.panelHookGo = (id) => { if (id === 'pGo') renderRecent(); };

// ---- 長按地圖 ----
let lp = null;
map.getCanvasContainer().addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1) { clearTimeout(lp?.t); lp = null; return; }
  const t = e.touches[0], r = map.getCanvas().getBoundingClientRect(), pt = [t.clientX - r.left, t.clientY - r.top];
  lp = { x: t.clientX, y: t.clientY, t: setTimeout(() => { if (lp) longPress(map.unproject(pt)); lp = null; }, 650) };
}, { passive: true });
map.getCanvasContainer().addEventListener('touchmove', (e) => { if (lp && Math.hypot(e.touches[0].clientX - lp.x, e.touches[0].clientY - lp.y) > 12) { clearTimeout(lp.t); lp = null; } }, { passive: true });
map.getCanvasContainer().addEventListener('touchend', () => { if (lp) { clearTimeout(lp.t); lp = null; } }, { passive: true });
map.on('contextmenu', (e) => longPress(e.lngLat));
function longPress(ll) {
  const p_ = X.panel(); if (p_ === 'pEdit' || p_ === 'pAim') return;
  try { navigator.vibrate?.(30); } catch {}
  const d = { name: `地圖上的點 ${ll.lat.toFixed(4)}, ${ll.lng.toFixed(4)}`, lat: ll.lat, lon: ll.lng };
  const pop = new maplibregl.Popup({ maxWidth: '240px' }).setLngLat(ll).setHTML(`<b>這個點</b><br><small>${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}</small><div class="btns"><button class="small" id="lpGo">${G.nav ? '繞過去再回原路線' : '導航到這裡'}</button></div>`).addTo(map);
  pop.getElement().querySelector('#lpGo').onclick = () => { pop.remove(); if (G.nav) detour(d); else setDest(d); };
}

// ---- 地圖圖層 ----
map.on('load', () => {
  const k = 2, c = document.createElement('canvas'); c.width = c.height = 22 * k; const g = c.getContext('2d'); g.scale(k, k);
  g.beginPath(); g.moveTo(11, 2); g.lineTo(20, 18); g.lineTo(2, 18); g.closePath(); g.lineJoin = 'round'; g.lineWidth = 3; g.strokeStyle = '#0d47a1'; g.stroke(); g.fillStyle = '#fff'; g.fill();
  map.addImage('i-turn', g.getImageData(0, 0, 22 * k, 22 * k), { pixelRatio: k });
  const fc = { type: 'FeatureCollection', features: [] };
  map.addSource('go-route', { type: 'geojson', data: fc });
  map.addSource('go-along', { type: 'geojson', data: fc });
  const before = map.getLayer('site-pt') ? 'site-pt' : undefined, L = { 'line-cap': 'round', 'line-join': 'round' };
  const T = (t) => ['==', ['get', 't'], t];
  map.addLayer({ id: 'go-straight', type: 'line', source: 'go-route', filter: T('straight'), layout: L, paint: { 'line-color': '#1a73e8', 'line-width': 4, 'line-dasharray': [1.2, 1.4] } }, before);
  map.addLayer({ id: 'go-done', type: 'line', source: 'go-route', filter: T('done'), layout: L, paint: { 'line-color': '#8f9aa6', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 9] } }, before);
  map.addLayer({ id: 'go-route-case', type: 'line', source: 'go-route', filter: T('route'), layout: L, paint: { 'line-color': '#0d47a1', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7, 16, 15] } }, before);
  map.addLayer({ id: 'go-route', type: 'line', source: 'go-route', filter: T('route'), layout: L, paint: { 'line-color': '#2f7df6', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 16, 10] } }, before);
  map.addLayer({ id: 'go-man-case', type: 'line', source: 'go-route', filter: T('man'), layout: L, paint: { 'line-color': '#0d47a1', 'line-width': 9 } }, before);
  map.addLayer({ id: 'go-man', type: 'line', source: 'go-route', filter: T('man'), layout: L, paint: { 'line-color': '#fff', 'line-width': 5 } }, before);
  map.addLayer({ id: 'go-man-head', type: 'symbol', source: 'go-route', filter: T('head'), layout: { 'icon-image': 'i-turn', 'icon-rotate': ['get', 'b'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true } }, before);
  map.addLayer({ id: 'go-along', type: 'symbol', source: 'go-along', layout: { 'icon-image': 'i-ring', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'text-field': ['step', ['zoom'], '', 12.5, ['get', 'lbl']], 'text-size': 12, 'text-offset': [0, 1.5], 'text-anchor': 'top', 'text-optional': true, 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#000', 'text-halo-color': '#ffe14d', 'text-halo-width': 2 } });
  map.addLayer({ id: 'go-dest', type: 'symbol', source: 'go-route', filter: T('dest'), layout: { 'icon-image': 'i-dest', 'icon-anchor': 'bottom', 'icon-allow-overlap': true } });
  map.on('click', 'go-along', (e) => { const p = e.features[0].properties, a = G.along.find((x) => x.id === p.id); if (a) alongPop(a); });
});

// ---- 目的地 ----
// opt：{ tag, skipPreview, noRecent, onArrive, onEnd }（穴位導航的「開車到下車點」也用這一套）
function setDest(d, opt = {}) {
  X.closePanel();
  if (!opt.noRecent) { const rec = store.get('goRecent', []).filter((x) => dist(x, d) > 30); rec.unshift({ name: d.name, lat: d.lat, lon: d.lon }); store.set('goRecent', rec.slice(0, 8)); }
  G.dest = d; G.opt = opt; G.back = null; G.on = true; G.nav = false; G.route = null; G.said = {}; G.alerted = {}; G.fail = 0; G.arrived = false; G.last = 0; G.here = 0; G.along = [];
  document.body.classList.add('goOn'); $('#goResume').classList.add('hidden');
  // 導航時地形攤平（像 Google 地圖），山路才不會被山擋住；結束後還原立體
  if (map.getTerrain()) { G.terrain = map.getTerrain(); map.setTerrain(null); }
  FL()?.start();
  if (opt.skipPreview) startNav(); else showPrev();
  draw(); if (FL()?.me) getRoute(G.nav ? 'start' : 'preview'); else if (!G.nav) $('#gpInfo').textContent = '定位中…';
}
function showPrev() {
  G.nav = false; $('#goPrev').classList.remove('hidden'); $('#goTop').classList.add('hidden'); $('#goBar').classList.add('hidden');
  $('#gpName').textContent = G.dest.name; $('#gpInfo').textContent = '規劃路線中…'; $('#gpAlong').textContent = '';
}
function startNav() {
  G.nav = true; $('#goPrev').classList.add('hidden'); $('#goTop').classList.remove('hidden'); $('#goBar').classList.remove('hidden'); $('#goAlongList').classList.add('hidden');
  document.body.classList.add('goNav');
  FL()?.setSnap(snap); FL()?.set('heading', true); FL()?.setPitch(48); FL()?.setZoom(16.5, true);
  if (G.route) { const n = G.along.filter((a) => a.kind !== 'xia' && a.kind !== 'kou').length; F().sayNav(`開始導航，全程 ${F().spokenD(G.route.total)}，大約 ${Math.max(1, Math.round(G.route.dur / 60))} 分鐘。${n ? '沿途有 ' + n + ' 處穴場。' : ''}`); step(); }
  else if (G.fail) showFail();
  else { $('#goArrow').textContent = '…'; $('#goDist').textContent = ''; $('#goMain').textContent = '規劃路線中…'; }
}
$('#gpStart').onclick = startNav;
$('#gpX').onclick = () => end();
$('#gpGoogle').onclick = () => openGoogle();
function end(silent) {
  const cb = G.opt.onEnd; G.on = false; G.nav = false; G.dest = null; G.back = null; G.route = null; G.along = []; G.opt = {};
  draw(); ['#goPrev', '#goTop', '#goBar', '#goAlert'].forEach((q) => $(q).classList.add('hidden'));
  document.body.classList.remove('goOn', 'goNav');
  try { speechSynthesis.cancel(); } catch {}
  FL()?.setSnap(null); if (G.terrain) { try { map.setTerrain(G.terrain); } catch {} G.terrain = null; }
  if (!silent) { FL()?.set('heading', true); FL()?.setPitch(0); }
  if (!silent && cb) cb();
}
$('#goEnd').onclick = () => end();

// ---- 路線 ----
const P = (c) => ({ lat: c[1], lon: c[0] });
function pointAt(R, a) { // 沿線距離 → 座標
  a = Math.max(0, Math.min(R.total, a)); let lo = 0, hi = R.cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (R.cum[m] <= a) lo = m; else hi = m; }
  const A = R.line[lo], B = R.line[hi] || A, seg = R.cum[hi] - R.cum[lo], t = seg ? (a - R.cum[lo]) / seg : 0;
  return { lon: A[0] + (B[0] - A[0]) * t, lat: A[1] + (B[1] - A[1]) * t, k: lo };
}
function slice(R, a0, a1) {
  const p0 = pointAt(R, a0), p1 = pointAt(R, a1), cs = [[p0.lon, p0.lat]];
  for (let k = p0.k + 1; k <= p1.k; k++) cs.push(R.line[k]);
  cs.push([p1.lon, p1.lat]); return cs;
}
// 給 follow.js：藍箭頭貼在路線上（偏離超過容許值就照 GPS 原位）
function snap(me) {
  if (!G.route || !G.nav) return null;
  const loc = F().locate(G.route, me), tol = Math.max(35, (me.acc || 0) * 1.2);
  if (loc.off > tol) return null;
  const a = Math.max(loc.along, G.here - 30), p = pointAt(G.route, a), q = pointAt(G.route, a + 35);
  return { lat: p.lat, lon: p.lon, brg: dist(p, q) > 3 ? bearing(p, q) : null };
}
function draw() {
  const f = [], R = G.route, me = FL()?.me;
  if (R) {
    const a = G.nav ? G.here : 0;
    if (a > 1) f.push({ type: 'Feature', properties: { t: 'done' }, geometry: { type: 'LineString', coordinates: slice(R, 0, a) } });
    f.push({ type: 'Feature', properties: { t: 'route' }, geometry: { type: 'LineString', coordinates: a > 1 ? slice(R, a, R.total) : R.line } });
    if (G.nav && G.manAt != null && G.manAt < R.total - 5) {
      const cs = slice(R, Math.max(a, G.manAt - 30), G.manAt + 22), e = cs[cs.length - 1], b = cs[Math.max(0, cs.length - 2)];
      f.push({ type: 'Feature', properties: { t: 'man' }, geometry: { type: 'LineString', coordinates: cs } });
      f.push({ type: 'Feature', properties: { t: 'head', b: bearing(P(b), P(e)) }, geometry: { type: 'Point', coordinates: e } });
    }
    const last = R.line[R.line.length - 1];
    if (G.dest && dist(P(last), G.dest) > 25) f.push({ type: 'Feature', properties: { t: 'straight' }, geometry: { type: 'LineString', coordinates: [last, [G.dest.lon, G.dest.lat]] } });
  } else if (G.dest && me && G.fail) f.push({ type: 'Feature', properties: { t: 'straight' }, geometry: { type: 'LineString', coordinates: [[me.lon, me.lat], [G.dest.lon, G.dest.lat]] } });
  if (G.dest) f.push({ type: 'Feature', properties: { t: 'dest' }, geometry: { type: 'Point', coordinates: [G.dest.lon, G.dest.lat] } });
  map.getSource('go-route')?.setData({ type: 'FeatureCollection', features: f });
  map.getSource('go-along')?.setData({ type: 'FeatureCollection', features: G.along.filter((x) => x.along > G.here - 100).map((x) => ({ type: 'Feature', properties: { lbl: x.lbl, id: x.id }, geometry: { type: 'Point', coordinates: [x.lon, x.lat] } })) });
}
function showFail() {
  const me = FL()?.me; $('#goArrow').textContent = '⚠'; $('#goDist').textContent = me ? fmtD(dist(me, G.dest)) : ''; $('#goMain').textContent = '取不到道路路線，先照虛線直線方向'; $('#goThen').classList.add('hidden'); $('#goEta').textContent = ''; $('#goRest').textContent = '有網路後自動再試'; $('#goAlongBtn').textContent = '沿途'; draw();
}
async function getRoute(why) {
  const me = FL()?.me; if (!me || G.busy || !G.dest) return;
  G.busy = true; G.last = Date.now();
  const r = await F().fetchRoute(me, G.dest, G.mode); G.busy = false;
  if (!G.on) return;
  if (!r) {
    G.fail++; draw();
    const d = fmtD(dist(me, G.dest));
    if (G.nav) showFail();
    else { $('#gpInfo').textContent = `取不到道路路線（沒網路或路線服務忙），先畫直線 ${d}`; fitAll(); }
    return;
  }
  G.fail = 0; G.route = F().prepRoute(r); G.said = {}; G.off = 0; G.here = 0; G.manAt = null;
  alongSites(); draw();
  if (!G.nav) {
    $('#gpInfo').textContent = `${fmtT(G.route.dur)}・${fmtD(G.route.total)}`;
    $('#gpAlong').textContent = alongSum(0) ? '沿途 1 公里內：' + alongSum(0) : '沿途 1 公里內沒有穴場';
    fitAll();
  } else {
    if (why === 'reroute') F().sayNav('已重新規劃路線。');
    else if (why === 'start') { const n = G.along.filter((a) => a.kind !== 'xia' && a.kind !== 'kou').length; F().sayNav(`開始導航，全程 ${F().spokenD(G.route.total)}。${n ? '沿途有 ' + n + ' 處穴場。' : ''}`); }
    step();
  }
}
function fitAll() {
  const me = FL()?.me, cs = G.route ? G.route.line.slice() : []; if (me) cs.push([me.lon, me.lat]); if (G.dest) cs.push([G.dest.lon, G.dest.lat]);
  if (cs.length < 2) return;
  FL()?.pause(); const b = cs.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(cs[0], cs[0]));
  const bot = G.nav ? ($('#goBar').offsetHeight || 60) + 20 : ($('#goPrev').offsetHeight || 200) + 20, top = G.nav ? ($('#goTop').offsetHeight || 70) + 20 : 40;
  map.stop(); map.jumpTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
  map.fitBounds(b, { padding: { top, bottom: bot, left: 30, right: 66 }, duration: 600, maxZoom: 16 });
}

// ---- 沿途：穴場、平洋龍穴、過峽、水口、踏勘點（路線兩側 1 km 內）----
function alongSites() {
  const R = G.route, out = [];
  const side = (loc, p) => { const a = R.line[loc.k], b = R.line[loc.k + 1] || a; const cr = (b[0] - a[0]) * (p.lat - a[1]) - (b[1] - a[1]) * (p.lon - a[0]); return cr > 0 ? '左' : '右'; };
  const box = R.line.reduce((b, c) => [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[0]), Math.max(b[3], c[1])], [999, 999, -999, -999]);
  const near = (p) => p.lon > box[0] - 0.012 && p.lon < box[2] + 0.012 && p.lat > box[1] - 0.012 && p.lat < box[3] + 0.012;
  S.sites.forEach((s, i) => {
    if (!isFinite(s.lat) || !near(s) || s.type === '觀察點' || /觀測點|觀察點/.test(s.name || '')) return;
    const loc = F().locate(R, s); if (loc.off > 1000) return;
    const star = /^踏勘/.test(String(s['名次'] || '')), kou = s.type === '水口' || s['類別'] === '水口', py = /平洋/.test(s['類別'] || s.type || '');
    const kind = kou ? 'kou' : star ? 'star' : py ? 'py' : 'site';
    const good = !kou && (star || s.src === 'user' || s['兩路交會'] == null || s['兩路交會'] === '' || /^是/.test(s['兩路交會']));
    const nm = String(s.name || '').replace(/^#\S+\s*/, '');
    out.push({ id: 's' + i, kind, i, lat: s.lat, lon: s.lon, along: loc.along, off: loc.off, side: side(loc, s), good, lbl: star ? '★' + nm : kind === 'kou' ? '水口 ' + nm : (py ? '平洋 #' : '#') + s['名次'], desc: [s['類別'], s['幹枝'], s['分數'] && s['分數'] + ' 分'].filter(Boolean).join('・') });
  });
  for (const f of S.dragons || []) {
    const r = f.properties.r; if (f.geometry.type !== 'Point' || (r !== 'xia' && r !== 'kou')) continue;
    const c = f.geometry.coordinates, p = { lat: c[1], lon: c[0] }; if (!near(p)) continue;
    const loc = F().locate(R, p); if (loc.off > 1000 || out.some((o) => dist(o, p) < 60)) continue;
    out.push({ id: 'd' + r + f.properties.site + '_' + c[0].toFixed(5), kind: r, lat: p.lat, lon: p.lon, along: loc.along, off: loc.off, side: side(loc, p), good: false, lbl: (r === 'xia' ? '過峽' : '水口') + ' #' + f.properties.site, desc: f.properties.label || '' });
  }
  G.along = out.sort((a, b) => a.along - b.along);
  renderAlong(0);
}
function alongSum(here) {
  const ah = G.along.filter((a) => a.along > here - 50), n = (k) => ah.filter((a) => a.kind === k).length;
  return [['site', '穴'], ['py', '平洋'], ['star', '★'], ['xia', '峽'], ['kou', '水口']].filter(([k]) => n(k)).map(([k, t]) => t + ' ' + n(k)).join('・');
}
function renderAlong(here) {
  const ah = G.along.filter((a) => a.along > here - 50), sum = alongSum(here);
  $('#goAlongBtn').textContent = sum ? '沿途 ' + sum : '沿途 無';
  $('#goAlongBtn').classList.toggle('dim', !sum);
  if ($('#goAlongList').classList.contains('hidden') && here) return; // 收著就不重畫
  $('#goAlongList').innerHTML = ah.length ? ah.map((a) => `<div class="gaRow" data-id="${a.id}"><i class="k-${a.kind}"></i><span><b>${esc(a.lbl)}</b> <small>${KIND[a.kind]}${a.desc ? '・' + esc(a.desc) : ''}</small><br><small>${fmtD(Math.max(0, a.along - here))} 後・路${a.side}側 ${fmtD(a.off)}</small></span><button class="small">去</button></div>`).join('') : '<p class="note">路線兩側 1 公里內沒有穴場、過峽、水口。</p>';
}
$('#goAlongBtn').onclick = () => { const l = $('#goAlongList'); l.classList.toggle('hidden'); if (!l.classList.contains('hidden')) { $('#goAlert').classList.add('hidden'); renderAlong(G.here || 0.001); } };
$('#goAlongList').onclick = (e) => {
  const row = e.target.closest('.gaRow'); if (!row) return; const a = G.along.find((x) => x.id === row.dataset.id); if (!a) return;
  $('#goAlongList').classList.add('hidden');
  if (e.target.tagName === 'BUTTON') detourTo(a);
  else { FL()?.pause(); map.easeTo({ center: [a.lon, a.lat], zoom: 15.5, duration: 600 }); alongPop(a); }
};
function alongPop(a) {
  const pop = new maplibregl.Popup({ maxWidth: '250px', offset: 14 }).setLngLat([a.lon, a.lat]).setHTML(`<b>${esc(a.lbl)}</b> <small>${KIND[a.kind]}</small><br><small>${esc(a.desc)}</small><br><small>${fmtD(Math.max(0, a.along - G.here))} 後・路${a.side}側 ${fmtD(a.off)}</small><div class="btns"><button class="small on" data-a="go">${G.nav ? '繞過去，再回原路線' : '先去這裡'}</button>${a.i != null ? '<button class="small" data-a="see">詳細</button>' : ''}</div>`).addTo(map);
  pop.getElement().onclick = (e) => { const b = e.target.closest('button'); if (!b) return; pop.remove(); if (b.dataset.a === 'go') detourTo(a); else { FL()?.pause(); X.goSite(a.i); } };
}
function detourTo(a) { detour({ name: `${KIND[a.kind]} ${a.lbl}`, lat: a.lat, lon: a.lon }); }
// 繞道：先去沿途的點，到了按「回原路線」
function detour(d) {
  if (!G.on) { setDest(d); return; }
  if (!G.back) G.back = G.dest;
  G.dest = d; G.route = null; G.arrived = false; G.said = {}; G.last = 0; G.here = 0; $('#goResume').classList.add('hidden');
  if (!G.nav) startNav(); else { $('#goArrow').textContent = '…'; $('#goDist').textContent = ''; $('#goMain').textContent = '規劃到 ' + d.name + '…'; }
  FL()?.set('heading', true); getRoute('reroute');
  toast(`先繞去 ${d.name}，到了按「回原路線」`);
}
$('#goResume').onclick = () => { if (!G.back) return; G.dest = G.back; G.back = null; G.route = null; G.arrived = false; G.said = {}; G.last = 0; G.here = 0; $('#goResume').classList.add('hidden'); $('#goArrow').textContent = '…'; $('#goDist').textContent = ''; $('#goMain').textContent = '回原路線…'; FL()?.set('heading', true); getRoute('reroute'); };
$('#goOv').onclick = () => { if (G.route || G.fail) fitAll(); };

// ---- 每次定位：逐段指示、偏離重算、自動縮放、沿途提醒 ----
window.Follow?.onPos(() => { if (G.on) step(); });
const TURNZ = { driving: [15.2, 16, 16.8, 17.4], 'two-wheeler': [15.6, 16.3, 17, 17.5], bicycling: [16.5, 17, 17.3, 17.6], walking: [17.3, 17.5, 17.8, 18] };
function step() {
  const me = FL()?.me; if (!G.on || !me) return;
  if (!G.route) { if (!G.busy && Date.now() - G.last > (G.fail ? 20000 : 0)) getRoute(G.nav ? 'start' : 'preview'); else if (G.fail && G.nav) showFail(); else if (G.fail) draw(); return; }
  if (!G.nav || G.arrived) return;
  const R = G.route, loc = F().locate(R, me), tol = Math.max(40, (me.acc || 0) * 1.5);
  // 偏離：連續 2 次超過容許值、且距上次規劃 >6 秒 → 重算
  if (loc.off > tol) { G.off++; if (G.off >= 2 && Date.now() - G.last > 6000) { $('#goDist').textContent = ''; $('#goMain').textContent = '重新規劃路線中…'; getRoute('reroute'); return; } } else { G.off = 0; G.here = Math.max(G.here - 30, loc.along); }
  const rest = Math.max(0, R.total - G.here), dDest = dist(me, G.dest);
  if (dDest < 35 || (rest < 25 && loc.off < tol)) return arrive(dDest);
  let i = 0; while (i + 1 < R.steps.length && R.stepAt[i + 1] <= G.here + 5) i++;
  const nx = R.steps[i + 1], dNext = nx ? R.stepAt[i + 1] - G.here : rest, n2 = R.steps[i + 2];
  G.manAt = nx && nx.maneuver?.type !== 'arrive' ? R.stepAt[i + 1] : null;
  const m = nx?.maneuver || { type: 'arrive' };
  $('#goArrow').textContent = m.type === 'arrive' ? '🏁' : /roundabout|rotary/.test(m.type) ? '⟳' : F().ARW[m.modifier] || '↑';
  const txt = (s, k) => F().instr(s, k).replace('抵達下車點', '抵達' + (G.opt.tag === 'park' ? '下車點' : '目的地'));
  $('#goDist').textContent = loc.off > tol ? '偏離路線' : fmtD(Math.max(0, dNext));
  $('#goMain').textContent = nx ? txt(nx, i + 1) : '抵達目的地';
  const thenOn = !!(nx && n2 && R.stepAt[i + 2] - R.stepAt[i + 1] < 150 && n2.maneuver?.type !== 'arrive');
  $('#goThen').classList.toggle('hidden', !thenOn); if (thenOn) $('#goThen').textContent = '然後 ' + (F().ARW[n2.maneuver.modifier] || '↑');
  const sec = R.dur * (rest / (R.total || 1));
  $('#goEta').textContent = fmtT(sec); $('#goRest').textContent = `${fmtD(rest)}・${hhmm(new Date(Date.now() + sec * 1000))} 抵達`;
  // 自動縮放：快 → 看遠；接近轉彎 → 拉近
  const spd = me.spd ?? 0, Z = TURNZ[G.mode] || TURNZ.driving;
  FL()?.setZoom(dNext < 200 && nx ? Z[3] : spd > 22 ? Z[0] : spd > 12 ? Z[1] : Z[2]);
  // 語音
  const TH = { driving: [800, 250, 50], 'two-wheeler': [600, 200, 40], bicycling: [300, 100, 25], walking: [120, 30] }[G.mode] || [500, 150, 40];
  if (nx) for (const th of TH) { const k = (i + 1) + '-' + th; if (dNext <= th && !G.said[k]) { for (const t2 of TH) if (t2 >= th) G.said[(i + 1) + '-' + t2] = 1; const tx = txt(nx, i + 1) + (thenOn ? '，接著' + txt(n2, i + 2) : ''); F().sayNav(th === TH[TH.length - 1] ? tx : `${F().spokenD(dNext)}後，${tx}`); break; } }
  renderAlong(G.here || 0.001); draw();
  // 沿途提醒：只提醒前方 1 km 內「兩路交會的穴場、平洋龍穴、你的踏勘點」；一聲短音＋底部一行，不講長語音
  if (!$('#goAlert').classList.contains('hidden') && G.alertA) { const a = G.alertA, d = a.along - G.here; if (d < -30) $('#goAlert').classList.add('hidden'); else $('#goAlertTxt').innerHTML = `<i class="k-${a.kind}"></i><b>${d > 0 ? fmtD(d) + '</b> 後' : '就在</b>'} 路${a.side}側 ${fmtD(a.off)} <b>${esc(a.lbl)}</b>`; }
  if (G.cfgAlert && $('#goAlert').classList.contains('hidden')) {
    const a = G.along.find((x) => x.good && !G.alerted[x.id] && x.along - G.here > 0 && x.along - G.here <= 1000);
    if (a) { G.alerted[a.id] = 1; G.alertA = a; $('#goAlertTxt').innerHTML = `<i class="k-${a.kind}"></i><b>${fmtD(a.along - G.here)}</b> 後 路${a.side}側 ${fmtD(a.off)} <b>${esc(a.lbl)}</b>`; $('#goAlert').classList.remove('hidden'); beep();
      // 口語講一句（附近 300 m 內有轉彎就不講，免得蓋掉轉彎指示）
      if (a.i != null && window.Near && dNext > 300) { const D = window.Near.describe(S.sites[a.i]); const sd = a.along - G.here; setTimeout(() => F().sayNav(`前方大約 ${sd >= 1000 ? (sd / 1000).toFixed(1) + ' 公里' : Math.round(sd / 50) * 50 + ' 公尺'}，路的${a.side}手邊，有${D.typ}${D.where ? '，在' + D.where : ''}。要去看，按底下的「去」。`), 500); } clearTimeout(G.alertT); G.alertT = setTimeout(() => $('#goAlert').classList.add('hidden'), 90000); }
  }
}
function arrive(d) {
  G.arrived = true; G.manAt = null; draw();
  const cb = G.opt.onArrive; if (cb && !G.back) { cb(); return; }
  $('#goArrow').textContent = '🏁'; $('#goDist').textContent = '已到達'; $('#goThen').classList.add('hidden');
  $('#goMain').textContent = d > 35 ? `路走到底，目標還有直線 ${fmtD(d)}` : G.dest.name;
  $('#goEta').textContent = ''; $('#goRest').textContent = G.back ? '看完按「回原路線」' : '';
  $('#goResume').classList.toggle('hidden', !G.back);
  F().sayNav(d > 35 ? `已到路的盡頭，目標在 ${F().spokenD(d)} 外` : '已到達' + (G.back ? '，看完按回原路線' : '目的地'));
}
function beep() { try { const ac = beep.ac || (beep.ac = new (window.AudioContext || window.webkitAudioContext)()); const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(0.0001, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.35); o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.4); navigator.vibrate?.(80); } catch {} }
$('#goAlertX').onclick = () => $('#goAlert').classList.add('hidden');
$('#goAlertGo').onclick = () => { $('#goAlert').classList.add('hidden'); if (G.alertA) detourTo(G.alertA); };
function openGoogle() {
  if (!G.dest) return; const u = new URL('https://www.google.com/maps/dir/'); u.searchParams.set('api', '1');
  const me = FL()?.me; if (me) u.searchParams.set('origin', me.lat.toFixed(6) + ',' + me.lon.toFixed(6));
  u.searchParams.set('destination', G.dest.lat.toFixed(6) + ',' + G.dest.lon.toFixed(6)); u.searchParams.set('travelmode', G.mode);
  if (window.XLNative) window.XLNative.openExternal(u.toString()); else window.open(u.toString(), '_blank');
}
window.Go = { setDest, end, active: (tag) => G.on && (tag == null || G.opt.tag === tag), get state() { return G; } };
}
