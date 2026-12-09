// 山名與視線（PeakView 式）：手機放平，從我的位置沿羅盤方向拉一條視線，標出線上看得到的山頭；點任一山頭拉線、讀方位距離仰角。
// 山名：OpenStreetMap 山峰（ODbL，經 Overture Maps）；另加匯入資料裡的太祖、少祖、父母山、過峽。
{
'use strict';
const X = window.XL, { map, S, dist, bearing, esc, toast, norm } = X;
const $ = (q) => document.querySelector(q), D = Math.PI / 180, R_E = 6371000;
const P = { on: false, list: null, hdg: null, lock: false, tgt: null, last: 0, losCache: new Map(), hits: [] };
const MAXD = 30000, HALF = 3; // 視線長 30 km、左右 ±3°
const shanOf = (az) => Luopan.read(norm(az - X.declUsed())).di;
const angDiff = (a, b) => ((a - b + 540) % 360) - 180;
const fmtD = (m) => (m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 1 : 2) + ' km' : Math.round(m) + ' m');

const btn = document.createElement('button'); btn.id = 'pkBtn'; btn.textContent = '⛰'; btn.setAttribute('aria-label', '山名視線');
const info = document.createElement('div'); info.id = 'pkInfo'; info.className = 'hidden';
info.innerHTML = '<div id="pkHead"></div><div id="pkList"></div><div class="btns"><button id="pkLock" class="small">鎖定方向</button><button id="pkClr" class="small">清除連線</button><button id="pkOff" class="small">關閉</button></div>';
document.body.append(btn, info);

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
  map.addLayer({ id: 'pk-line', type: 'line', source: 'pk-sight', filter: ['in', ['get', 't'], ['literal', ['sight', 'tgt']]], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['match', ['get', 't'], 'tgt', '#00e5ff', '#ffd54a'], 'line-width': 2.6, 'line-dasharray': [2, 1.2] } });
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
  if (!on) { window.Follow?.setMinZoom(null); return; }
  await load(); window.Follow?.start(); const ok = await window.Follow?.askCompass();
  if (!ok) toast('要允許方位感測，視線才會跟著手機轉');
  window.Follow?.setMinZoom(10); if (window.Follow && window.Follow.mode !== 'heading') window.Follow.set('heading', true); // 手機朝向＝畫面上方，視線往上拉
  window.Follow?.setZoom(12.3, true); window.Follow?.setPitch(35);
  toast('手機放平，頭朝向要看的山');
  refresh(true);
}
btn.onclick = () => setOn(!P.on);
$('#pkOff').onclick = () => setOn(false);
$('#pkLock').onclick = () => { P.lock = !P.lock; $('#pkLock').classList.toggle('on', P.lock); $('#pkLock').textContent = P.lock ? '已鎖定（再按解除）' : '鎖定方向'; };
$('#pkClr').onclick = () => { P.tgt = null; refresh(true); };
window.Follow?.onCompass((h) => { if (P.on && !P.lock) { P.hdg = h; refresh(false); } });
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
  if (hdg != null) hits = near.filter((p) => Math.abs(angDiff(p.az, hdg)) <= Math.max(HALF, Math.atan2(250, p.d) / D)).sort((a, b) => a.d - b.d).slice(0, 12);
  P.hits = hits;
  const feats = near.map((p) => { const h = hits.includes(p); const key = p.n + p.lon; const c = P.losCache.get(key);
    return { type: 'Feature', properties: { n: p.n, k: p.k, z: p.z, lon: p.lon, lat: p.lat, hit: h, vis: c ? c.vis : true, lbl: `${p.n}${p.z ? ' ' + p.z + ' m' : ''}\n${fmtD(p.d)}${c ? (c.vis ? '' : '（可能被擋）') : ''}` }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }; });
  map.getSource('pk')?.setData({ type: 'FeatureCollection', features: feats });
  const sf = [];
  if (hdg != null) {
    sf.push({ type: 'Feature', properties: { t: 'sight' }, geometry: { type: 'LineString', coordinates: [[o.lon, o.lat], dest(o, hdg, MAXD)] } });
    const ring = [[o.lon, o.lat]]; for (let a = -HALF; a <= HALF; a += 1) ring.push(dest(o, hdg + a, MAXD)); ring.push([o.lon, o.lat]);
    sf.push({ type: 'Feature', properties: { t: 'wedge' }, geometry: { type: 'Polygon', coordinates: [ring] } });
  }
  if (P.tgt) sf.push({ type: 'Feature', properties: { t: 'tgt' }, geometry: { type: 'LineString', coordinates: [[o.lon, o.lat], [P.tgt.lon, P.tgt.lat]] } });
  map.getSource('pk-sight')?.setData({ type: 'FeatureCollection', features: sf });
  // 文字
  $('#pkHead').innerHTML = hdg == null ? '等待手機方位…（手機放平、遠離鐵器、畫 8 字校正）' : `視線 <b>${hdg.toFixed(0)}°</b>（真北）｜${esc(shanOf(hdg))}山方向${o0 ? '' : '｜<small>沒有 GPS，用畫面中心</small>'}`;
  $('#pkList').innerHTML = hits.length ? hits.slice(0, 3).map((p) => { const c = P.losCache.get(p.n + p.lon); return `<div class="pkRow" data-n="${esc(p.n)}"><b>${esc(p.n)}</b> ${p.z ? p.z + ' m' : ''}　${fmtD(p.d)}　${c ? `仰角 ${c.el.toFixed(1)}°　${c.vis ? '看得到' : '<i>可能被擋</i>'}` : '計算中…'}</div>`; }).join('') : (hdg == null ? '' : '<div class="note">這個方向 30 km 內沒有已知山名</div>');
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
// 給反瞻（相機）用：附近山頭
window.Peaks = {
  async near(o, maxd = 20000, n = 40) { await load(); return P.list.filter((p) => Math.abs(p.lat - o.lat) < 0.2 && Math.abs(p.lon - o.lon) < 0.22).map((p) => ({ ...p, d: dist(o, p) })).filter((p) => p.d < maxd && p.d > 200).sort((a, b) => b.z - a.z).slice(0, n); },
};
}
