// 看山（PeakView 式）：手機放平＝地圖上一個黃色扇形，表示手機頭指的方向，扇形裡的山會標名字；手機舉起來＝相機畫面上直接標山名。
// 方向有做平滑，手不穩時不會晃。點任一山頭可拉線、讀方位距離仰角。
// 山名：OpenStreetMap 山峰（ODbL，經 Overture Maps）；另加匯入資料裡的太祖、少祖、父母山、過峽。
{
'use strict';
const X = window.XL, { map, S, dist, bearing, esc, toast, norm } = X;
const $ = (q) => document.querySelector(q), D = Math.PI / 180, R_E = 6371000;
const P = { on: false, list: null, hdg: null, raw: null, lock: false, tgt: null, last: 0, lastH: null, losCache: new Map(), hits: [], ar: false, camOK: false, stream: null, cam: { head: null, pitch: 0 }, fov: +(X.store.get('pkFov', 0)) || 0, z0: null };
const MAXD = 30000, HALF = 22; // 地圖扇形：30 km、左右 ±22°（約等於手機相機看得到的寬度）
const shanOf = (az) => Luopan.read(norm(az - X.declUsed())).di;
const angDiff = (a, b) => ((a - b + 540) % 360) - 180;
const fmtD = (m) => (m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 1 : 2) + ' km' : Math.round(m) + ' m');

const btn = document.createElement('button'); btn.id = 'pkBtn'; btn.textContent = '⛰'; btn.setAttribute('aria-label', '山名視線');
const info = document.createElement('div'); info.id = 'pkInfo'; info.className = 'hidden';
info.innerHTML = '<div id="pkHead"></div><div id="pkList"></div><div class="btns"><button id="pkCam" class="small">📷 舉起來看山</button><button id="pkLock" class="small">鎖定方向</button><button id="pkOff" class="small">關閉</button></div>';
// 相機看山畫面
const ar = document.createElement('section'); ar.id = 'pkAR'; ar.className = 'hidden';
ar.innerHTML = '<video id="pkVid" autoplay playsinline muted></video><canvas id="pkCv"></canvas><div id="pkArTop"></div><div id="pkArInfo"></div><div class="pkArBtns"><button id="pkFovM" class="small">視角−</button><button id="pkFovP" class="small">視角＋</button><button id="pkArX" class="small">回地圖</button></div>';
document.body.append(btn, info, ar);

async function load() {
  if (P.list) return P.list;
  try { const j = await (await fetch('peaks.json')).json(); P.list = j.peaks.map(([n, lon, lat, z]) => ({ n, lon, lat, z, k: 'peak' })); } catch { P.list = []; toast('山名資料載入失敗（離線時要先上線開過一次）'); }
  return P.list;
}
// 匯入資料裡的龍脈節點也當目標
function dragonTargets() {
  const out = [];
  for (const f of S.dragons || []) {
    const r = f.properties.r; if (f.geometry.type !== 'Point' || !['taizu', 'shaozu', 'fumu', 'xia'].includes(r)) continue;
    const c = f.geometry.coordinates; out.push({ n: `#${f.properties.site} ${f.properties.label}`, lon: c[0], lat: c[1], z: +f.properties.z || null, k: r });
  }
  return out;
}
const origin = () => window.Follow?.me || (S.me ? S.me : null);

