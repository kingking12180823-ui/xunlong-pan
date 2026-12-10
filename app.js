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
  dragons: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
};
const layers = [{ id: 'bg', type: 'background', paint: { 'background-color': '#d9cfb8' } }];
for (const [k, b] of Object.entries(BASES)) {
  sources['b_' + k] = { type: 'raster', tiles: b.tiles, tileSize: 256, maxzoom: b.maxzoom, attribution: b.attribution };
  layers.push({ id: 'b_' + k, type: 'raster', source: 'b_' + k, layout: { visibility: 'none' } });
}
layers.push(
  { id: 'shade', type: 'hillshade', source: 'dem2', paint: { 'hillshade-exaggeration': 0.45, 'hillshade-shadow-color': '#3b2a1c' } },
  { id: 'hydro', type: 'raster', source: 'hydro', layout: { visibility: 'none' } },
  { id: 'ct-line', type: 'line', source: 'contours', 'source-layer': 'contours', paint: { 'line-color': '#6e6253', 'line-opacity': ['match', ['get', 'level'], 1, 0.85, 0.45], 'line-width': ['match', ['get', 'level'], 1, 1.4, 0.6] } },
  { id: 'ct-lbl', type: 'symbol', source: 'contours', 'source-layer': 'contours', filter: ['>', ['get', 'level'], 0], layout: { 'symbol-placement': 'line', 'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ''], 'text-size': 11, 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#4d443a', 'text-halo-color': '#f3efe6', 'text-halo-width': 1.4 } },
  // ── 龍脈總覽（全部穴位，細線）──
  { id: 'ov-dragon', type: 'line', source: 'dragons', minzoom: 10, filter: ['==', ['get', 'r'], 'dragon'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'cat'], '平洋龍'], '#b0702a', ['match', ['get', 'level'], '幹龍', '#7a1208', '大枝龍', '#c0392b', '小枝龍', '#e8735f', '#c0392b']], 'line-width': 1.4, 'line-opacity': 0.55 } },
  { id: 'ov-water', type: 'line', source: 'dragons', minzoom: 10, filter: ['any', ['==', ['get', 'r'], 'water'], ['==', ['get', 'r'], 'wrap']], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'cat'], '平洋龍'], '#0aa5a0', '#1f6fd1'], 'line-width': 1.4, 'line-opacity': 0.55 } },
  // ── 選定穴位的細部 ──
  { id: 'sel-slow', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#7cc4ff', 'line-width': 9, 'line-opacity': 0.55 } },
  { id: 'sel-water-case', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 6.5, 'line-opacity': 0.9 } },
  { id: 'sel-water', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'cat'], '平洋龍'], '#007f7a', '#1458c8'], 'line-width': 3.5 } },
  { id: 'sel-fast', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], paint: { 'line-color': '#0a2f7a', 'line-width': 2, 'line-dasharray': [1, 0.8] } },
  { id: 'sel-wrap', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#00b3ad', 'line-width': 7, 'line-opacity': 0.85, 'line-gap-width': 0 } },
  { id: 'sel-arrow', type: 'symbol', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'icon-image': 'arrow', 'icon-size': 0.9, 'icon-allow-overlap': true, 'icon-rotation-alignment': 'map' } },
  { id: 'sel-sand', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'side'], 'left', '#13a05a', 'right', '#8e5bd6', '#8a7a1e'], 'line-width': ['max', 2, ['-', 5, ['coalesce', ['to-number', ['get', 'layer']], 1]]], 'line-dasharray': [2.2, 1.4] } },
  { id: 'sel-dragon-case', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff8e8', 'line-width': ['match', ['get', 'seg'], 'near', 14, 'mid', 9.5, 6], 'line-opacity': 0.9 } },
  { id: 'sel-dragon', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'cat'], '平洋龍'], '#b0702a', ['match', ['get', 'level'], '幹龍', '#7a1208', '大枝龍', '#c0392b', '小枝龍', '#e8735f', '#c0392b']], 'line-width': ['match', ['get', 'seg'], 'near', 10, 'mid', 6, 3] } },
  { id: 'sel-walk-case', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 7 } },
  { id: 'sel-walk', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff8a00', 'line-width': 3, 'line-dasharray': [0.6, 1.6] } },
  { id: 'sel-road', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#18a84b', 'line-width': 5 } },
  { id: 'sel-offroad', type: 'line', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': '#e0251b', 'line-width': 5, 'line-dasharray': [1.4, 1] } },
  { id: 'sel-pts', type: 'symbol', source: 'dragons', filter: ['==', ['get', 'site'], '__none__'], layout: { 'icon-image': ['concat', 'i-', ['get', 'r']], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['match', ['get', 'r'], 'xue', 9, 'kou', 8, 'xia', 7, 1] } },
  { id: 'aim-line', type: 'line', source: 'aims', paint: { 'line-color': ['get', 'c'], 'line-width': 3, 'line-dasharray': [2, 1] } },
  // ── 全覽：過峽（橙沙漏）、父母山（紫三角）、水口（藍菱形）不用先點穴就看得到 ──
  { id: 'ov-pts', type: 'symbol', source: 'dragons', minzoom: 11, filter: ['all', ['==', ['geometry-type'], 'Point'], ['in', ['get', 'r'], ['literal', ['xia', 'fumu', 'kou']]]], layout: { 'icon-image': ['concat', 'i-', ['get', 'r']], 'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 14, 0.9], 'icon-allow-overlap': false, 'symbol-sort-key': ['match', ['get', 'r'], 'kou', 1, 'xia', 2, 3] } },
  // ── 穴場：洋紅圓（高山龍）、青綠圓（平洋龍）、藍菱形（水口）；都有白邊黑框 ──
  { id: 'site-pt', type: 'symbol', source: 'sites', filter: ['all', ['!=', ['get', 'obs'], true], ['!=', ['get', 'star'], true]], layout: { 'icon-image': ['case', ['==', ['get', 'cat'], '平洋龍'], 'i-site-py', ['==', ['get', 'cat'], '水口'], 'i-kou', 'i-site'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 7, 0.35, 10, 0.6, 13, 0.95], 'icon-allow-overlap': true, 'symbol-sort-key': ['-', 0, ['coalesce', ['to-number', ['get', 'score']], 0]] } },
  { id: 'site-star', type: 'symbol', source: 'sites', filter: ['==', ['get', 'star'], true], layout: { 'icon-image': ['concat', 'i-star-', ['get', 'sc']], 'icon-allow-overlap': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.55, 13, 0.95] } },
  { id: 'site-obs', type: 'symbol', source: 'sites', filter: ['==', ['get', 'obs'], true], layout: { 'icon-image': 'i-obs', 'icon-allow-overlap': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.6, 13, 1] } },
  { id: 'site-lbl', type: 'symbol', source: 'sites', minzoom: 11, layout: { 'text-field': ['get', 'short'], 'text-size': 13, 'text-offset': [0, 1.3], 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#fff', 'text-halo-color': '#000', 'text-halo-width': 1.5 } },
);

const view = store.get('view', { center: [121.0, 23.75], zoom: 7.2, pitch: 50, bearing: 0 });
const map = new maplibregl.Map({
  container: 'map', center: view.center, zoom: view.zoom, pitch: view.pitch, bearing: view.bearing, maxPitch: 80,
  style: { version: 8, glyphs: 'https://cdn.jsdelivr.net/gh/openmaptiles/fonts@gh-pages/{fontstack}/{range}.pbf', sources, layers, terrain: { source: 'dem', exaggeration: 1.5 } },
  localIdeographFontFamily: '"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif', attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
// 像 Google 地圖：藍點持續跟著移動、顯示朝向；按一下跟隨、拖地圖就停止跟隨（藍點照樣動）
// 我的位置、跟隨與行進方向朝上：見 follow.js（右側圓鈕）
// 曾允許定位的話，開 app 就自動開始顯示自己的位置
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

function setBase(k) { for (const b of Object.keys(BASES)) map.setLayoutProperty('b_' + b, 'visibility', b === k ? 'visible' : 'none'); store.set('base', k); }
// 底圖淡化：底圖退成淡灰、山影改中性灰，標註保持全彩
function setFade(on) {
  for (const b of Object.keys(BASES)) { map.setPaintProperty('b_' + b, 'raster-saturation', on ? -0.75 : 0); map.setPaintProperty('b_' + b, 'raster-brightness-min', on ? 0.22 : 0); map.setPaintProperty('b_' + b, 'raster-contrast', on ? -0.15 : 0); }
  map.setPaintProperty('shade', 'hillshade-shadow-color', on ? '#4a4a4a' : '#3b2a1c'); map.setPaintProperty('shade', 'hillshade-exaggeration', on ? 0.35 : 0.45);
  store.set('fade', on);
}
const vis = (id, on) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');


// ---------- 標註符號（畫在 canvas）----------
function starIcon(c, col) { c.beginPath(); for (let k = 0; k < 10; k++) { const r = k % 2 ? 6 : 13.5, a = -Math.PI / 2 + k * Math.PI / 5; c.lineTo(15 + r * Math.cos(a), 15.5 + r * Math.sin(a)); } c.closePath(); c.fillStyle = col; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke(); }
const ICONS = {
  arrow: [26, 18, (c) => { c.strokeStyle = '#fff'; c.lineWidth = 5; c.lineJoin = 'round'; c.beginPath(); c.moveTo(7, 3); c.lineTo(19, 9); c.lineTo(7, 15); c.stroke(); c.strokeStyle = '#1458c8'; c.lineWidth = 2.6; c.stroke(); }],
  // 符號一律：白邊＋細黑外框，任何底圖上都跳出來。形狀＋顏色雙重區分。
  'i-site': [28, 28, (c) => { halo(c, () => c.arc(14, 14, 10, 0, 7)); c.fillStyle = '#d6157a'; c.fill(); dot(c, 14, 14, 3.2, '#fff', '#fff'); }],
  'i-site-py': [28, 28, (c) => { halo(c, () => c.arc(14, 14, 10, 0, 7)); c.fillStyle = '#0aa5a0'; c.fill(); dot(c, 14, 14, 3.2, '#fff', '#fff'); }],
  'i-xue': [32, 32, (c) => { halo(c, () => c.arc(16, 16, 12, 0, 7)); c.fillStyle = '#d6157a'; c.fill(); ring(c, 16, 16, 7, '#fff', 2.5); dot(c, 16, 16, 3, '#fff', '#fff'); }],
  'i-kou': [28, 28, (c) => { halo(c, () => { c.moveTo(14, 2.5); c.lineTo(25.5, 14); c.lineTo(14, 25.5); c.lineTo(2.5, 14); c.closePath(); }); c.fillStyle = '#1d5fd1'; c.fill(); }],
  'i-peak': [16, 14, (c) => { c.beginPath(); c.moveTo(8, 1.5); c.lineTo(14.5, 12.5); c.lineTo(1.5, 12.5); c.closePath(); c.fillStyle = '#5b4a3a'; c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.fill(); c.stroke(); }],
  'i-peak-hit': [26, 22, (c) => { halo(c, () => { c.moveTo(13, 2); c.lineTo(24, 20); c.lineTo(2, 20); c.closePath(); }); c.fillStyle = '#ffd54a'; c.fill(); }],
  'i-ring': [40, 40, (c) => { ring(c, 20, 20, 16, '#000', 6); ring(c, 20, 20, 16, '#ffe14d', 4); }],
  'i-dest': [30, 40, (c) => { halo(c, () => { c.moveTo(15, 38); c.bezierCurveTo(4, 24, 3, 18, 3, 14); c.arc(15, 14, 12, Math.PI, 0); c.bezierCurveTo(27, 18, 26, 24, 15, 38); c.closePath(); }); c.fillStyle = '#e8352b'; c.fill(); dot(c, 15, 14, 4.5, '#fff', '#fff'); }],
  'i-chu': [30, 22, (c) => { for (const [x0, x1] of [[2, 11], [28, 19]]) { c.beginPath(); c.moveTo(x0, 20); c.lineTo(x1, 20); c.lineTo(x1, 6); c.closePath(); c.fillStyle = '#5b8fd6'; c.strokeStyle = '#fff'; c.lineWidth = 2; c.fill(); c.stroke(); } c.beginPath(); c.moveTo(15, 3); c.lineTo(15, 17); c.strokeStyle = '#123f86'; c.lineWidth = 2.5; c.stroke(); c.beginPath(); c.moveTo(11, 13); c.lineTo(15, 18); c.lineTo(19, 13); c.stroke(); }],
  'i-park': [22, 22, (c) => { c.fillStyle = '#1d5fd1'; c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.roundRect(2, 2, 18, 18, 4); c.fill(); c.stroke(); c.fillStyle = '#fff'; c.font = 'bold 14px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('P', 11, 12); }],
  'i-star-g': [30, 30, (c) => starIcon(c, '#f2b705')], 'i-star-b': [30, 30, (c) => starIcon(c, '#1d5fd1')], 'i-star-w': [30, 30, (c) => starIcon(c, '#9a9a9a')],
  'i-obs': [30, 30, (c) => { c.fillStyle = '#6b3fb3'; c.strokeStyle = '#fff'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(15, 2); c.lineTo(28, 15); c.lineTo(15, 28); c.lineTo(2, 15); c.closePath(); c.fill(); c.stroke(); c.beginPath(); c.moveTo(7, 15); c.quadraticCurveTo(15, 7, 23, 15); c.quadraticCurveTo(15, 23, 7, 15); c.fillStyle = '#fff'; c.fill(); c.beginPath(); c.arc(15, 15, 3, 0, 7); c.fillStyle = '#6b3fb3'; c.fill(); }],
  'i-turn': [14, 14, (c) => dot(c, 7, 7, 4.5, '#2f8cff', '#fff')],
  'i-xia': [24, 28, (c) => { halo(c, () => { c.moveTo(3, 3); c.lineTo(21, 3); c.lineTo(13.5, 14); c.lineTo(21, 25); c.lineTo(3, 25); c.lineTo(10.5, 14); c.closePath(); }); c.fillStyle = '#f2a900'; c.fill(); }],
  'i-die': [16, 14, (c) => tri(c, 8, 2, 13, 11, '#e8735f')],
  'i-fork': [22, 22, (c) => { c.lineCap = 'round'; for (const [w, col] of [[6, '#fff'], [3, '#7a1208']]) { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(11, 20); c.lineTo(11, 11); c.lineTo(4, 3); c.moveTo(11, 11); c.lineTo(18, 3); c.stroke(); } }],
  'i-shou': [16, 16, (c) => dot(c, 8, 8, 5, '#e74c3c', '#fff')],
  'i-fumu': [26, 23, (c) => { halo(c, () => { c.moveTo(13, 2); c.lineTo(24, 21); c.lineTo(2, 21); c.closePath(); }); c.fillStyle = '#6a3fb5'; c.fill(); }],
  'i-shaozu': [30, 24, (c) => tri(c, 15, 2, 26, 20, '#8e1b10')],
  'i-taizu': [36, 30, (c) => { tri(c, 18, 2, 32, 26, '#4d0a04'); dot(c, 18, 18, 3.5, '#f5c242', '#4d0a04'); }],
  'i-gan': [20, 20, (c) => { c.beginPath(); c.moveTo(10, 2); c.lineTo(18, 10); c.lineTo(10, 18); c.lineTo(2, 10); c.closePath(); c.fillStyle = '#7a1208'; c.strokeStyle = '#fff'; c.lineWidth = 2; c.fill(); c.stroke(); }],
};
function halo(c, path) { c.beginPath(); path(); c.lineJoin = 'round'; c.strokeStyle = '#111'; c.lineWidth = 5; c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = 2.6; c.stroke(); }
function dot(c, x, y, r, f, st) { c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = f; c.fill(); c.strokeStyle = st; c.lineWidth = 2; c.stroke(); }
function ring(c, x, y, r, col, w) { c.beginPath(); c.arc(x, y, r, 0, 7); c.strokeStyle = col; c.lineWidth = w; c.stroke(); }
function tri(c, x, y, w, h, f) { c.beginPath(); c.moveTo(x, y); c.lineTo(x + w / 2, y + h); c.lineTo(x - w / 2, y + h); c.closePath(); c.fillStyle = f; c.strokeStyle = '#fff'; c.lineWidth = 2; c.fill(); c.stroke(); }
map.on('styleimagemissing', (e) => {
  const d = ICONS[e.id]; if (!d || map.hasImage(e.id)) return;
  const [w, h, draw] = d, k = 2, cv = document.createElement('canvas'); cv.width = w * k; cv.height = h * k;
  const c = cv.getContext('2d'); c.scale(k, k); draw(c);
  map.addImage(e.id, c.getImageData(0, 0, w * k, h * k), { pixelRatio: k });
});
// 點了才顯示文字
const ROLE_NAME = { road: '有路段', offroad: '無路越野段', walk: '步行路線', dragon: '來龍', water: '水龍', fast: '急流段', slow: '緩流段', wrap: '環抱水（平洋）', sand: '護砂' };
const SEG_NAME = { near: '父母→入首（近穴）', mid: '少祖→父母', far: '太祖→少祖' };
const SHOW_KEYS = { z: '海拔 m', km: '距穴 km', level: '幹枝', order: '分級', range: '山脈', cat: '類別', grad_pct: '坡降 %', n_turn: '水轉數', n_fast: '急流段數', n_slow: '緩流段數', valley_m: '谷寬 m', wrap: '包角 °', side: '側', layer: '層', dist_m: '離穴 m', crest_z: '脊頂 m', road: '道路', drive_note: '開車', walk_m: '步行 m', road_m: '有路 m', offroad_m: '無路 m', last_offroad_m: '最後無路 m', length_m: '長度 m', climb_m: '爬升 m', note: '備註' };
map.on('click', (e) => {
  if (curPanel === 'pAim' || curPanel === 'pEdit') return;
  if (map.queryRenderedFeatures(e.point, { layers: ['site-pt', 'site-obs', 'site-star'] }).length) return;
  const box = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]];
  const f = map.queryRenderedFeatures(box, { layers: ['sel-pts', 'ov-pts', 'sel-offroad', 'sel-road', 'sel-walk', 'sel-sand', 'sel-dragon', 'sel-wrap', 'sel-fast', 'sel-water', 'sel-slow', 'ov-dragon', 'ov-water'] })[0];
  if (!f) return;
  const p = f.properties, sel = String(p.site) === S.selSite;
  if (!sel && (f.layer.id === 'ov-dragon' || f.layer.id === 'ov-water')) { const i = S.sites.findIndex((s) => String(s['名次']) === String(p.site)); if (i >= 0) { goSite(i); return; } }
  const title = f.geometry.type === 'Point' ? p.label : (ROLE_NAME[p.r] || p.label) + (p.seg ? '　' + SEG_NAME[p.seg] : '');
  const rows = Object.entries(SHOW_KEYS).filter(([k]) => p[k] != null && p[k] !== '').map(([k, n]) => `${esc(n)}：${esc(p[k])}`);
  new maplibregl.Popup({ maxWidth: '260px' }).setLngLat(e.lngLat).setHTML(`<b>#${esc(p.site)} ${esc(title)}</b>${p.label && p.label !== title ? '<br><small>' + esc(p.label) + '</small>' : ''}${rows.length ? '<br>' + rows.join('<br>') : ''}`).addTo(map);
});

map.on('load', () => {
  const b = store.get('base', 'topo'); $('#base').value = b; setBase(b);
  const fd = store.get('fade', true); $('#tFade').checked = fd; setFade(fd);
  S.mapReady = true; drawSites(); drawDragons(); updateAll();
});
map.on('move', () => { updateOverlay(); updateTop(); });
map.on('moveend', () => { const c = map.getCenter(); store.set('view', { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() }); });

$('#base').onchange = (e) => setBase(e.target.value);
$('#tFade').onchange = (e) => setFade(e.target.checked);
$('#t3d').onchange = (e) => map.setTerrain(e.target.checked ? { source: 'dem', exaggeration: +$('#exag').value } : null);
$('#exag').oninput = (e) => { $('#exagV').textContent = e.target.value + '×'; if ($('#t3d').checked) map.setTerrain({ source: 'dem', exaggeration: +e.target.value }); };
$('#tShade').onchange = (e) => vis('shade', e.target.checked);
$('#tContour').onchange = (e) => { vis('ct-line', e.target.checked); vis('ct-lbl', e.target.checked); };
$('#tHydro').onchange = (e) => vis('hydro', e.target.checked);
const DR_LAYERS = ['ov-dragon', 'ov-water', 'ov-pts', 'sel-slow', 'sel-water-case', 'sel-dragon-case', 'sel-water', 'sel-fast', 'sel-wrap', 'sel-arrow', 'sel-sand', 'sel-dragon', 'sel-pts', 'sel-walk-case', 'sel-walk', 'sel-road', 'sel-offroad'];
$('#tDragon').onchange = (e) => { for (const id of DR_LAYERS) vis(id, e.target.checked); };
$('#b2d').onclick = () => map.easeTo({ pitch: 0 });
$('#b3d').onclick = () => map.easeTo({ pitch: 60 });
$('#bLoc').onclick = () => window.Follow?.locateOnce();

// ---------- 面板 ----------
let curPanel = null;
function openPanel(id) {
  if (curPanel === id) { closePanel(); return; }
  curPanel = id;
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('show', p.id === id));
  document.querySelectorAll('#bar button').forEach((b) => b.classList.toggle('on', b.dataset.p === id));
  $('#sheetTitle').textContent = $('#' + id).dataset.t; $('#sheet').classList.remove('hidden');
  if (id === 'pSky') renderSky(); if (id === 'pSites') renderSiteList();
  window.XL?.panelHook?.(curPanel); window.XL?.panelHookGo?.(curPanel);
}
function closePanel() { const was = curPanel; curPanel = null; $('#sheet').classList.add('hidden'); document.querySelectorAll('#bar button').forEach((b) => b.classList.remove('on')); if (was) window.XL?.panelHook?.(null); }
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
  if (S.aims.zuo) { out.push(readBlock('坐山／來龍入首', AIM.zuo.c, S.aims.zuo.az, S.aims.zuo.d)); if (!x) out.push(readBlock('向（坐的對面，未點朝山）', AIM.xiang.c, norm(S.aims.zuo.az + 180))); }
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
  const pick = ['名次', 'site', '類別', '幹枝', '分數', '兩路交會', '鄉鎮', '海拔', '推估坐向', '面向°', '太祖', '山脈', '少祖m', '父母m', '父母距km', '父母山突出m', '父母高出峽m', '束咽（不貫頂）', '過峽深m', '過峽長m', '過峽距穴km', '過峽開敞方位數', 'R-P21 平洋轉彎內圈', 'v0.9 判定', 'v08編號', '起伏次數', '砂層左', '砂層右', '龍長km', '水口km', '水龍轉數', '可達性'].map((n) => [n, idx(n)]).filter(([, i]) => i >= 0);
  return rows.filter((r) => r.length > iLon && r[iLat]).map((r) => {
    const o = { lat: +r[iLat], lon: +r[iLon] }; for (const [n, i] of pick) o[n] = r[i]; if (!o['名次'] && o.site) o['名次'] = o.site; o.name = (o['名次'] ? '#' + o['名次'] + ' ' : '') + (o['鄉鎮'] || ''); return o;
  }).filter((o) => isFinite(o.lat) && isFinite(o.lon));
}
// 龍脈資料：{type:'Feature', properties:{kind:'mtn'|'water'|'other', site, label}, geometry}
const idb = {
  db: null,
  open() { return this.db || (this.db = new Promise((ok, no) => { const r = indexedDB.open('xunlong', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); })); },
  async get(k) { try { const db = await this.open(); return await new Promise((ok) => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => ok(r.result); r.onerror = () => ok(undefined); }); } catch { return undefined; } },
  async set(k, v) { try { const db = await this.open(); await new Promise((ok) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = ok; tx.onerror = tx.onabort = ok; }); } catch {} },
};
S.dragons = [];
const WATER_RE = /水|河|溪|川|water|river|stream|outlet/i, MTN_RE = /山|龍|祖|脈|峽|入首|父母|ridge|mountain|dragon|peak/i;
function kindOf(text) { return WATER_RE.test(text) ? 'water' : MTN_RE.test(text) ? 'mtn' : 'other'; }
function siteKeyOf(name, props) {
  const v = props && (props['名次'] ?? props.rank ?? props.site ?? props.site_rank ?? props.candidate ?? props.site_id);
  if (v != null && v !== '') return String(v).trim();
  const m = String(name || '').match(/^\s*#?(\d+)/); return m ? m[1] : '';
}
function roleOf(name, kind, gt) {
  const n = String(name || '');
  if (kind === 'sand' || /青龍|白虎|案山|朝山|砂/.test(n)) return 'sand';
  if (kind === 'sight') return 'sight';
  if (kind === 'access' || /下車點|步行路線|停車|有路段|越野段/.test(n)) return gt === 'Point' ? 'park' : /無路|越野/.test(n) ? 'offroad' : /有路段/.test(n) ? 'road' : 'walk';
  if (gt !== 'Point') {
    if (/急流/.test(n)) return 'fast'; if (/緩流/.test(n)) return 'slow'; if (/環抱/.test(n)) return 'wrap';
    if (kind === 'water' || WATER_RE.test(n)) return 'water';
    return 'dragon';
  }
  const map = [[/觀測點|觀察點/, 'obs'], [/^穴/, 'xue'], [/出山口/, 'chu'], [/水口/, 'kou'], [/水轉/, 'turn'], [/過峽/, 'xia'], [/跌斷|起伏/, 'die'], [/分龍/, 'fork'], [/入首/, 'shou'], [/父母/, 'fumu'], [/少祖/, 'shaozu'], [/太祖/, 'taizu'], [/入幹/, 'gan']];
  for (const [re, r] of map) if (re.test(n)) return r;
  return kind === 'water' ? 'turn' : 'die';
}
function normFeature(geom, name, props) {
  props = props || {};
  const txt = [name, props.kind, props.type, props['類別'], props.role, props.name].filter(Boolean).join(' ');
  const kind = ['water', 'mtn', 'sand', 'access', 'sight'].includes(props.kind) ? props.kind : /下車點|步行路線|有路段|越野段/.test(txt) ? 'access' : kindOf(txt);
  const label = String(name || props.name || props.label || '');
  return { type: 'Feature', geometry: geom, properties: { ...props, kind, site: siteKeyOf(name, props), label, r: roleOf(label, kind, geom.type) } };
}
// 來龍線依距穴遠近切成 far / mid / near（近穴越粗）
function segmentDragons(feats) {
  const D2 = (a, b) => dist({ lat: a[1], lon: a[0] }, { lat: b[1], lon: b[0] }) / 1000;
  const km = {}; for (const f of feats) if (f.geometry.type === 'Point') { const r = f.properties.r; if (r === 'fumu' || r === 'shaozu') (km[f.properties.site] ||= {})[r] = +f.properties.km || null; }
  const cat = {}; for (const f of feats) if (f.properties.cat) cat[f.properties.site] = f.properties.cat;
  const out = [];
  for (const f of feats) {
    if (cat[f.properties.site] && !f.properties.cat) f.properties.cat = cat[f.properties.site];
    if (f.properties.r !== 'dragon' || f.geometry.type !== 'LineString' || f.properties.seg) { out.push(f); continue; }
    const k = km[f.properties.site] || {}, tNear = k.fumu || 0.6, tMid = k.shaozu || 4;
    const cs = f.geometry.coordinates; // 太祖 → 穴：由穴端回算距離
    const along = new Array(cs.length); along[cs.length - 1] = 0;
    for (let i = cs.length - 2; i >= 0; i--) along[i] = along[i + 1] + D2(cs[i], cs[i + 1]);
    const cls = (d) => (d <= tNear ? 'near' : d <= tMid ? 'mid' : 'far');
    let cur = null, run = [];
    for (let i = 0; i < cs.length - 1; i++) {
      const c = cls((along[i] + along[i + 1]) / 2);
      if (c !== cur && run.length) { out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: run }, properties: { ...f.properties, seg: cur } }); run = [cs[i]]; }
      if (!run.length) run.push(cs[i]);
      run.push(cs[i + 1]); cur = c;
    }
    if (run.length > 1) out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: run }, properties: { ...f.properties, seg: cur } });
  }
  return out;
}
function kmlCoords(el) { return (el?.textContent || '').trim().split(/\s+/).map((t) => t.split(',').map(Number)).filter((c) => c.length >= 2 && isFinite(c[0]) && isFinite(c[1])).map((c) => [c[0], c[1]]); }
function parseKML(txt) {
  const doc = new DOMParser().parseFromString(txt, 'application/xml');
  const sites = [], feats = [];
  for (const p of doc.getElementsByTagName('Placemark')) {
    if (p.getElementsByTagName('visibility')[0]?.textContent?.trim() === '0') continue; // 隱藏資料夾（未達兩路交會）不匯入
    const name = p.getElementsByTagName('name')[0]?.textContent?.trim() || '';
    const props = {}; for (const d of p.getElementsByTagName('Data')) props[d.getAttribute('name')] = d.getElementsByTagName('value')[0]?.textContent;
    for (const ls of p.getElementsByTagName('LineString')) {
      const c = kmlCoords(ls.getElementsByTagName('coordinates')[0]); if (c.length > 1) feats.push(normFeature({ type: 'LineString', coordinates: c }, name, props));
    }
    const pt = p.getElementsByTagName('Point')[0];
    if (pt) {
      const c = kmlCoords(pt.getElementsByTagName('coordinates')[0])[0]; if (!c) continue;
      const m = name.match(/^\s*(\d+)\.\s*(.+)$/);
      if (!m && /少祖|太祖|父母|入首|過峽|水口|祖山|outlet|peak/i.test(name)) feats.push(normFeature({ type: 'Point', coordinates: c }, name, props));
      else sites.push({ name: m ? '#' + m[1] + ' ' + m[2] : name, '名次': m ? m[1] : '', lat: c[1], lon: c[0] });
    }
  }
  return { sites, feats };
}
function parseGeoJSON(txt) {
  const g = JSON.parse(txt), list = g.type === 'FeatureCollection' ? g.features : g.type === 'Feature' ? [g] : [];
  const sites = [], feats = [];
  for (const f of list) {
    if (!f || !f.geometry) continue;
    const p = f.properties || {}, name = p.name || p.label || p['名稱'] || '';
    const isSite = f.geometry.type === 'Point' && (p.kind === 'site' || (!p.kind && !WATER_RE.test(name) && !MTN_RE.test(name) && name !== '穴'));
    if (isSite) { const [lon, lat] = f.geometry.coordinates; const k = siteKeyOf(name, p); const nm = String(p['鄉鎮'] || name).replace(/^\s*#?\d+\.\s*/, ''); const s = { ...p, name: p._name || (k ? '#' + k + ' ' : '') + nm, '名次': k, lat, lon }; delete s._name; delete s.kind; sites.push(s); }
    else feats.push(normFeature(f.geometry, name, p));
  }
  return { sites, feats };
}
// 讀 zip（不靠外部函式庫：讀中央目錄，deflate 用瀏覽器內建 DecompressionStream）
async function unzip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf), td = new TextDecoder();
  let eo = -1; for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eo = i; break; }
  if (eo < 0) throw new Error('不是有效的 zip 檔');
  const n = dv.getUint16(eo + 10, true); let p = dv.getUint32(eo + 16, true); const out = [];
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
    if (name.endsWith('/') || /(^|\/)(__MACOSX|\.)/.test(name)) continue;
    const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), raw = u8.subarray(ds, ds + csize);
    out.push({ name, get: async () => method === 0 ? td.decode(raw) : method === 8 ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() : (() => { throw new Error(name + ' 壓縮格式不支援'); })() });
  }
  return out;
}
function parseAny(name, txt) {
  const t0 = txt.trimStart();
  if (/\.(geo)?json$/i.test(name) || t0.startsWith('{')) return parseGeoJSON(txt);
  if (/\.kml$/i.test(name) || t0.startsWith('<')) return parseKML(txt);
  return { sites: parseCSV(txt), feats: [] };
}
$('#fSites').onchange = async (e) => {
  const files = [...e.target.files]; if (!files.length) return;
  try {
    const r = { sites: [], feats: [] }; let nf = 0;
    const add = (x) => { r.sites.push(...x.sites); for (const f of x.feats) r.feats.push(f); nf++; };
    for (const file of files) {
      const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
      if (/\.zip$/i.test(file.name) || (head[0] === 0x50 && head[1] === 0x4b)) {
        toast('解壓縮中…');
        const ents = (await unzip(await file.arrayBuffer())).filter((x) => /\.(csv|json|geojson|kml)$/i.test(x.name)).sort((a, b) => a.name.localeCompare(b.name));
        for (const [j, en] of ents.entries()) { toast(`讀取 ${j + 1}/${ents.length}：${en.name.split('/').pop()}`); add(parseAny(en.name, await en.get())); await new Promise((ok) => setTimeout(ok, 30)); }
      } else add(parseAny(file.name, await file.text()));
    }
    const msg = [];
    // 新版全台候選（CSV 帶「v08編號」等版本欄）：名次重編過 → 先移除舊版掃描點與其龍脈，免得新舊編號混在一起。
    // 你自己新增的點、Google 星號踏勘點、大坑專題不動；舊版中你改過的點改名為「舊-編號」保留。
    if (r.sites.some((x) => x['v08編號'] != null && x['v08編號'] !== '')) {
      const scan = (x) => !x.src && !/^(踏勘|大坑|U\d)/.test(String(x['名次'] || '')) && /^\d+$/.test(String(x['名次'] || ''));
      const oldKeys = new Set(S.sites.filter(scan).map((x) => String(x['名次'])));
      S.sites = S.sites.filter((x) => !scan(x) || x.edited).map((x) => (scan(x) ? { ...x, '名次': '舊-' + x['名次'], name: '舊 ' + x.name } : x));
      S.dragons = S.dragons.filter((f) => !oldKeys.has(String(f.properties.site)));
      const ed = store.get('edits', { deleted: [] }); ed.deleted = (ed.deleted || []).filter((d) => !/^\d+$/.test(String(d['名次']))); store.set('edits', ed);
      msg.push(`已換成新版（移除舊版掃描點 ${oldKeys.size} 處）`);
    }
    if (r.sites.length) {
      // 以名次合併：保留 CSV 的詳細欄位
      const byKey = new Map(S.sites.map((s) => [s['名次'] || s.name, s]));
      // 手機上改過的點以手機為準；手機上刪掉的不再加回來（除非匯入的就是修改檔）
      const delKeys = new Set((store.get('edits', { deleted: [] }).deleted || []).map((d) => String(d['名次'])));
      for (const s of r.sites) { const k = s['名次'] || s.name, old = byKey.get(k);
        if (!s._deleted && !s.edited && !s.src && delKeys.has(String(k))) continue;
        if (!s._deleted && old && (old.edited || old.src === 'user') && !s.edited) { byKey.set(k, { ...s, ...old }); continue; }
        if (s._deleted) { byKey.delete(k); S.dragons = S.dragons.filter((f) => String(f.properties.site) !== String(k)); continue; } byKey.set(k, { ...(byKey.get(k) || {}), ...s }); }
      S.sites = [...byKey.values()]; saveSites(); msg.push(`穴位 ${r.sites.length} 處`);
      if (r.sites.some((x) => x._deleted) && !r.feats.length) await idb.set('dragons', S.dragons);
    }
    if (r.feats.length) {
      const keyOf = (f) => f.properties.site + '|' + f.properties.label + '|' + (f.properties.seg || '') + '|' + (f.properties.layer || '') + '|' + JSON.stringify(f.geometry.coordinates[0]);
      // 新檔涵蓋的穴位（分「龍脈水龍」與「護砂」兩組）以新資料取代舊資料，避免新舊版本混在一起
      const grp = (f) => String(f.properties.site) + '|' + (['sand', 'access', 'sight'].includes(f.properties.kind) ? f.properties.kind : 'line');
      const mine = new Set(S.sites.filter((x) => x.routeEdited).map((x) => String(x['名次'])));
      const gone = new Set((store.get('edits', { deleted: [] }).deleted || []).map((d) => String(d['名次'])));
      r.feats = r.feats.filter((f) => !gone.has(String(f.properties.site)) && !(f.properties.kind === 'access' && mine.has(String(f.properties.site)) && !f.properties.edited)); // 手機上刪掉的、改過的路線不被覆蓋
      const fresh = new Set(r.feats.map(grp));
      const m = new Map(S.dragons.filter((f) => !fresh.has(grp(f))).map((f) => [keyOf(f), f])); for (const f of r.feats) m.set(keyOf(f), f);
      S.dragons = segmentDragons([...m.values()]); toast('儲存中…'); await idb.set('dragons', S.dragons);
      const nW = r.feats.filter((f) => f.properties.kind === 'water').length, nM = r.feats.filter((f) => f.properties.kind === 'mtn').length;
      const nS = r.feats.filter((f) => f.properties.kind === 'sand').length;
      const nA = r.feats.filter((f) => f.properties.kind === 'access').length, nT = r.feats.filter((f) => f.properties.kind === 'sight').length;
      msg.push([nM && `山龍 ${nM}`, nW && `水龍 ${nW}`, nS && `護砂 ${nS}`, nA && `踏勘路線 ${nA}`, nT && `反瞻目標 ${nT}`].filter(Boolean).join('、') + ' 筆');
    }
    drawSites(); drawDragons(); renderSiteList(); toast(msg.length ? `已匯入${nf > 1 ? ` ${nf} 個檔：` : ' '}` + msg.join('，') : '檔案裡沒有可用的資料');
  } catch (err) { toast('匯入失敗：' + err.message); }
  e.target.value = '';
};
function drawDragons() {
  map.getSource('dragons')?.setData({ type: 'FeatureCollection', features: S.dragons });
  $('#dragonInfo').textContent = S.dragons.length ? `已載入龍脈 ${S.dragons.length} 筆（山龍 ${S.dragons.filter((f) => f.properties.kind === 'mtn').length}、水龍 ${S.dragons.filter((f) => f.properties.kind === 'water').length}、護砂 ${S.dragons.filter((f) => f.properties.kind === 'sand').length}）` : '尚無龍脈線。匯入含「來龍」「水路」線的 KML 或 GeoJSON 即可。';
}
const SEL = { 'sel-walk-case': ['walk', 'road', 'offroad'], 'sel-walk': ['walk'], 'sel-road': ['road'], 'sel-offroad': ['offroad'], 'sel-slow': ['slow'], 'sel-water-case': ['water'], 'sel-dragon-case': ['dragon'], 'sel-water': ['water'], 'sel-fast': ['fast'], 'sel-wrap': ['wrap'], 'sel-arrow': ['water', 'wrap'], 'sel-sand': ['sand'], 'sel-dragon': ['dragon'] };
function highlightSite(key) {
  const k = ['==', ['to-string', ['get', 'site']], key || '__none__'];
  for (const [id, roles] of Object.entries(SEL)) map.setFilter(id, ['all', k, ['==', ['geometry-type'], 'LineString'], ['in', ['get', 'r'], ['literal', roles]]]);
  map.setFilter('sel-pts', ['all', k, ['==', ['geometry-type'], 'Point'], ['!=', ['get', 'r'], 'sight']]);
  S.selSite = key || '';
}
// 穴位存兩份（localStorage＋IndexedDB），並向瀏覽器申請「永久保存」，避免被系統清掉
function saveSites() { store.set('sites', S.sites); idb.set('sites', S.sites); askPersist(); }
async function askPersist() { try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch {} storageInfo(); }
async function storageInfo() {
  let t = `這支手機已存：穴位 ${S.sites.length} 處、龍脈等線 ${S.dragons.length} 筆。`;
  try { const p = await navigator.storage?.persisted?.(); t += p ? '已設為永久保存。' : '（瀏覽器未同意永久保存，空間不足時可能被清掉）'; } catch {}
  if (window.XLNative) t += '目前是 Android App。'; else if (window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone) t += '目前是主畫面 app。'; else t += '目前是瀏覽器；建議改用加到主畫面的 app（兩邊資料不相通）。';
  const el = $('#storeInfo'); if (el) el.textContent = t;
}
if (!S.sites.length) idb.get('sites').then((v) => { if (Array.isArray(v) && v.length && !S.sites.length) { S.sites = v; store.set('sites', v); drawSites(); renderSiteList(); storageInfo(); } });
else idb.get('sites').then((v) => { if (!Array.isArray(v) || v.length !== S.sites.length) idb.set('sites', S.sites); });
idb.get('dragons').then((d) => { if (Array.isArray(d)) { S.dragons = d.length && !d[0].properties.r ? segmentDragons(d.map((f) => normFeature(f.geometry, f.properties.label, f.properties))) : d; if (S.mapReady) drawDragons(); else S.pendingDragons = true; storageInfo(); if (d.length) askPersist(); } });
$('#bSitesClear').onclick = () => { S.sites = []; saveSites(); S.dragons = []; idb.set('dragons', []); drawSites(); drawDragons(); renderSiteList(); highlightSite(''); };
$('#qSites').oninput = renderSiteList;
function drawSites() {
  map.getSource('sites')?.setData({ type: 'FeatureCollection', features: S.sites.map((s, i) => { const obs = s.type ? s.type === '觀察點' : /觀測點|觀察點/.test(s.name || '') || /反瞻|觀測點/.test(s['細類'] || ''), bare = String(s.name || '').replace(/^#\S+\s*/, '');
    const star = !obs && /^踏勘/.test(String(s['名次'] || '')), sc = star ? (s.type === '水口' || s['類別'] === '水口' ? 'b' : s['類別'] === '穴場' || s.type === '穴場' ? 'g' : 'w') : '';
    return { type: 'Feature', properties: { i, label: s.name, short: obs ? '觀察點 ' + bare.replace(/觀測點|觀察點/, '').trim() : star ? '★' + bare : s.type === '水口' ? '水口 ' + bare : s['名次'] ? '#' + s['名次'] + (s.src === 'user' || s.edited ? ' ' + bare : '') : '', cat: s.type === '水口' ? '水口' : s['類別'] || '', score: +s['分數'] || 0, obs, star, sc }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } }; }) });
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
  const key = String(s['名次'] || ''), mine = key ? S.dragons.filter((f) => String(f.properties.site) === key) : [];
  highlightSite(key);
  // 自動定向：坐山取來龍線上距穴 150–400 m 的點（入首方向），水口取水口點
  const ridges = mine.filter((f) => f.properties.r === 'dragon' && f.geometry.type === 'LineString'), ridge = ridges.find((f) => f.properties.seg === 'near') || ridges[0];
  if (ridge) {
    const cs = ridge.geometry.coordinates, d0 = (c) => dist(S.origin, { lat: c[1], lon: c[0] });
    const near = d0(cs[0]) < d0(cs[cs.length - 1]) ? cs : [...cs].reverse();
    const c = near.find((c) => d0(c) >= 150) || near[near.length - 1];
    S.aims.zuo = { lat: c[1], lon: c[0], az: bearing(S.origin, { lat: c[1], lon: c[0] }), d: d0(c) };
  }
  const sk = mine.find((f) => f.properties.r === 'kou') || mine.find((f) => f.properties.kind === 'water' && f.geometry.type === 'Point');
  if (sk) { const [lon, lat] = sk.geometry.coordinates; S.aims.shui = { lat, lon, az: bearing(S.origin, { lat, lon }), d: dist(S.origin, { lat, lon }) }; }
  if (mine.length) {
    const b = new maplibregl.LngLatBounds([s.lon, s.lat], [s.lon, s.lat]);
    // 只框穴場附近（不含太祖、入幹龍、遠段來龍），且最多約 4 km
    for (const f of mine) {
      if (['taizu', 'gan', 'fork'].includes(f.properties.r) || f.properties.seg === 'far') continue;
      (f.geometry.type === 'Point' ? [f.geometry.coordinates] : f.geometry.coordinates).forEach((c) => { if (dist(S.origin, { lat: c[1], lon: c[0] }) < 4000) b.extend(c); });
    }
    map.fitBounds(b, { padding: 50, pitch: S.overlay ? 0 : 50, maxZoom: 15.5 });
  } else map.flyTo({ center: [s.lon, s.lat], zoom: 15, pitch: S.overlay ? 0 : 55 });
  toast('已設為穴點：' + s.name); updateAll();
}
for (const lid of ['site-pt', 'site-obs', 'site-star']) map.on('click', lid, (e) => {
  if (curPanel === 'pAim' || curPanel === 'pEdit') return;
  const s = S.sites[e.features[0].properties.i];
  const html = `<b>${esc(s.name)}</b><br>${['v0.9 判定', '分數', '海拔', '父母m', '父母距km', '過峽深m', '過峽長m', '少祖m', 'R-P21 平洋轉彎內圈', '水口km', '可達性'].filter((k) => s[k]).map((k) => esc(k) + '：' + esc(s[k])).join('<br>')}<div class="btns"><button class="small" id="popGo">定向</button><button class="small" id="popNav">導航到穴</button><button class="small" id="popLook">反瞻</button><button class="small" id="popChk">現場核對</button></div>`.replace('<div class="btns">', (window.Check?.summary(s) ? `<div class="note" style="color:var(--gold)">金魚嘴：${esc(window.Check.summary(s))}</div>` : '') + '<div class="btns">');
  const pop = new maplibregl.Popup({ maxWidth: '280px' }).setLngLat([s.lon, s.lat]).setHTML(html).addTo(map);
  const si = e.features[0].properties.i;
  pop.getElement().querySelector('#popGo').onclick = () => { pop.remove(); goSite(si); openPanel('pAim'); };
  pop.getElement().querySelector('#popNav').onclick = () => { pop.remove(); goSite(si); window.Field?.nav(); };
  pop.getElement().querySelector('#popLook').onclick = () => { pop.remove(); goSite(si); window.Field?.look(); };
  pop.getElement().querySelector('#popChk').onclick = () => { pop.remove(); window.Check?.open(s); };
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
window.XL = { saveSites, storageInfo, map, S, dist, bearing, esc, toast, norm, declUsed, now, goSite, closePanel, openPanel, store, idb, drawSites, drawDragons, renderSiteList, highlightSite, normFeature, panel: () => curPanel };
setInterval(() => { if (!S.fixedTime) { drawSky(); if (curPanel === 'pSky') renderSky(); } }, 60000);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
