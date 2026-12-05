{
'use strict';
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k, d) { try { const v = localStorage.getItem('xl.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('xl.' + k, JSON.stringify(v)); } catch {} } };
const D = Math.PI / 180, norm = Luopan.norm;
const toast = (t) => { const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => e.classList.remove('show'), 2600); };

const S = {
  decl: store.get('decl', -4.7), north: store.get('north', 'mag'), op: store.get('op', 0.85),
  rings: store.get('rings', Object.fromEntries(Luopan.RINGS.map((r) => [r.id, true]))),
  overlay: false, sky: true, below: false, shift: 0, fixedTime: null,
  heading: null, cal: store.get('cal', 0), hold: false,
  aimMode: 'xiang', origin: null, aims: {}, sites: store.get('sites', []),
};
const declUsed = () => (S.north === 'mag' ? +S.decl : 0);
const now = () => new Date((S.fixedTime ? S.fixedTime.getTime() : Date.now()) + S.shift * 60000);
const fmtT = (d) => d.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

// ---------- 地圖 ----------
const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const BASES = {
  topo: { tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://b.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'], maxzoom: 17, attribution: '© OpenTopoMap (CC-BY-SA) © OpenStreetMap' },
  sat: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], maxzoom: 19, attribution: 'Esri World Imagery' },
  osm: { tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], maxzoom: 19, attribution: '© OpenStreetMap' },
  emap: { tiles: ['https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}'], maxzoom: 19, attribution: '內政部國土測繪中心 臺灣通用電子地圖（政府資料開放授權）' },
};
const demSource = new mlcontour.DemSource({ url: DEM, encoding: 'terrarium', maxzoom: 14, worker: true });
demSource.setupMaplibre(maplibregl);