map.on('load', () => {
  map.addSource('pk', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addSource('pk-sight', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'pk-wedge', type: 'fill', source: 'pk-sight', filter: ['==', ['get', 't'], 'wedge'], paint: { 'fill-color': '#ffd54a', 'fill-opacity': 0.13 } });
  map.addLayer({ id: 'pk-line-case', type: 'line', source: 'pk-sight', filter: ['in', ['get', 't'], ['literal', ['sight', 'tgt']]], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#000', 'line-width': 5, 'line-opacity': 0.5 } });
  map.addLayer({ id: 'pk-line', type: 'line', source: 'pk-sight', filter: ['in', ['get', 't'], ['literal', ['sight', 'tgt']]], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['match', ['get', 't'], 'tgt', '#00e5ff', '#ffd54a'], 'line-width': 2.4 } });
  map.addLayer({ id: 'pk-all', type: 'symbol', source: 'pk', minzoom: 9.5, filter: ['!=', ['get', 'hit'], true],
    layout: { 'icon-image': ['match', ['get', 'k'], 'taizu', 'i-taizu', 'shaozu', 'i-shaozu', 'fumu', 'i-fumu', 'xia', 'i-xia', 'i-peak'], 'icon-size': 0.8, 'icon-allow-overlap': false, 'text-field': ['get', 'n'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true, 'text-font': ['Noto Sans Regular'], 'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'z'], 0]] },
    paint: { 'text-color': '#1a1512', 'text-halo-color': '#fff', 'text-halo-width': 1.6 } });
  map.addLayer({ id: 'pk-hit', type: 'symbol', source: 'pk', filter: ['==', ['get', 'hit'], true],
    layout: { 'icon-image': 'i-peak-hit', 'icon-allow-overlap': true, 'text-allow-overlap': true, 'text-field': ['get', 'lbl'], 'text-size': 13.5, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-font': ['Noto Sans Regular'] },
    paint: { 'text-color': ['case', ['get', 'vis'], '#000', '#666'], 'text-halo-color': ['case', ['get', 'vis'], '#ffd54a', '#eee'], 'text-halo-width': 2.2 } });
  for (const id of ['pk-wedge', 'pk-line-case', 'pk-line', 'pk-all', 'pk-hit']) map.setLayoutProperty(id, 'visibility', 'none');
  for (const id of ['pk-all', 'pk-hit']) map.on('click', id, (e) => { const p = e.features[0].properties; pickTarget({ n: p.n, lon: +p.lon, lat: +p.lat, z: p.z === '' || p.z == null ? null : +p.z, k: p.k }); });
});

async function setOn(on) {
  if (!map.getLayer('pk-all')) { toast('地圖載入中，請稍候再按'); return; }
  P.on = on; btn.classList.toggle('on', on); info.classList.toggle('hidden', !on);
  for (const id of ['pk-wedge', 'pk-line-case', 'pk-line', 'pk-all', 'pk-hit']) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  if (!on) { window.Follow?.setMinZoom(null); arOff(true); return; }
  await load(); window.Follow?.start(); const ok = await window.Follow?.askCompass();
  if (!ok) toast('要允許方位感測，視線才會跟著手機轉');
  window.Follow?.setMinZoom(10); if (window.Follow && window.Follow.mode !== 'heading') window.Follow.set('heading', true); // 手機朝向＝畫面上方，視線往上拉
  window.Follow?.setZoom(11.5, true); window.Follow?.setPitch(0);
  toast('手機放平，頭朝要看的山；舉起手機可用相機看山名');
  refresh(true);
}
btn.onclick = () => setOn(!P.on);
$('#pkOff').onclick = () => setOn(false);
$('#pkLock').onclick = () => { P.lock = !P.lock; $('#pkLock').classList.toggle('on', P.lock); $('#pkLock').textContent = P.lock ? '已鎖定（再按解除）' : '鎖定方向'; };
map.on('click', (e) => { if (P.on && P.tgt && !map.queryRenderedFeatures(e.point, { layers: ['pk-all', 'pk-hit'] }).length) { P.tgt = null; refresh(true); } });
// 方向平滑：連續羅盤讀數做圓形平均（約 0.5 秒），變動不到 1.5° 不重畫 → 不會晃來晃去
window.Follow?.onCompass((h) => { if (!P.on || P.lock || P.ar) return; P.hdg = P.hdg == null ? h : norm(P.hdg + angDiff(h, P.hdg) * 0.12); if (P.lastH == null || Math.abs(angDiff(P.hdg, P.lastH)) >= 1.5) refresh(false); });
window.Follow?.onPos(() => { if (P.on) refresh(true); });
map.on('moveend', () => { if (P.on && !origin()) refresh(true); });

function dest(o, az, d) { // 球面推算終點
  const dr = d / R_E, la1 = o.lat * D, lo1 = o.lon * D, b = az * D;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(dr) + Math.cos(la1) * Math.sin(dr) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(dr) * Math.cos(la1), Math.cos(dr) - Math.sin(la1) * Math.sin(la2));
  return [lo2 / D, la2 / D];
}
const elevAngle = (dz, d) => Math.atan2(dz - (d * d) / (2 * R_E) * 0.87, d) / D; // 含地球曲率與大氣折射

function refresh(force) {
  if (!P.on || !P.list) return;
  const now = Date.now(); if (!force && now - P.last < 200) return; P.last = now;
  const o0 = origin(), o = o0 || { lat: map.getCenter().lat, lon: map.getCenter().lng };
  const hdg = P.hdg;
  const all = P.list.concat(dragonTargets());
  const near = all.filter((p) => Math.abs(p.lat - o.lat) < 0.3 && Math.abs(p.lon - o.lon) < 0.33).map((p) => ({ ...p, d: dist(o, p), az: bearing(o, p) })).filter((p) => p.d < MAXD && p.d > 30);
  let hits = [];
  if (hdg != null) { P.lastH = hdg; hits = near.filter((p) => Math.abs(angDiff(p.az, hdg)) <= HALF).sort((a, b) => ((b.z || 0) / Math.max(b.d, 500)) - ((a.z || 0) / Math.max(a.d, 500))).slice(0, 10); }
  P.hits = hits;
  const feats = near.map((p) => { const h = hits.includes(p); const key = p.n + p.lon; const c = P.losCache.get(key);
    return { type: 'Feature', properties: { n: p.n, k: p.k, z: p.z, lon: p.lon, lat: p.lat, hit: h, vis: c ? c.vis : true, lbl: `${p.n}${p.z ? ' ' + p.z + ' m' : ''}\n${fmtD(p.d)}${c ? (c.vis ? '' : '（可能被擋）') : ''}` }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }; });
  map.getSource('pk')?.setData({ type: 'FeatureCollection', features: feats });
  const sf = [];
  if (hdg != null) {
    const L = dest(o, hdg - HALF, MAXD), Rr = dest(o, hdg + HALF, MAXD);
    sf.push({ type: 'Feature', properties: { t: 'sight' }, geometry: { type: 'MultiLineString', coordinates: [[[o.lon, o.lat], L], [[o.lon, o.lat], Rr]] } });
    const ring = [[o.lon, o.lat]]; for (let a = -HALF; a <= HALF; a += 2) ring.push(dest(o, hdg + a, MAXD)); ring.push([o.lon, o.lat]);
    sf.push({ type: 'Feature', properties: { t: 'wedge' }, geometry: { type: 'Polygon', coordinates: [ring] } });
  }
  if (P.tgt) sf.push({ type: 'Feature', properties: { t: 'tgt' }, geometry: { type: 'LineString', coordinates: [[o.lon, o.lat], [P.tgt.lon, P.tgt.lat]] } });
  map.getSource('pk-sight')?.setData({ type: 'FeatureCollection', features: sf });
  // 文字
  $('#pkHead').innerHTML = hdg == null ? '等待手機方位…（手機放平、遠離鐵器、畫 8 字校正）' : `手機頭朝 <b>${hdg.toFixed(0)}°</b>（${esc(shanOf(hdg))}山）｜<small>黃色扇形＝你面對的方向，扇形裡的山標出名字</small>${o0 ? '' : '｜<small>沒有 GPS，用畫面中心</small>'}`;
  $('#pkList').innerHTML = hits.length ? hits.slice(0, 3).map((p) => { const c = P.losCache.get(p.n + p.lon); return `<div class="pkRow" data-n="${esc(p.n)}"><b>${esc(p.n)}</b> ${p.z ? p.z + ' m' : ''}　${fmtD(p.d)}　${c ? `仰角 ${c.el.toFixed(1)}°　${c.vis ? '看得到' : '<i>可能被擋</i>'}` : '計算中…'}</div>`; }).join('') : (hdg == null ? '' : '<div class="note">面對的方向 30 km 內沒有已知山名</div>');
  $('#pkList').onclick = (e) => { const r = e.target.closest('.pkRow'); if (!r) return; const p = hits.find((x) => x.n === r.dataset.n); if (p) pickTarget(p); };
  // 可見性（背景算，算完再刷新）
  for (const p of hits.slice(0, 8)) { const key = p.n + p.lon; if (!P.losCache.has(key)) { P.losCache.set(key, null); los(o, p).then((c) => { P.losCache.set(key, c); if (P.losCache.size > 400) P.losCache.delete(P.losCache.keys().next().value); refresh(true); }); } }
}

// ---- 視線遮擋：讀 terrarium z12 圖磚 ----
const tiles = new Map();
function tile(z, x, y) {
  const k = z + '/' + x + '/' + y;
  if (!tiles.has(k)) tiles.set(k, new Promise((ok) => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); ok(g.getImageData(0, 0, 256, 256).data); }; im.onerror = () => ok(null); im.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`; }));
  return tiles.get(k);
}
async function elev(lon, lat, z = 12) {
  const n = 2 ** z, xf = ((lon + 180) / 360) * n, yf = ((1 - Math.log(Math.tan(lat * D) + 1 / Math.cos(lat * D)) / Math.PI) / 2) * n;
  const d = await tile(z, Math.floor(xf), Math.floor(yf)); if (!d) return null;
  const i = (Math.min(255, Math.floor((yf % 1) * 256)) * 256 + Math.min(255, Math.floor((xf % 1) * 256))) * 4;
  return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
}
async function los(o, p) {
  const z0 = (await elev(o.lon, o.lat, 13)) ?? 0, eye = z0 + 1.6;
  const zt = p.z != null ? p.z : (await elev(p.lon, p.lat, 13)) ?? 0, d = dist(o, p), az = bearing(o, p);
  const el = elevAngle(zt - eye, d); let vis = true;
  const step = Math.max(90, d / 160);
  for (let s = Math.max(250, step); s < d - 150; s += step) { /* 身邊 250 m 內的路塹、邊坡不算（30 m 地形誤差大） */ const [lo, la] = dest(o, az, s); const zz = await elev(lo, la); if (zz != null && elevAngle(zz - eye, s) > el + 0.3) { vis = false; break; } }
  return { el, vis };
}
async function pickTarget(p) {
  const o = origin() || { lat: map.getCenter().lat, lon: map.getCenter().lng };
  P.tgt = p; refresh(true);
  const d = dist(o, p), az = bearing(o, p), c = await los(o, p), z0 = await elev(o.lon, o.lat, 13);
  const mag = norm(az - (+S.decl));
  new maplibregl.Popup({ maxWidth: '270px' }).setLngLat([p.lon, p.lat]).setHTML(`<b>${esc(p.n)}</b>${p.z ? ' ' + p.z + ' m' : ''}<br>方位：真北 ${az.toFixed(1)}°｜磁北 ${mag.toFixed(1)}°<br>二十四山：${esc(shanOf(az))}<br>距離：${fmtD(d)}${z0 != null && p.z ? `<br>高差：${p.z - Math.round(z0) > 0 ? '+' : ''}${p.z - Math.round(z0)} m` : ''}<br>仰角：${c.el.toFixed(1)}°<br>${c.vis ? '從這裡看得到' : '可能被前面的山擋住（依 30 m 地形推算）'}`).addTo(map);
}

// ================= 相機看山（手機舉起來）=================
// 手機直立：用後鏡頭畫面，依羅盤＋仰角把山名標在山頭上方；手機放平就回地圖。
function onOri(ev) {
  if (!P.on || ev.beta == null || (ev.alpha == null && typeof ev.webkitCompassHeading !== 'number')) return;
  const a = (ev.alpha || 0) * D, b = (ev.beta || 0) * D, g = (ev.gamma || 0) * D;
  const vx = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
  const vy = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
  const vz = -Math.cos(b) * Math.cos(g);
  const pitch = Math.asin(Math.max(-1, Math.min(1, vz))) / D;
  let h = null;
  if (typeof ev.webkitCompassHeading === 'number') h = ev.webkitCompassHeading; else if (ev.absolute) h = norm(Math.atan2(vx, vy) / D);
  // 平滑（約 0.4 秒）：手抖不會讓標籤亂跳
  P.cam.pitch = P.cam.pitch + (pitch - P.cam.pitch) * 0.15;
  if (h != null) { const t = norm(h + (+S.decl) + (S.cal || 0)); P.cam.head = P.cam.head == null ? t : norm(P.cam.head + angDiff(t, P.cam.head) * 0.1); }
  // 自動切換：舉起來（鏡頭接近水平）→ 相機；放平 → 地圖
  if (P.camOK && !P.lock) { if (!P.ar && Math.abs(pitch) < 30) arOn(); else if (P.ar && pitch < -55) arOff(); }
}
addEventListener('deviceorientationabsolute', onOri, true); addEventListener('deviceorientation', onOri, true);
async function camStart() {
  if (P.stream) return true;
  try { P.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false }); $('#pkVid').srcObject = P.stream; P.camOK = true; return true; }
  catch (e) { toast('開不了相機：' + (e.message || e.name) + '（請允許相機權限）'); return false; }
}
function camStop() { try { P.stream?.getTracks().forEach((t) => t.stop()); } catch {} P.stream = null; P.camOK = false; }
async function arOn() {
  if (!(await camStart())) return;
  P.ar = true; ar.classList.remove('hidden'); prepAR(); arLoop();
}
function arOff(stop) { P.ar = false; ar.classList.add('hidden'); if (stop) camStop(); }
$('#pkCam').onclick = async () => { if (await camStart()) { arOn(); toast('手機直立對著山；放平會回到地圖'); } };
$('#pkArX').onclick = () => { arOff(true); };
// 視角（相機左右看得到幾度）：依鏡頭畫面比例推估，可用按鈕微調並記住
function hfov() {
  if (P.fov) return P.fov;
  const v = $('#pkVid'), W = innerWidth, H = innerHeight, vw = v.videoWidth || 3, vh = v.videoHeight || 4;
  const native = 64 * D; // 一般手機主鏡頭長邊約 64°
  const longIsW = vw >= vh, tanLong = Math.tan(native / 2), tanW0 = longIsW ? tanLong : tanLong * vw / vh;
  // object-fit: cover 會裁掉一邊
  const sc = Math.max(W / vw, H / vh), visW = W / (vw * sc);
  return 2 * Math.atan(tanW0 * visW) / D;
}
$('#pkFovM').onclick = () => { P.fov = Math.max(20, hfov() - 2); X.store.set('pkFov', P.fov); };
$('#pkFovP').onclick = () => { P.fov = Math.min(90, hfov() + 2); X.store.set('pkFov', P.fov); };
// 準備目標：50 km 內的山，算仰角（觀測點高度用地形）
async function prepAR() {
  await load();
  const o = origin() || { lat: map.getCenter().lat, lon: map.getCenter().lng };
  if (P.z0 == null || !P.arO || dist(P.arO, o) > 300) { P.arO = o; P.z0 = (await elev(o.lon, o.lat, 13)) ?? 0; P.arT = null; }
  if (P.arT) return;
  const all = P.list.concat(dragonTargets()).filter((p) => Math.abs(p.lat - o.lat) < 0.45 && Math.abs(p.lon - o.lon) < 0.5).map((p) => ({ ...p, d: dist(o, p), az: bearing(o, p) })).filter((p) => p.d > 150 && p.d < 50000);
  for (const p of all) p.el = p.z != null ? elevAngle(p.z - (P.z0 + 1.6), p.d) : null;
  P.arT = all.filter((p) => p.el != null);
  // 背景查遮擋：先算近的、高的
  const order = P.arT.slice().sort((a, b) => b.el - a.el).slice(0, 60);
  (async () => { for (const p of order) { const k = p.n + p.lon; if (!P.losCache.has(k)) { try { P.losCache.set(k, await los(o, p)); } catch {} } } })();
}
function arLoop() {
  if (!P.ar) return; requestAnimationFrame(arLoop);
  const cv = $('#pkCv'), W = innerWidth, H = innerHeight, k = devicePixelRatio || 1;
  if (cv.width !== W * k) { cv.width = W * k; cv.height = H * k; }
  const g = cv.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, W, H);
  const head = P.cam.head, pit = P.cam.pitch, F = hfov(), VF = 2 * Math.atan(Math.tan(F * D / 2) * H / W) / D;
  $('#pkArTop').innerHTML = head == null ? '等待方位感測…' : `面向 <b>${head.toFixed(0)}°</b>（${esc(shanOf(head))}山）　仰角 ${pit.toFixed(0)}°　<small>視角 ${F.toFixed(0)}°</small>`;
  if (head == null || !P.arT) return;
  const tx = Math.tan(F * D / 2), ty = Math.tan(VF * D / 2);
  const cand = [];
  for (const p of P.arT) {
    const da = angDiff(p.az, head); if (Math.abs(da) > F / 2 + 2) continue;
    const x = W / 2 + Math.tan(da * D) / tx * W / 2, y = H / 2 - Math.tan((p.el - pit) * D) / ty * H / 2;
    if (y < -50 || y > H + 50) continue;
    const c = P.losCache.get(p.n + p.lon); if (c && !c.vis && p.k === 'peak') continue; // 被擋住的山不標
    cand.push({ p, x, y, score: (p.z || 0) / Math.sqrt(p.d) + (p.k !== 'peak' ? 50 : 0) });
  }
  // 不重疊：重要的先放，左右至少隔 26 px
  cand.sort((a, b) => b.score - a.score); const put = [];
  for (const c of cand) { if (put.length >= 14) break; if (put.every((q) => Math.abs(q.x - c.x) > 26)) put.push(c); }
  const top = Math.min(H * 0.42, 260);
  g.font = '600 15px "Noto Sans TC",sans-serif'; g.lineWidth = 3;
  for (const c of put) {
    const col = c.p.k === 'peak' ? '#ffd54a' : c.p.k === 'xia' ? '#f2a900' : '#c38cff';
    g.strokeStyle = '#000a'; g.beginPath(); g.moveTo(c.x, Math.max(top, c.y)); g.lineTo(c.x, top); g.stroke();
    g.strokeStyle = col; g.lineWidth = 1.5; g.beginPath(); g.moveTo(c.x, Math.max(top, c.y)); g.lineTo(c.x, top); g.stroke(); g.lineWidth = 3;
    g.fillStyle = col; g.beginPath(); g.arc(c.x, c.y, 4, 0, 7); g.fill();
    g.save(); g.translate(c.x, top - 4); g.rotate(-Math.PI / 3);
    const t = `${c.p.n}${c.p.z ? ' ' + c.p.z + 'm' : ''} ${c.p.d >= 1000 ? (c.p.d / 1000).toFixed(1) + 'km' : Math.round(c.p.d) + 'm'}`;
    g.strokeStyle = '#000'; g.strokeText(t, 0, 0); g.fillStyle = '#fff'; g.fillText(t, 0, 0); g.restore();
  }
  // 中間那座：畫面下方說明
  const mid = put.slice().sort((a, b) => Math.abs(a.x - W / 2) - Math.abs(b.x - W / 2))[0];
  $('#pkArInfo').innerHTML = mid && Math.abs(mid.x - W / 2) < 60 ? `<b>${esc(mid.p.n)}</b> ${mid.p.z ? mid.p.z + ' m' : ''}・${fmtD(mid.p.d)}・方位 ${mid.p.az.toFixed(0)}°（${esc(shanOf(mid.p.az))}）・仰角 ${mid.p.el.toFixed(1)}°` : '<small>把要認的山對準畫面中間</small>';
  g.strokeStyle = '#ffffff88'; g.lineWidth = 1; g.beginPath(); g.moveTo(W / 2, H / 2 - 18); g.lineTo(W / 2, H / 2 + 18); g.moveTo(W / 2 - 18, H / 2); g.lineTo(W / 2 + 18, H / 2); g.stroke();
}
// 給反瞻（相機）用：附近山頭
window.Peaks = {
  async near(o, maxd = 20000, n = 40) { await load(); return P.list.filter((p) => Math.abs(p.lat - o.lat) < 0.2 && Math.abs(p.lon - o.lon) < 0.22).map((p) => ({ ...p, d: dist(o, p) })).filter((p) => p.d < maxd && p.d > 200).sort((a, b) => b.z - a.z).slice(0, n); },
};
}