const sources = {
  dem2: { type: 'raster-dem', tiles: [DEM], encoding: 'terrarium', tileSize: 256, maxzoom: 14 },
  dem: { type: 'raster-dem', tiles: [DEM], encoding: 'terrarium', tileSize: 256, maxzoom: 14, attribution: 'Terrain: Mapzen/AWS (SRTM, GMTED, ETOPO1 等)' },
  hydro: { type: 'raster', tiles: ['https://tiles.arcgis.com/tiles/P3ePLMYs2RVChkJx/arcgis/rest/services/Esri_Hydro_Reference_Overlay/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 16, attribution: 'Esri Hydro' },
  contours: { type: 'vector', tiles: [demSource.contourProtocolUrl({ thresholds: { 10: [100, 500], 11: [50, 200], 12: [50, 200], 13: [20, 100], 14: [10, 50], 15: [10, 50] }, elevationKey: 'ele', levelKey: 'level', contourLayer: 'contours' })], maxzoom: 15 },
  aims: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
  sites: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
};
const layers = [{ id: 'bg', type: 'background', paint: { 'background-color': '#d9cfb8' } }];
for (const [k, b] of Object.entries(BASES)) {
  sources['b_' + k] = { type: 'raster', tiles: b.tiles, tileSize: 256, maxzoom: b.maxzoom, attribution: b.attribution };
  layers.push({ id: 'b_' + k, type: 'raster', source: 'b_' + k, layout: { visibility: 'none' } });
}
layers.push(
  { id: 'shade', type: 'hillshade', source: 'dem2', paint: { 'hillshade-exaggeration': 0.45, 'hillshade-shadow-color': '#3b2a1c' } },
  { id: 'hydro', type: 'raster', source: 'hydro', layout: { visibility: 'none' } },
  { id: 'ct-line', type: 'line', source: 'contours', 'source-layer': 'contours', paint: { 'line-color': '#6b3a12', 'line-opacity': ['match', ['get', 'level'], 1, 0.85, 0.45], 'line-width': ['match', ['get', 'level'], 1, 1.4, 0.6] } },
  { id: 'ct-lbl', type: 'symbol', source: 'contours', 'source-layer': 'contours', filter: ['>', ['get', 'level'], 0], layout: { 'symbol-placement': 'line', 'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ''], 'text-size': 11, 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#5a2e0c', 'text-halo-color': '#f3e6c4', 'text-halo-width': 1.4 } },
  { id: 'aim-line', type: 'line', source: 'aims', paint: { 'line-color': ['get', 'c'], 'line-width': 3, 'line-dasharray': [2, 1] } },
  { id: 'site-pt', type: 'circle', source: 'sites', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 4, 13, 9], 'circle-color': '#b8322a', 'circle-stroke-color': '#ffe7a8', 'circle-stroke-width': 2 } },
  { id: 'site-lbl', type: 'symbol', source: 'sites', minzoom: 9, layout: { 'text-field': ['get', 'label'], 'text-size': 13, 'text-offset': [0, 1.3], 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#fff', 'text-halo-color': '#000', 'text-halo-width': 1.5 } },
);

const view = store.get('view', { center: [121.0, 23.75], zoom: 7.2, pitch: 50, bearing: 0 });
const map = new maplibregl.Map({
  container: 'map', center: view.center, zoom: view.zoom, pitch: view.pitch, bearing: view.bearing, maxPitch: 80,
  style: { version: 8, glyphs: 'https://cdn.jsdelivr.net/gh/openmaptiles/fonts@gh-pages/{fontstack}/{range}.pbf', sources, layers, terrain: { source: 'dem', exaggeration: 1.5 } },
  localIdeographFontFamily: '"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif', attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
const geo = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false });
map.addControl(geo, 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

function setBase(k) { for (const b of Object.keys(BASES)) map.setLayoutProperty('b_' + b, 'visibility', b === k ? 'visible' : 'none'); store.set('base', k); }
const vis = (id, on) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');

map.on('load', () => {
  const b = store.get('base', 'topo'); $('#base').value = b; setBase(b);
  drawSites(); updateAll();
});
map.on('move', () => { updateOverlay(); updateTop(); });
map.on('moveend', () => { const c = map.getCenter(); store.set('view', { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() }); });

$('#base').onchange = (e) => setBase(e.target.value);
$('#t3d').onchange = (e) => map.setTerrain(e.target.checked ? { source: 'dem', exaggeration: +$('#exag').value } : null);
$('#exag').oninput = (e) => { $('#exagV').textContent = e.target.value + '×'; if ($('#t3d').checked) map.setTerrain({ source: 'dem', exaggeration: +e.target.value }); };
$('#tShade').onchange = (e) => vis('shade', e.target.checked);
$('#tContour').onchange = (e) => { vis('ct-line', e.target.checked); vis('ct-lbl', e.target.checked); };
$('#tHydro').onchange = (e) => vis('hydro', e.target.checked);
$('#b2d').onclick = () => map.easeTo({ pitch: 0 });
$('#b3d').onclick = () => map.easeTo({ pitch: 60 });
$('#bLoc').onclick = () => geo.trigger();

// ---------- 面板 ----------
let curPanel = null;
function openPanel(id) {
  if (curPanel === id) { closePanel(); return; }
  curPanel = id;
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('show', p.id === id));
  document.querySelectorAll('#bar button').forEach((b) => b.classList.toggle('on', b.dataset.p === id));
  $('#sheetTitle').textContent = $('#' + id).dataset.t; $('#sheet').classList.remove('hidden');
  if (id === 'pSky') renderSky(); if (id === 'pSites') renderSiteList();
}
function closePanel() { curPanel = null; $('#sheet').classList.add('hidden'); document.querySelectorAll('#bar button').forEach((b) => b.classList.remove('on')); }
document.querySelectorAll('#bar button').forEach((b) => (b.onclick = () => openPanel(b.dataset.p)));
$('#sheetClose').onclick = closePanel;

// ---------- 羅盤 ----------
$('#ringToggles').innerHTML = Luopan.RINGS.map((r) => `<label><input type="checkbox" data-r="${r.id}" ${S.rings[r.id] !== false ? 'checked' : ''}>${r.name}</label>`).join('');
$('#ringToggles').onchange = (e) => { S.rings[e.target.dataset.r] = e.target.checked; store.set('rings', S.rings); drawDials(); };
$('#north').value = S.north; $('#decl').value = S.decl; $('#lpOp').value = S.op;
$('#north').onchange = (e) => { S.north = e.target.value; store.set('north', S.north); updateAll(); };
$('#decl').onchange = (e) => { S.decl = +e.target.value || 0; store.set('decl', S.decl); updateAll(); };
$('#lpOp').oninput = (e) => { S.op = +e.target.value; store.set('op', S.op); $('#overlay').style.opacity = S.op; };
$('#overlay').style.opacity = S.op;

function drawDials() {
  const s = Luopan.svg(S.rings);
  $('#lpMapRot').innerHTML = s; $('#lpCompRot').innerHTML = s; updateOverlay(); drawSky();
}
$('#bOverlay').onclick = () => {
  S.overlay = !S.overlay;
  $('#overlay').classList.toggle('hidden', !S.overlay); $('#crossC').classList.toggle('hidden', S.overlay);
  $('#bOverlay').classList.toggle('on', S.overlay);
  if (S.overlay && map.getPitch() > 5) { map.easeTo({ pitch: 0 }); toast('已轉為俯視，盤面方位才準'); }
  updateOverlay();
};
// 盤面旋轉：screenUpAz（畫面正上方的真方位）
function dialRot(screenUpAz) { return declUsed() - screenUpAz; }
function updateOverlay() {
  if (!S.overlay) return;
  const r = dialRot(map.getBearing());
  $('#lpMapRot').setAttribute('transform', `rotate(${r} 500 500)`);
  $('#lpMapSky').setAttribute('transform', `rotate(${r} 500 500)`);
}

// ---------- 天星 ----------
function obsPos() { if (S.origin) return S.origin; const c = map.getCenter(); return { lat: c.lat, lon: c.lng }; }
function skyBodies() {
  const t = now(), p = obsPos();
  const list = Astro.stars(t, p.lat, p.lon);
  const sun = Astro.sun(t, p.lat, p.lon);
  list.unshift({ name: '太陽', grp: '太陽', mag: -26, az: sun.az, alt: sun.alt, color: Astro.GROUP_COLOR['太陽'] });
  return list;
}
function skySvg() {
  if (!S.sky) return '';
  let s = '';
  const bodies = skyBodies();
  for (const b of bodies) {
    if (b.alt < 0 && !S.below) continue;
    const a = b.az - declUsed();
    const [x, y] = Luopan.pt(518, a), [lx, ly] = Luopan.pt(548, a);
    const r = b.grp === '太陽' ? 16 : Math.max(5, 11 - b.mag * 2);
    s += `<circle class="skyStar" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="${b.alt < 0 ? 'none' : b.color}" stroke="${b.alt < 0 ? b.color : '#000'}"/>`;
    if (b.grp !== '北斗' || b.name === '天樞')
      s += `<text class="skyLbl" fill="${b.color}" transform="translate(${lx.toFixed(1)},${ly.toFixed(1)}) rotate(${norm(a)})">${esc(b.grp === '北斗' ? '北斗' : b.name.replace('宿', ''))}</text>`;
  }
  const sun = bodies[0];
  if (sun.alt > 0) { // 日影方向
    const [x0, y0] = Luopan.pt(96, sun.az + 180 - declUsed()), [x1, y1] = Luopan.pt(96, sun.az - declUsed());
    s += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x0.toFixed(1)}" y2="${y0.toFixed(1)}" stroke="#333" stroke-width="10" stroke-linecap="round" opacity=".55"/><circle cx="500" cy="500" r="8" fill="#ffcc33"/>`;
  }
  return s;
}
function aimSvg() {
  let s = '';
  for (const [k, a] of Object.entries(S.aims)) {
    const az = a.az - declUsed(), [x, y] = Luopan.pt(500, az);
    s += `<line class="aimLine" x1="500" y1="500" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${AIM[k].c}"/>`;
  }
  return s;
}
function drawSky() {
  const s = skySvg() + aimSvg();
  $('#lpMapSky').innerHTML = s; $('#lpCompSky').innerHTML = s;
}

function syncWhen() {
  const t = S.fixedTime || new Date();
  const p = (n) => String(n).padStart(2, '0');
  $('#when').value = `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}`;
}
syncWhen();
$('#when').onchange = (e) => { const v = e.target.value; S.fixedTime = v ? new Date(v) : null; updateAll(); };
$('#bNow').onclick = () => { S.fixedTime = null; S.shift = 0; $('#tShift').value = 0; $('#tShiftV').textContent = '±0'; syncWhen(); updateAll(); };
$('#tShift').oninput = (e) => { S.shift = +e.target.value; const h = S.shift / 60; $('#tShiftV').textContent = (h >= 0 ? '+' : '') + h.toFixed(1) + ' 時'; updateAll(); };
$('#tSky').onchange = (e) => { S.sky = e.target.checked; drawSky(); };
$('#tBelow').onchange = (e) => { S.below = e.target.checked; drawSky(); };

function shan(az) { const r = Luopan.read(az - declUsed()); return r.di; }
function renderSky() {
  const t = now(), p = obsPos(), bodies = skyBodies(), sun = bodies[0];
  const fn = Astro.starFn('太陽', p.lat, p.lon), day0 = new Date(t); day0.setHours(0, 0, 0, 0);
  const rs = Astro.riseSet(fn, day0, 24);
  const rise = rs.find((x) => x.rise), set = rs.find((x) => !x.rise);
  $('#sunBox').innerHTML = `<b>${esc(fmtT(t))}</b>　觀測點 ${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}<br>
    太陽方位 <b>${sun.az.toFixed(1)}°</b>（${esc(shan(sun.az))}山）高度 ${sun.alt.toFixed(1)}°<br>
    ${sun.alt > 0 ? `竿影指向 <b>${norm(sun.az + 180).toFixed(1)}°</b>（${esc(shan(sun.az + 180))}）` : '太陽在地平線下'}<br>
    ${rise ? `日出 ${esc(fmtT(rise.t))} 方位 ${rise.az.toFixed(1)}°（${esc(shan(rise.az))}）` : ''}　${set ? `日落 ${esc(fmtT(set.t))} 方位 ${set.az.toFixed(1)}°（${esc(shan(set.az))}）` : ''}`;
  const rows = bodies.slice(1).sort((a, b) => b.alt - a.alt).map((b) => `<tr><td><span class="dot" style="background:${b.color}"></span>${esc(b.name)}</td><td>${esc(b.grp)}</td><td class="n">${b.az.toFixed(1)}°</td><td>${esc(shan(b.az))}</td><td class="n">${b.alt.toFixed(1)}°</td></tr>`).join('');
  $('#starList').innerHTML = `<table><thead><tr><th>星</th><th>組</th><th>方位</th><th>山</th><th>高度</th></tr></thead><tbody>${rows}</tbody></table>`;
}
$('#bSunCal').onclick = () => {
  if (S.heading == null) { toast('請先開手機羅盤並允許方位感測'); return; }
  const p = obsPos(), sun = Astro.sun(new Date(), p.lat, p.lon);
  if (sun.alt <= 2) { toast('太陽太低，無法日影校正'); return; }
  const shadowMag = norm(sun.az + 180 - S.decl); // 影子的磁方位
  S.cal = ((shadowMag - S.heading + 540) % 360) - 180; store.set('cal', S.cal);
  toast(`已校正 ${S.cal.toFixed(1)}°`);
};

// ---------- 定向 ----------
const AIM = { xiang: { n: '向／朝山', c: '#ff4d3a' }, shui: { n: '水口', c: '#3aa0ff' }, zuo: { n: '坐山／來龍', c: '#f0c040' } };
document.querySelectorAll('#aimMode button').forEach((b) => (b.onclick = () => {
  S.aimMode = b.dataset.m; document.querySelectorAll('#aimMode button').forEach((x) => x.classList.toggle('on', x === b));
}));
function bearing(a, b) {
  const p1 = a.lat * D, p2 = b.lat * D, dl = (b.lon - a.lon) * D;
  return norm(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / D);
}
function dist(a, b) { const R = 6371000, dp = (b.lat - a.lat) * D, dl = (b.lon - a.lon) * D, x = Math.sin(dp / 2) ** 2 + Math.cos(a.lat * D) * Math.cos(b.lat * D) * Math.sin(dl / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
map.on('click', (e) => {
  if (curPanel !== 'pAim') return;
  if (!S.origin) { const c = map.getCenter(); S.origin = { lat: c.lat, lon: c.lng }; }
  const tgt = { lat: e.lngLat.lat, lon: e.lngLat.lng };
  S.aims[S.aimMode] = { ...tgt, az: bearing(S.origin, tgt), d: dist(S.origin, tgt) };
  updateAll();
});
$('#bAimClear').onclick = () => { S.aims = {}; S.origin = null; updateAll(); };

function starsAt(azTrue) {
  const p = obsPos(), t0 = now(), hits = [];
  const names = ['太陽', ...Astro.STARS.map((s) => s[0])];
  for (const n of names) {
    const fn = Astro.starFn(n, p.lat, p.lon);
    for (const c of Astro.crossings(fn, azTrue, t0, 24, 3)) if (c.alt > -0.5) hits.push({ n, t: c.t, alt: c.alt });
    for (const r of Astro.riseSet(fn, t0, 24)) if (Math.abs(((r.az - azTrue + 540) % 360) - 180) < 3) hits.push({ n, t: r.t, alt: 0, rs: r.rise ? '出' : '沒' });
  }
  const seen = {};
  return hits.sort((a, b) => a.t - b.t).filter((h) => (seen[h.n] = (seen[h.n] || 0) + 1) <= 2);
}
function readBlock(name, color, azTrue, d) {
  const az = norm(azTrue - declUsed()), r = Luopan.read(az);
  const hits = starsAt(azTrue).slice(0, 14);
  return `<div class="card" style="border-color:${color}"><b style="color:${color}">${esc(name)}</b>　${az.toFixed(1)}°${S.north === 'mag' ? '（磁）' : '（真）'}${d ? '　距 ' + (d / 1000).toFixed(2) + ' km' : ''}<br>
    地盤 <b>${esc(r.di)}</b>（${esc(r.jian)}）　人盤 ${esc(r.ren)}　天盤 ${esc(r.tian)}<br>
    穿山 ${esc(r.cs72)}　透地 ${esc(r.td60)}　分金 <b>${esc(r.fj120)}</b>　宿 ${esc(r.xiu)}　先天 ${esc(r.xt)}　後天 ${esc(r.ht)}<br>
    <span class="note">24 小時內經過此方位的星：</span><br>${hits.length ? hits.map((h) => `${esc(h.n)} ${esc(fmtT(h.t))}${h.rs ? '（' + h.rs + '）' : '（高 ' + h.alt.toFixed(0) + '°）'}`).join('、') : '無'}</div>`;
}
function renderAim() {
  const out = [];
  if (S.origin) out.push(`<p class="note">穴點 ${S.origin.lat.toFixed(5)}, ${S.origin.lon.toFixed(5)}</p>`);
  const x = S.aims.xiang;
  if (x) out.push(readBlock('向／朝山', AIM.xiang.c, x.az, x.d));
  if (S.aims.zuo) out.push(readBlock('坐山／來龍', AIM.zuo.c, S.aims.zuo.az, S.aims.zuo.d));
  else if (x) out.push(readBlock('坐山（向的對面）', AIM.zuo.c, norm(x.az + 180)));
  if (S.aims.shui) out.push(readBlock('水口', AIM.shui.c, S.aims.shui.az, S.aims.shui.d));
  $('#aimOut').innerHTML = out.join('') || '<p class="note">尚未定向。</p>';
  const feats = Object.entries(S.aims).filter(([k, a]) => a && a.lat).map(([k, a]) => ({ type: 'Feature', properties: { c: AIM[k].c }, geometry: { type: 'LineString', coordinates: [[S.origin.lon, S.origin.lat], [a.lon, a.lat]] } }));
  map.getSource('aims')?.setData({ type: 'FeatureCollection', features: feats });
}

// ---------- 候選穴位 ----------
function parseCSV(txt) {
  txt = txt.replace(/^﻿/, ''); const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) { if (c === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; } else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const h = rows.shift() || [], idx = (n) => h.findIndex((x) => x.trim() === n);
  const iLat = idx('緯度'), iLon = idx('經度');
  if (iLat < 0 || iLon < 0) throw new Error('CSV 需要「緯度」「經度」欄');
  const pick = ['名次', '分數', '鄉鎮', '海拔', '少祖m', '龍長km', '水口km', '可達性'].map((n) => [n, idx(n)]).filter(([, i]) => i >= 0);
  return rows.filter((r) => r.length > iLon && r[iLat]).map((r) => {
    const o = { lat: +r[iLat], lon: +r[iLon] }; for (const [n, i] of pick) o[n] = r[i]; o.name = (o['名次'] ? '#' + o['名次'] + ' ' : '') + (o['鄉鎮'] || ''); return o;
  }).filter((o) => isFinite(o.lat) && isFinite(o.lon));
}
function parseKML(txt) {
  const doc = new DOMParser().parseFromString(txt, 'application/xml');
  return [...doc.getElementsByTagName('Placemark')].map((p) => {
    const c = (p.getElementsByTagName('coordinates')[0]?.textContent || '').trim().split(/\s+/)[0].split(',');
    return { name: p.getElementsByTagName('name')[0]?.textContent?.trim() || '', lat: +c[1], lon: +c[0] };
  }).filter((o) => isFinite(o.lat) && isFinite(o.lon));
}
$('#fSites').onchange = async (e) => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const txt = await file.text();
    S.sites = /\.kml$/i.test(file.name) || txt.trimStart().startsWith('<') ? parseKML(txt) : parseCSV(txt);
    store.set('sites', S.sites); drawSites(); renderSiteList(); toast(`已匯入 ${S.sites.length} 處`);
  } catch (err) { toast('匯入失敗：' + err.message); }
  e.target.value = '';
};
$('#bSitesClear').onclick = () => { S.sites = []; store.set('sites', []); drawSites(); renderSiteList(); };
$('#qSites').oninput = renderSiteList;
function drawSites() {
  map.getSource('sites')?.setData({ type: 'FeatureCollection', features: S.sites.map((s, i) => ({ type: 'Feature', properties: { i, label: s.name }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })) });
}
function renderSiteList() {
  const q = $('#qSites').value.trim();
  const list = S.sites.map((s, i) => ({ s, i })).filter(({ s }) => !q || s.name.includes(q)).slice(0, 200);
  $('#siteList').innerHTML = list.length ? list.map(({ s, i }) => `<div class="site" data-i="${i}"><span>${esc(s.name)}<br><small>${esc(s['可達性'] || '')}</small></span><small>${s['分數'] ? esc(s['分數']) + ' 分<br>' : ''}${s['海拔'] ? esc(s['海拔']) + ' m' : ''}</small></div>`).join('') : '<p class="note">尚未匯入。</p>';
}
$('#siteList').onclick = (e) => { const el = e.target.closest('.site'); if (el) goSite(+el.dataset.i); };
function goSite(i) {
  const s = S.sites[i]; if (!s) return;
  S.origin = { lat: s.lat, lon: s.lon }; S.aims = {};
  map.flyTo({ center: [s.lon, s.lat], zoom: 15, pitch: S.overlay ? 0 : 55 });
  toast('已設為穴點：' + s.name); updateAll();
}
map.on('click', 'site-pt', (e) => {
  if (curPanel === 'pAim') return;
  const s = S.sites[e.features[0].properties.i];
  const html = `<b>${esc(s.name)}</b><br>${['分數', '海拔', '少祖m', '龍長km', '水口km', '可達性'].filter((k) => s[k]).map((k) => esc(k) + '：' + esc(s[k])).join('<br>')}<br><button class="small" id="popGo">設為穴點、開始定向</button>`;
  const pop = new maplibregl.Popup({ maxWidth: '280px' }).setLngLat([s.lon, s.lat]).setHTML(html).addTo(map);
  pop.getElement().querySelector('#popGo').onclick = () => { pop.remove(); goSite(e.features[0].properties.i); openPanel('pAim'); };
});

// ---------- 手機羅盤 ----------
let orientOn = false;
function onOrient(ev) {
  let h = null;
  if (typeof ev.webkitCompassHeading === 'number') h = ev.webkitCompassHeading; // iOS：磁北
  else if (ev.absolute && ev.alpha != null) h = norm(360 - ev.alpha);
  if (h == null) return;
  const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  S.heading = norm(h + so);
  if (!S.hold) renderCompass();
}
async function startOrient() {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission(); if (r !== 'granted') { toast('未允許方位感測'); return; }
    }
    if (!orientOn) { window.addEventListener('deviceorientationabsolute', onOrient, true); window.addEventListener('deviceorientation', onOrient, true); orientOn = true; }
    $('#bPerm').textContent = '感測中'; $('#bPerm').classList.add('on');
  } catch (err) { toast('無法開啟感測：' + err.message); }
}
function renderCompass() {
  if ($('#compassView').classList.contains('hidden')) return;
  if (S.heading == null) { $('#cHead').textContent = '等待方位…'; $('#cRead').textContent = '按「開啟方位感測」。手機平放、遠離鐵器，畫 8 字校正。'; return; }
  const hMag = norm(S.heading + S.cal), upTrue = norm(hMag + +S.decl);
  const rot = dialRot(upTrue);
  $('#lpCompRot').setAttribute('transform', `rotate(${rot} 500 500)`); $('#lpCompSky').setAttribute('transform', `rotate(${rot} 500 500)`);
  const az = norm(upTrue - declUsed()), r = Luopan.read(az);
  $('#cHead').textContent = az.toFixed(1) + '°　' + r.di;
  $('#cRead').textContent = `手機上緣朝 ${r.di}（${r.jian}）　坐 ${Luopan.read(az + 180).di}\n人盤 ${r.ren}　天盤 ${r.tian}　穿山 ${r.cs72}　透地 ${r.td60}\n分金 ${r.fj120}（坐 ${Luopan.read(az + 180).fj120}）　宿 ${r.xiu}\n${S.north === 'mag' ? '磁北' : '真北'}　磁偏角 ${S.decl}°　日影校正 ${S.cal.toFixed(1)}°`;
}
$('#bCompass').onclick = () => { $('#compassView').classList.remove('hidden'); closePanel(); startOrient(); renderCompass(); };
$('#bPerm').onclick = startOrient;
$('#bHold').onclick = () => { S.hold = !S.hold; $('#bHold').classList.toggle('on', S.hold); $('#bHold').textContent = S.hold ? '已鎖定（再按解鎖）' : '鎖定讀數'; };
$('#bCompClose').onclick = () => $('#compassView').classList.add('hidden');

// ---------- 頂部讀數 ----------
function updateTop() {
  const c = map.getCenter();
  const up = map.getBearing(), az = norm(up - declUsed()), r = Luopan.read(az);
  let ele = '';
  try { const e = map.queryTerrainElevation(c); if (e != null && map.getTerrain()) ele = `　約 ${Math.round(e / (map.getTerrain().exaggeration || 1))} m`; } catch {}
  $('#readout').textContent = `畫面上方 ${az.toFixed(1)}° ${r.di}`;
  $('#sub').textContent = `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}${ele}`;
}
function updateAll() { drawSky(); updateOverlay(); updateTop(); renderAim(); if (curPanel === 'pSky') renderSky(); renderCompass(); }

drawDials(); renderSiteList(); renderAim();
setInterval(() => { if (!S.fixedTime) { drawSky(); if (curPanel === 'pSky') renderSky(); } }, 60000);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
