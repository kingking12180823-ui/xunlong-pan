// 踏勘引導：導航到穴、離線地圖、反瞻
{
'use strict';
const X = window.XL, $ = (s) => document.querySelector(s), D = Math.PI / 180;
const { map, S, dist, bearing, esc, toast, norm } = X;
const shanOf = (azTrue) => Luopan.read(norm(azTrue - X.declUsed())).di;

// ---------- 高程：直接讀 terrarium 圖磚 ----------
const tileCache = new Map();
function tileImg(z, x, y) {
  const k = z + '/' + x + '/' + y;
  if (!tileCache.has(k)) tileCache.set(k, new Promise((ok) => {
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); ok(g); };
    im.onerror = () => ok(null);
    im.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
  }));
  return tileCache.get(k);
}
async function elevAt(lon, lat) {
  const z = 14, n = 2 ** z, xf = ((lon + 180) / 360) * n, yf = ((1 - Math.log(Math.tan(lat * D) + 1 / Math.cos(lat * D)) / Math.PI) / 2) * n;
  const g = await tileImg(z, Math.floor(xf), Math.floor(yf)); if (!g) return null;
  const px = g.getImageData(Math.min(255, Math.floor((xf % 1) * 256)), Math.min(255, Math.floor((yf % 1) * 256)), 1, 1).data;
  return px[0] * 256 + px[1] + px[2] / 256 - 32768;
}

// ---------- 穴位資料 ----------
function curSite() { return S.sites.find((s) => String(s['名次']) === String(S.selSite)) || null; }
function siteFeats(key) { return S.dragons.filter((f) => String(f.properties.site) === String(key)); }
const COL = { peak: '#f5f5f5', obs: '#c38cff', zu: '#8e1b10', fumu: '#e0533f', long: '#13a05a', hu: '#a77be6', an: '#c9b13a', kou: '#3b9cff', sun: '#ffcc33' };
// 反瞻目標
function lookTargets(site) {
  const out = [], f = siteFeats(site['名次']), o = { lat: site.lat, lon: site.lon };
  const add = (name, c, grp, z) => { const p = { lat: c[1], lon: c[0] }, d = dist(o, p); if (d < 30) return; out.push({ name, lat: p.lat, lon: p.lon, d, az: bearing(o, p), grp, z: z != null && z !== '' ? +z : null, el: undefined }); };
  const sights = f.filter((x) => x.properties.r === 'sight');
  if (sights.length) { // 掃描已算好的反瞻目標（方位、仰角、距離）
    const grpOf = (n) => (/太祖|少祖|入幹/.test(n) ? 'zu' : /父母|入首|過峽/.test(n) ? 'fumu' : /青龍/.test(n) ? 'long' : /白虎/.test(n) ? 'hu' : /案山|朝山/.test(n) ? 'an' : /水口|出山/.test(n) ? 'kou' : 'obs');
    for (const x of sights) { const p = x.properties, c = x.geometry.coordinates; out.push({ name: p.name || p.label, lat: c[1], lon: c[0], d: +p.dist_m || dist(o, { lat: c[1], lon: c[0] }), az: p.bearing != null ? +p.bearing : bearing(o, { lat: c[1], lon: c[0] }), grp: grpOf(p.name || ''), z: p.z, el: p.elev_deg != null ? +p.elev_deg : undefined }); }
  }
  for (const x of sights.length ? [] : f) {
    const p = x.properties, r = p.r, g = x.geometry;
    if (g.type === 'Point') {
      if (r === 'taizu' || r === 'shaozu') add(p.label, g.coordinates, 'zu', p.z);
      else if (r === 'fumu' || r === 'shou' || r === 'xia') add(p.label, g.coordinates, 'fumu', p.z);
      else if (r === 'kou' || r === 'chu') add(p.label, g.coordinates, 'kou', p.z);
      else if (r === 'park') add('下車點', g.coordinates, 'kou', p.z);
    } else if (r === 'sand') {
      const cs = g.coordinates, side = p.side, nm = p.label || p.name || '';
      const c = side === 'front' ? cs[Math.floor(cs.length / 2)] : cs[cs.length - 1]; // 龍虎取砂頭，案朝取中段
      add(nm, c, side === 'left' ? 'long' : side === 'right' ? 'hu' : 'an', p.crest_z);
    }
  }
  // 附近 5 km 的觀測點（如大坑「甲」）
  for (const x of S.dragons) if (x.geometry.type === 'Point' && /觀測點/.test(x.properties.label || '')) {
    const c = x.geometry.coordinates; if (dist(o, { lat: c[1], lon: c[0] }) < 5000 && !out.some((t) => t.name === x.properties.label)) add(x.properties.label, c, 'obs');
  }
  return out;
}

// ---------- 導航到穴 ----------
const nav = { on: false, watch: null, me: null, follow: true, heading: null, mode: X.store.get('navMode', 'driving'), offWarn: 0 };
map.on('load', () => {
  map.addSource('me', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'me-acc', type: 'circle', source: 'me', filter: ['==', ['get', 't'], 'acc'], paint: { 'circle-radius': ['get', 'px'], 'circle-color': '#1d8cff', 'circle-opacity': 0.15 } });
  map.addSource('nav-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'nav-route-case', type: 'line', source: 'nav-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 10 } });
  map.addLayer({ id: 'nav-route', type: 'line', source: 'nav-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1a73e8', 'line-width': 6 } });
  map.addLayer({ id: 'me-line', type: 'line', source: 'me', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#ffcc33', 'line-width': 2.5, 'line-dasharray': [1, 1.5] } });
  map.addLayer({ id: 'me-dot', type: 'circle', source: 'me', filter: ['==', ['get', 't'], 'none'], paint: { 'circle-radius': 8, 'circle-color': '#1d8cff', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
});
const MODE_VERB = () => ({ driving: '開車', 'two-wheeler': '騎機車', bicycling: '騎自行車', walking: '走路' }[nav.mode]);
function navTarget(site) {
  const f = siteFeats(site['名次']);
  const park = f.find((x) => x.properties.r === 'park'), walk = f.find((x) => x.properties.r === 'walk' && /步行路線/.test(x.properties.label)) || f.find((x) => x.properties.r === 'walk');
  const xue = { name: '穴', lat: site.lat, lon: site.lon };
  if (!nav.me || !park) return { stage: park ? '先' + MODE_VERB() + '到下車點' : '直線前往穴場', t: park ? { name: '下車點', lat: park.geometry.coordinates[1], lon: park.geometry.coordinates[0], p: park.properties } : xue, walk };
  const dPark = dist(nav.me, { lat: park.geometry.coordinates[1], lon: park.geometry.coordinates[0] }), dXue = dist(nav.me, xue);
  // 距下車點 300 m 以上、且比下車點離穴還遠 → 先到下車點
  const pk = { lat: park.geometry.coordinates[1], lon: park.geometry.coordinates[0] };
  if (dPark > 300 && dXue > dist(pk, xue)) return { stage: '先' + MODE_VERB() + '到下車點', t: { name: '下車點', ...pk, p: park.properties }, walk };
  return { stage: walk ? '沿步行路線走到穴' : '步行前往穴場', t: xue, walk };
}
// 沿步行路線：找下一個要走向的點（路線上離我最近點再往前 60 m）
function walkAim(walk) {
  const cs = walk.geometry.coordinates; let bi = 0, bd = 1e9;
  cs.forEach((c, i) => { const d = dist(nav.me, { lat: c[1], lon: c[0] }); if (d < bd) { bd = d; bi = i; } });
  let acc = 0, j = bi;
  while (j < cs.length - 1 && acc < 60) { acc += dist({ lat: cs[j][1], lon: cs[j][0] }, { lat: cs[j + 1][1], lon: cs[j + 1][0] }); j++; }
  let rest = 0; for (let k = bi; k < cs.length - 1; k++) rest += dist({ lat: cs[k][1], lon: cs[k][0] }, { lat: cs[k + 1][1], lon: cs[k + 1][0] });
  return { aim: { lat: cs[j][1], lon: cs[j][0] }, off: bd, rest };
}
const fmtD = (m) => (m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 2) + ' km' : Math.round(m) + ' m');
// ---------- 道路逐段導航（有路段：目前位置 → 下車點；只送出這兩點，不送穴位） ----------
const RT = { route: null, to: null, mode: null, busy: false, last: 0, off: 0, said: {}, course: null, prev: null, fail: 0 };
const PROF = { driving: 'car', 'two-wheeler': 'car', bicycling: 'bike', walking: 'foot' };
const MOD = { uturn: '迴轉', 'sharp right': '向右急轉', right: '右轉', 'slight right': '靠右', straight: '直行', 'slight left': '靠左', left: '左轉', 'sharp left': '向左急轉' };
const ARW = { uturn: '⤺', 'sharp right': '↱', right: '↱', 'slight right': '↗', straight: '↑', 'slight left': '↖', left: '↰', 'sharp left': '↰' };
const P = (c) => ({ lat: c[1], lon: c[0] });
function roadName(s) { const n = [s.ref, s.name].filter(Boolean).join(' '); return n ? n.replace(/;/g, '/') : ''; }
function instr(s, i, steps) {
  const m = s.maneuver, mod = MOD[m.modifier] || '', nm = roadName(s);
  switch (m.type) {
    case 'depart': return `出發${nm ? '，沿 ' + nm : ''}`;
    case 'arrive': return '抵達下車點';
    case 'roundabout': case 'rotary': return `進入圓環，從第 ${m.exit || 1} 個出口出去${nm ? '，往 ' + nm : ''}`;
    case 'exit roundabout': case 'exit rotary': return `出圓環${nm ? '，往 ' + nm : ''}`;
    case 'fork': return `岔路${/left/.test(m.modifier) ? '靠左' : '靠右'}${nm ? '，往 ' + nm : ''}`;
    case 'on ramp': return `${mod && mod !== '直行' ? mod : ''}上匝道${nm ? '，往 ' + nm : ''}`;
    case 'off ramp': return `${mod && mod !== '直行' ? mod : ''}下匝道${nm ? '，往 ' + nm : ''}`;
    case 'merge': return `併入${nm || '主線'}`;
    case 'new name': case 'continue': return `${mod && mod !== '直行' ? mod + '，' : ''}繼續${nm ? '走 ' + nm : '直行'}`;
    case 'end of road': return `路底${mod || '轉彎'}${nm ? '，進入 ' + nm : ''}`;
    default: return `${mod || '轉彎'}${nm ? '，進入 ' + nm : ''}`;
  }
}
async function fetchRoute(from, to, mode) {
  const prof = PROF[mode || nav.mode] || 'car', q = `${from.lon.toFixed(6)},${from.lat.toFixed(6)};${to.lon.toFixed(6)},${to.lat.toFixed(6)}?overview=full&geometries=geojson&steps=true&alternatives=false`;
  const urls = [`https://routing.openstreetmap.de/routed-${prof}/route/v1/driving/${q}`];
  if (prof === 'car') urls.push(`https://router.project-osrm.org/route/v1/driving/${q}`);
  for (const u of urls) {
    try { const ac = new AbortController(), t = setTimeout(() => ac.abort(), 12000); const r = await fetch(u, { signal: ac.signal }); clearTimeout(t); if (!r.ok) continue; const j = await r.json(); if (j.code === 'Ok' && j.routes?.[0]) return j.routes[0]; } catch {}
  }
  return null;
}
function prepRoute(r) {
  const line = [], stepAt = []; let acc = 0;
  for (const s of r.legs[0].steps) {
    stepAt.push(acc);
    const cs = s.geometry.coordinates; for (let k = line.length ? 1 : 0; k < cs.length; k++) line.push(cs[k]);
    acc += s.distance;
  }
  const cum = [0]; for (let k = 1; k < line.length; k++) cum.push(cum[k - 1] + dist(P(line[k - 1]), P(line[k])));
  const scale = cum[cum.length - 1] ? acc / cum[cum.length - 1] : 1; for (let k = 0; k < cum.length; k++) cum[k] *= scale;
  return { steps: r.legs[0].steps, stepAt, line, cum, total: acc, dur: r.duration };
}
function locate(R, me) { // 投影到路線：回傳沿線距離與偏離距離
  const kx = 111320 * Math.cos(me.lat * D), ky = 110540; let best = { off: 1e9, along: 0 };
  for (let k = 0; k < R.line.length - 1; k++) {
    const a = R.line[k], b = R.line[k + 1], ax = (a[0] - me.lon) * kx, ay = (a[1] - me.lat) * ky, bx = (b[0] - me.lon) * kx, by = (b[1] - me.lat) * ky;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0, off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < best.off) best = { off, along: R.cum[k] + t * (R.cum[k + 1] - R.cum[k]), k };
  }
  return best;
}
function sayNav(t) { if (window.XLNative) { try { window.XLNative.speak(t); } catch {} return; } try { if (!('speechSynthesis' in window)) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'zh-TW'; speechSynthesis.speak(u); } catch {} }
const spokenD = (m) => (m >= 1000 ? (m / 1000).toFixed(1).replace(/\.0$/, '') + ' 公里' : (m >= 100 ? Math.round(m / 50) * 50 : Math.round(m / 10) * 10) + ' 公尺');
function drawRouteLine() { map.getSource('nav-route')?.setData({ type: 'FeatureCollection', features: RT.route ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: RT.route.line } }] : [] }); }
function clearRoad() { RT.route = null; RT.to = null; RT.said = {}; $('#tbt').classList.add('hidden'); drawRouteLine(); }
async function getRoute(to, why) {
  if (RT.busy || !nav.me) return; RT.busy = true; RT.last = Date.now();
  $('#tbtMain').textContent = why === 'reroute' ? '重新規劃路線中…' : '規劃道路路線中…'; $('#tbt').classList.remove('hidden');
  const r = await fetchRoute(nav.me, to); RT.busy = false;
  if (!r) { RT.fail++; RT.route = null; drawRouteLine(); $('#tbtArrow').textContent = '⚠'; $('#tbtMain').textContent = '取不到道路路線（沒網路或服務忙）'; $('#tbtSub').textContent = '先照箭頭方向，或按「Google 地圖」導航到下車點；稍後會自動再試。'; return; }
  RT.fail = 0; RT.route = prepRoute(r); RT.to = to; RT.mode = nav.mode; RT.said = {}; RT.off = 0; drawRouteLine();
  const first = RT.route.steps[1] ? instr(RT.route.steps[1], 1) : '';
  sayNav(why === 'reroute' ? '已重新規劃路線。' : `開始導航，到下車點 ${spokenD(RT.route.total)}，大約 ${Math.max(1, Math.round(RT.route.dur / 60))} 分鐘。${RT.route.steps.length > 1 ? spokenD(RT.route.stepAt[1]) + '後，' + first : ''}`);
  if (false) map.fitBounds(RT.route.line.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(RT.route.line[0], RT.route.line[0])), { padding: { top: 260, bottom: 120, left: 40, right: 70 }, duration: 800 });
}
// 每次定位更新時呼叫：有路段才用；接近下車點（150 m）就交回原本的步行引導
function roadNav(st) {
  const toPark = st.stage.startsWith('先') && st.t.name === '下車點';
  if (!toPark || dist(nav.me, st.t) < 150) { if (RT.route || !$('#tbt').classList.contains('hidden')) { if (RT.route && toPark) sayNav('快到下車點了，接下來看步行引導。'); clearRoad(); } return false; }
  const to = { lat: st.t.lat, lon: st.t.lon };
  if (!RT.route || RT.mode !== nav.mode || dist(RT.to, to) > 30) { if (!RT.busy && Date.now() - RT.last > (RT.fail ? 30000 : 0)) getRoute(to, 'start'); return true; }
  const R = RT.route, loc = locate(R, nav.me), tol = Math.max(45, (nav.me.acc || 0) * 1.5);
  if (loc.off > tol) { RT.off++; if (RT.off >= 3 && Date.now() - RT.last > 10000) { getRoute(to, 'reroute'); return true; } } else RT.off = 0;
  let i = 0; while (i + 1 < R.steps.length && R.stepAt[i + 1] <= loc.along + 5) i++;
  const nx = R.steps[i + 1], dNext = nx ? R.stepAt[i + 1] - loc.along : R.total - loc.along, cur = R.steps[i];
  const rest = Math.max(0, R.total - loc.along), sec = R.dur * (rest / (R.total || 1)), eta = new Date(Date.now() + sec * 1000);
  const m = nx?.maneuver || { type: 'arrive' };
  $('#tbtArrow').textContent = m.type === 'arrive' ? '🅿' : /roundabout|rotary/.test(m.type) ? '⟳' : ARW[m.modifier] || '↑';
  $('#tbtMain').textContent = `${fmtD(Math.max(0, dNext))}　${nx ? instr(nx, i + 1) : '抵達下車點'}`;
  $('#tbtSub').textContent = `${roadName(cur) ? '目前：' + roadName(cur) + '　' : ''}剩 ${fmtD(rest)}・約 ${Math.max(1, Math.round(sec / 60))} 分・${String(eta.getHours()).padStart(2, '0')}:${String(eta.getMinutes()).padStart(2, '0')} 到${loc.off > tol ? `\n⚠ 偏離路線 ${Math.round(loc.off)} m` : ''}`;
  $('#tbt').classList.remove('hidden');
  // 語音：依交通方式在幾個距離各念一次
  const TH = { driving: [800, 250, 50], 'two-wheeler': [600, 200, 40], bicycling: [300, 100, 25], walking: [120, 30] }[nav.mode] || [500, 150, 40];
  if (nx) for (const th of TH) { const k = (i + 1) + '-' + th; if (dNext <= th && !RT.said[k]) { for (const t2 of TH) if (t2 >= th) RT.said[(i + 1) + '-' + t2] = 1; sayNav(th === TH[TH.length - 1] ? instr(nx, i + 1) : `${spokenD(dNext)}後，${instr(nx, i + 1)}`); break; } }
  return true;
}
let xueZ = null;
function renderNav() {
  const site = curSite(); if (!site || !nav.on) return;
  const st = navTarget(site);
  const hasPark = !!siteFeats(site['名次']).find((x) => x.properties.r === 'park');
  $('#nvGoogle').textContent = `Google 地圖${{ driving: '開車', 'two-wheeler': '騎機車', bicycling: '騎自行車', walking: '步行' }[nav.mode]}到下車點`;
  $('#nvGoogle').classList.toggle('on', st.stage.startsWith('先') && !RT.route && RT.fail > 0);
  $('#navStage').textContent = `#${site['名次']} ${site.name.replace(/^#\S+\s*/, '')}｜${st.stage}`;
  if (!nav.me) { $('#navDist').textContent = '定位中…'; $('#navSub').textContent = '請允許位置權限，到空曠處 GPS 較準。'; return; }
  $('#navCard').classList.toggle('road', roadNav(st) && !!RT.route);
  let aim = st.t, extra = '';
  if (st.t.name === '穴' && st.walk) {
    const w = walkAim(st.walk); aim = w.aim; extra = `\n離路線 ${Math.round(w.off)} m，路線剩 ${fmtD(w.rest)}`;
    if (w.off > 50 && Date.now() - nav.offWarn > 60000) { nav.offWarn = Date.now(); toast(`偏離路線 ${Math.round(w.off)} m，請照箭頭回到線上`); try { navigator.vibrate?.(400); } catch {} }
    // 目前在有路段還是無路越野段
    const segs = siteFeats(site['名次']).filter((x) => x.properties.r === 'road' || x.properties.r === 'offroad');
    let best = null, bd = 1e9;
    for (const sg of segs) for (const c of sg.geometry.coordinates) { const d = dist(nav.me, { lat: c[1], lon: c[0] }); if (d < bd) { bd = d; best = sg; } }
    if (best && bd < 80) extra += best.properties.r === 'road' ? '\n目前：有路段（綠實線）' : '\n目前：無路越野段（紅虛線），沿稜線自己開路';
  }
  const lo = st.walk?.properties?.last_offroad_m;
  if (lo != null && +lo > 0) extra = `\n⚠ 最後 ${Math.round(+lo)} m 沒有路，要沿稜線自己開路` + extra;
  else if (st.walk && lo != null) extra = '\n有路可到穴邊' + extra;
  const d = dist(nav.me, st.t), az = bearing(nav.me, aim);
  $('#navDist').textContent = fmtD(d);
  const dz = nav.me.alt != null && xueZ != null && st.t.name === '穴' ? `　高差 ${Math.round(xueZ - nav.me.alt) > 0 ? '+' : ''}${Math.round(xueZ - nav.me.alt)} m` : '';
  const hint = st.t.p ? `\n${st.t.p.drive_note && st.t.p.road && String(st.t.p.drive_note).startsWith(st.t.p.road) ? st.t.p.drive_note : [st.t.p.road, st.t.p.drive_note].filter(Boolean).join('，')}` : '';
  $('#navSub').textContent = `往 ${az.toFixed(0)}°（${shanOf(az)}）${dz}　GPS ±${Math.round(nav.me.acc)} m${extra}${hint}${st.walk?.properties?.note ? '\n' + st.walk.properties.note.replace(/^最後\s*\d+\s*m\s*沒有路，要沿稜線自己開路/, '').replace(/^（/, '（').trim() : (!st.walk && st.t.name === '穴' ? '\n建議沿稜線走，避開谷底竹林陡坡' : '')}`;
  const hdg = nav.heading != null ? nav.heading : map.getBearing();
  $('#navPtr').style.transform = `rotate(${az - hdg}deg)`;
  if (d < 15 && st.t.name === '穴' && !nav.arrived) { nav.arrived = true; toast('已到穴場！可以開「反瞻」'); try { navigator.vibrate?.([200, 100, 200]); } catch {} }
  // 地圖：我的位置、精度圈、到目標的連線
  const mpp = 156543.03 * Math.cos(nav.me.lat * D) / 2 ** map.getZoom();
  map.getSource('me')?.setData({ type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { t: 'acc', px: Math.max(8, nav.me.acc / mpp) }, geometry: { type: 'Point', coordinates: [nav.me.lon, nav.me.lat] } },
    { type: 'Feature', properties: { t: 'line' }, geometry: { type: 'LineString', coordinates: [[nav.me.lon, nav.me.lat], [st.t.lon, st.t.lat]] } },
    { type: 'Feature', properties: { t: 'me' }, geometry: { type: 'Point', coordinates: [nav.me.lon, nav.me.lat] } }] });
}
function onPos(p) {
  nav.me = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, alt: p.coords.altitude };
  // 行進方向：移動中用 GPS 航向，否則用前後兩點
  if (p.coords.heading != null && !isNaN(p.coords.heading) && (p.coords.speed || 0) > 1.5) RT.course = p.coords.heading;
  else if (RT.prev && dist(RT.prev, nav.me) > 15) RT.course = bearing(RT.prev, nav.me);
  if (!RT.prev || dist(RT.prev, nav.me) > 15) RT.prev = nav.me;
  // 跟隨：有道路路線時像車用導航，地圖轉成行進方向朝上、斜視
  // 地圖跟隨交給 follow.js（行進方向朝上、拉地圖暫停、10 秒自動回來）
  renderNav();
}
function navHeading(ev) {
  if (ev.alpha == null && typeof ev.webkitCompassHeading !== 'number') return;
  let h = null;
  if (typeof ev.webkitCompassHeading === 'number') h = ev.webkitCompassHeading;
  else if (ev.absolute && ev.alpha != null) h = norm(360 - ev.alpha);
  if (h == null) return;
  nav.heading = norm(h + (+S.decl) + (S.cal || 0)); // 轉成真方位
  if (nav.on) renderNav();
}
async function askOrientation() {
  try { if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') { const r = await DeviceOrientationEvent.requestPermission(); if (r !== 'granted') return false; } } catch { return false; }
  if (!askOrientation.on) { addEventListener('deviceorientationabsolute', onOri, true); addEventListener('deviceorientation', onOri, true); askOrientation.on = true; }
  return true;
}
function onOri(ev) { navHeading(ev); lookOri(ev); }
async function startNav() {
  const site = curSite(); if (!site) { toast('請先在「穴位」選一個穴'); return; }
  X.closePanel(); nav.on = true; nav.arrived = false; $('#navCard').classList.remove('hidden');
  window.Follow?.set('heading', true); $('#nvFollow').classList.add('on');
  xueZ = null; elevAt(site.lon, site.lat).then((z) => { xueZ = z; renderNav(); });
  if (!nav.me && S.me) nav.me = { ...S.me }; // 先用地圖藍點的位置，不用等 GPS 第一筆
  askOrientation();
  if (!navigator.geolocation) { toast('這支手機不支援定位'); return; }
  if (nav.watch == null) nav.watch = navigator.geolocation.watchPosition(onPos, (e) => toast('定位失敗：' + e.message), { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  renderNav();
}
function endNav() {
  nav.on = false; $('#navCard').classList.add('hidden'); clearRoad(); try { speechSynthesis.cancel(); } catch {}
  if (nav.watch != null) { navigator.geolocation.clearWatch(nav.watch); nav.watch = null; }
  map.getSource('me')?.setData({ type: 'FeatureCollection', features: [] });
}
$('#nvFollow').onclick = () => { const on = window.Follow?.mode !== 'heading'; window.Follow?.set(on ? 'heading' : 'center'); $('#nvFollow').classList.toggle('on', on); };
$('#nvEnd').onclick = endNav;
document.querySelectorAll('#nvMode button').forEach((b) => { b.classList.toggle('on', b.dataset.m === nav.mode); b.onclick = () => { nav.mode = b.dataset.m; X.store.set('navMode', nav.mode); document.querySelectorAll('#nvMode button').forEach((x) => x.classList.toggle('on', x === b)); renderNav(); }; });
// 有路段交給 Google 地圖：從目前位置到下車點（沒有下車點就到穴旁），只在按下時才送出座標
$('#nvGoogle').onclick = () => {
  const site = curSite(); if (!site) return;
  const park = siteFeats(site['名次']).find((x) => x.properties.r === 'park');
  if (!park) { toast('這個穴沒有下車點資料，不交給 Google（避免送出穴位座標）'); return; }
  const d = park.geometry.coordinates;
  const u = new URL('https://www.google.com/maps/dir/');
  u.searchParams.set('api', '1');
  if (nav.me) u.searchParams.set('origin', nav.me.lat.toFixed(6) + ',' + nav.me.lon.toFixed(6));
  u.searchParams.set('destination', (+d[1]).toFixed(6) + ',' + (+d[0]).toFixed(6));
  u.searchParams.set('travelmode', nav.mode);
  if (window.XLNative) window.XLNative.openExternal(u.toString()); else window.open(u.toString(), '_blank');
  toast('到了下車點再回到這裡，沿綠線、紅虛線走到穴');
};
$('#nvLook').onclick = () => startLook();
$('#bNav').onclick = startNav;


// ---------- 離線地圖：穴場周圍 ±2.5 km、z12–16 ----------
const BASE_URLS = {
  topo: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://b.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'],
  sat: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
  osm: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
  emap: ['https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}'],
};
const DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
function tilesAround(lat, lon, km, z0, z1) {
  const out = [], dLat = km / 111, dLon = km / (111 * Math.cos(lat * D));
  for (let z = z0; z <= z1; z++) {
    const n = 2 ** z, tx = (lo) => Math.floor(((lo + 180) / 360) * n), ty = (la) => Math.floor(((1 - Math.log(Math.tan(la * D) + 1 / Math.cos(la * D)) / Math.PI) / 2) * n);
    for (let x = tx(lon - dLon); x <= tx(lon + dLon); x++) for (let y = ty(lat + dLat); y <= ty(lat - dLat); y++) out.push([z, x, y]);
  }
  return out;
}
$('#nvOff').onclick = async () => {
  const site = curSite(); if (!site) return;
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) { toast('要從主畫面的 app 開啟（https）才能離線'); return; }
  const base = X.store.get('base', 'topo'), urls = [];
  for (const [z, x, y] of tilesAround(site.lat, site.lon, 2.5, 12, 16)) { const list = BASE_URLS[base]; if (list) urls.push(list[(x + y) % list.length].replace('{z}', z).replace('{x}', x).replace('{y}', y)); }
  for (const [z, x, y] of tilesAround(site.lat, site.lon, 3, 10, 14)) urls.push(DEM_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y));
  let done = 0, bad = 0; const btn = $('#nvOff');
  for (let i = 0; i < urls.length; i += 6) {
    await Promise.all(urls.slice(i, i + 6).map((u) => fetch(u, { mode: 'cors' }).then((r) => { if (!r.ok) bad++; }).catch(() => bad++).finally(() => { done++; })));
    btn.textContent = `下載中 ${done}/${urls.length}`;
  }
  btn.textContent = '下載離線地圖'; toast(`離線地圖完成 ${done - bad}/${urls.length} 張（${base === 'topo' ? '地形圖' : base}底圖＋地形）`);
};

// ---------- 反瞻 ----------
const lk = { on: false, targets: [], o: null, oz: null, head: null, pitch: 0, manual: 0, sky: true, when: null, stream: null };
function lookOri(ev) {
  if (!lk.on) return;
  if (ev.beta == null || (ev.alpha == null && typeof ev.webkitCompassHeading !== 'number')) return; // 沒有感測器（電腦）時忽略空事件
  const a = (ev.alpha || 0) * D, b = (ev.beta || 0) * D, g = (ev.gamma || 0) * D;
  // 後鏡頭方向 = -(R 第三欄)，R = Rz(α)Rx(β)Ry(γ)
  const vx = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
  const vy = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
  const vz = -Math.cos(b) * Math.cos(g);
  lk.pitch = Math.asin(Math.max(-1, Math.min(1, vz))) / D;
  let hMag = null;
  if (typeof ev.webkitCompassHeading === 'number') hMag = ev.webkitCompassHeading; // iOS：直立時即為鏡頭朝向
  else if (ev.absolute) hMag = norm(Math.atan2(vx, vy) / D);
  if (hMag != null) lk.head = norm(hMag + (+S.decl) + (S.cal || 0));
}
async function startLook() {
  const site = curSite(); if (!site) { toast('請先在「穴位」選一個穴'); return; }
  X.closePanel(); lk.on = true; $('#lookView').classList.remove('hidden');
  lk.o = { lat: site.lat, lon: site.lon, name: site.name };
  if (nav.me && dist(nav.me, lk.o) < 60) lk.o = { ...nav.me, name: '我的位置' }; // 已在穴上就用 GPS
  lk.targets = lookTargets(site);
  try { const pk = await window.Peaks?.near({ lat: site.lat, lon: site.lon }, 20000, 30); for (const p of pk || []) if (!lk.targets.some((t) => t.name === p.n)) lk.targets.push({ name: p.n, lat: p.lat, lon: p.lon, d: p.d, az: bearing({ lat: site.lat, lon: site.lon }, p), grp: 'peak', z: p.z, el: undefined }); } catch {}
  $('#lkHead').textContent = '計算仰角中…';
  lk.oz = (await elevAt(lk.o.lon, lk.o.lat)) ?? 0;
  await Promise.all(lk.targets.map(async (t) => { if (t.z == null && t.el === undefined) t.z = await elevAt(t.lon, t.lat); }));
  for (const t of lk.targets) if (t.el === undefined) t.el = t.z == null ? null : Math.atan2(t.z - (lk.oz + 1.6) - (t.d * t.d) / (2 * 6371000) * 0.87, t.d) / D; // 含地球曲率與折射
  askOrientation(); renderTable(); loop();
}
function endLook() {
  lk.on = false; $('#lookView').classList.add('hidden');
  if (lk.stream) { lk.stream.getTracks().forEach((t) => t.stop()); lk.stream = null; $('#lkCam').classList.remove('on'); }
}
function skyNow() {
  const t = lk.when || new Date(), p = lk.o, out = [];
  const s = Astro.sun(t, p.lat, p.lon); out.push({ name: '太陽', az: s.az, el: s.alt, col: COL.sun, r: 13 });
  if (lk.sky) for (const b of Astro.stars(t, p.lat, p.lon)) if (b.alt > -2) out.push({ name: b.name, az: b.az, el: b.alt, col: b.color, r: Math.max(3, 7 - b.mag) });
  return out;
}
function loop() {
  if (!lk.on) return;
  const cv = $('#ar'), W = cv.clientWidth, H = cv.clientHeight, k = devicePixelRatio || 1;
  if (cv.width !== W * k) { cv.width = W * k; cv.height = H * k; }
  const g = cv.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, W, H);
  const head = lk.head != null ? lk.head : lk.manual, pitch = lk.head != null ? lk.pitch : 0;
  const fov = +$('#lkFov').value, ppd = W / fov, cx = W / 2, cy = H * 0.45;
  const X_ = (az) => cx + (((az - head + 540) % 360) - 180) * ppd, Y_ = (el) => cy - (el - pitch) * ppd;
  if (!lk.stream) { g.fillStyle = '#0d0a08'; g.fillRect(0, 0, W, H); }
  // 地平線與方位刻度
  const hy = Y_(0); g.strokeStyle = '#ffffff88'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, hy); g.lineTo(W, hy); g.stroke();
  g.font = '600 13px system-ui'; g.textAlign = 'center'; g.fillStyle = '#fff';
  for (let a = Math.floor((head - fov) / 15) * 15; a <= head + fov; a += 15) {
    const x = X_(a); if (x < -20 || x > W + 20) continue;
    g.fillStyle = '#ffffffcc'; g.fillRect(x - 0.5, hy - 6, 1, 12);
    g.fillStyle = '#ffd65a'; g.fillText(shanOf(norm(a)), x, hy + 22);
    g.fillStyle = '#ffffff99'; g.fillText(String(norm(Math.round(a))), x, hy + 38);
  }
  const boxes = [];
  const mark = (t, col, r, label) => {
    const x = X_(t.az), y = Y_(t.el ?? 0); if (x < -60 || x > W + 60) return;
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = 2; g.strokeStyle = '#000'; g.stroke();
    if (!label) return;
    g.font = '700 14px system-ui'; const w = g.measureText(label).width + 6;
    let ly = y - r - 6;
    for (let i = 0; i < 8 && boxes.some((b) => Math.abs(b.x - x) < (b.w + w) / 2 && Math.abs(b.y - ly) < 17); i++) ly -= 18;
    boxes.push({ x, y: ly, w });
    if (ly < y - r - 7) { g.strokeStyle = col; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y - r); g.lineTo(x, ly + 3); g.stroke(); }
    g.lineWidth = 4; g.strokeStyle = '#000'; g.strokeText(label, x, ly); g.fillStyle = '#fff'; g.fillText(label, x, ly);
  };
  for (const s of skyNow()) mark(s, s.col, s.r, s.name === '太陽' || /北斗|天樞|北極/.test(s.name) || ppd > 9 ? s.name : '');
  for (const t of lk.targets) {
    mark(t, COL[t.grp] || '#fff', 9, `${t.name.replace(/（.*/, '')} ${t.az.toFixed(0)}°${t.el != null ? (t.el >= 0 ? ' ↑' : ' ↓') + Math.abs(t.el).toFixed(1) + '°' : ''}`);
    const x = X_(t.az); if (x >= 0 && x <= W) { g.strokeStyle = (COL[t.grp] || '#fff') + 'aa'; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(x, Y_(t.el ?? 0) + 10); g.lineTo(x, hy); g.stroke(); g.setLineDash([]); }
  }
  g.strokeStyle = '#ff3b1f'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx - 14, cy); g.lineTo(cx + 14, cy); g.moveTo(cx, cy - 14); g.lineTo(cx, cy + 14); g.stroke();
  $('#lkHead').textContent = lk.head != null ? `鏡頭 ${head.toFixed(0)}°（${shanOf(head)}）　仰 ${pitch.toFixed(1)}°` : `手指左右拖動看四周　${head.toFixed(0)}°（${shanOf(head)}）`;
  requestAnimationFrame(loop);
}
function renderTable() {
  const rows = [...lk.targets].sort((a, b) => a.az - b.az).map((t) => `<tr><td><span class="dot" style="background:${COL[t.grp]}"></span>${esc(t.name)}</td><td class="n">${t.az.toFixed(1)}°</td><td>${esc(shanOf(t.az))}</td><td class="n">${t.el != null ? t.el.toFixed(1) + '°' : '—'}</td><td class="n">${fmtD(t.d)}</td></tr>`).join('');
  $('#lkTable').innerHTML = `<p class="note">站在 ${esc(lk.o.name)}（約 ${Math.round(lk.oz)} m）。方位為真北。</p><table><thead><tr><th>目標</th><th>方位</th><th>山</th><th>仰角</th><th>距離</th></tr></thead><tbody>${rows || '<tr><td colspan="5">這個穴位沒有匯入龍脈、護砂資料</td></tr>'}</tbody></table>`;
}
// 手指拖動（沒有方位感測時）
let dragX = null;
$('#ar').addEventListener('pointerdown', (e) => { dragX = e.clientX; });
addEventListener('pointerup', () => { dragX = null; });
$('#ar').addEventListener('pointermove', (e) => { if (dragX == null || lk.head != null) return; lk.manual = norm(lk.manual - (e.clientX - dragX) / ($('#ar').clientWidth / +$('#lkFov').value)); dragX = e.clientX; });
$('#lkCam').onclick = async () => {
  if (lk.stream) { lk.stream.getTracks().forEach((t) => t.stop()); lk.stream = null; $('#lkCam').classList.remove('on'); return; }
  try { lk.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); $('#cam').srcObject = lk.stream; $('#lkCam').classList.add('on'); }
  catch (e) { toast('無法開相機：' + e.message); }
};
$('#lkSky').onclick = () => { lk.sky = !lk.sky; $('#lkSky').classList.toggle('on', lk.sky); };
$('#lkList').onclick = () => { const tb = $('#lkTable'); if (tb.dataset.v !== 'list') { renderTable(); tb.dataset.v = 'list'; tb.classList.remove('hidden'); } else tb.classList.toggle('hidden'); };
// ---------- 星斗引導 ----------
const JIUXING = { 天樞: '貪狼', 天璇: '巨門', 天璣: '祿存', 天權: '文曲', 玉衡: '廉貞', 開陽: '武曲', 搖光: '破軍' };
const SIXIANG = { 東方蒼龍: '東方蒼龍七宿，地上對應左邊的青龍砂', 南方朱雀: '南方朱雀七宿，地上對應前方的案山、朝山', 西方白虎: '西方白虎七宿，地上對應右邊的白虎砂', 北方玄武: '北方玄武七宿，地上對應後方的靠山（玄武）' };
function meaning(name, grp) {
  if (grp === '北斗') return `北斗「${JIUXING[name]}」星。《撼龍經》用北斗九星替山形命名，看它時，對照祖山、父母山是不是${JIUXING[name]}的形體`;
  if (name === '北極星') return '北極（北辰）是紫微垣的中樞，天上不動的軸心。坐北的穴，看它和來龍是否一線';
  if (grp === '太陽') return '日影定方位；看太陽此刻是否照在穴、向首上';
  if (SIXIANG[grp]) return SIXIANG[grp].split('，')[0] + '之一';
  return '亮星，可當方位參考';
}
function directions(site) {
  const out = [];
  const fc = [site['面向°'], site.facing].find((v) => v != null && v !== '' && isFinite(+v));
  let zuo = fc != null ? norm(+fc + 180) : S.aims.zuo?.az; // 掃描資料的穴面向優先，其次用來龍入首
  const src = fc != null ? '依掃描的穴面向' : '依來龍入首';
  if (zuo != null) { out.push({ k: `坐山（${src}）`, az: zuo }); out.push({ k: '向首（朝向）', az: norm(zuo + 180) }); }
  if (S.aims.shui) out.push({ k: '水口', az: S.aims.shui.az });
  return out;
}
function starGuide() {
  const site = curSite(); if (!site) return '';
  const p = lk.o, t0 = lk.when || new Date(), dirs = directions(site);
  const start = new Date(t0); if (!lk.when && start.getHours() >= 6 && start.getHours() < 17) start.setHours(17, 0, 0, 0); // 白天就從傍晚算起，夜裡從現在算起
  const sunFn = Astro.starFn('太陽', p.lat, p.lon), night = (t) => sunFn(t).alt < -12;
  const names = Astro.STARS.map((x) => x[0]);
  const grpOf = Object.fromEntries(Astro.STARS.map((x) => [x[0], x[1]]));
  const hm = (d) => d.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  let html = `<p class="note"><b>怎麼看：</b>① 白天先到穴上，用反瞻核對山水方位。② 天黑後約 1 小時（天文暗）再開反瞻，手機對準下面列的方位。③ 等星升到列出的高度，看它是不是正好落在坐山、朝山或水口的山頭上。④ 在天成象，在地成形：東方蒼龍對左邊青龍砂、西方白虎對右邊白虎砂、南方朱雀對前方案山朝山、北方玄武對後方靠山。⑤ 只列仰角 45° 以下、天黑後的星，剛好壓在山頭上的最好認。</p>`;
  if (!dirs.length) html += '<p class="note">這個穴還沒有坐向資料。請先在「定向」點出朝山，或匯入含來龍線的資料。</p>';
  for (const d of dirs) {
    const r = Luopan.read(norm(d.az - X.declUsed()));
    const hits = [];
    for (const n of names) {
      const fn = Astro.starFn(n, p.lat, p.lon);
      for (const c of Astro.crossings(fn, d.az, start, 24, 4)) if (c.alt > 3 && c.alt <= 45 && night(c.t)) hits.push({ n, t: c.t, alt: c.alt, how: '經過' });
      for (const x of Astro.riseSet(fn, start, 24)) if (Math.abs(((x.az - d.az + 540) % 360) - 180) < 4 && night(x.t)) hits.push({ n, t: x.t, alt: 0, how: x.rise ? '從這個方位升起' : '在這個方位落下' });
    }
    hits.sort((a, b) => a.t - b.t);
    const seen = new Set(), pick = hits.filter((h) => !seen.has(h.n) && seen.add(h.n)).slice(0, 6);
    html += `<div class="card"><b>${esc(d.k)}　${d.az.toFixed(1)}°　${esc(r.di)}山</b>　盤上配宿：${esc(r.xiu)}宿<br>` +
      (pick.length ? pick.map((h) => `★ <b>${esc(h.n)}</b>　${esc(hm(h.t))} ${esc(h.how)}${h.alt > 0 ? `，仰角 ${h.alt.toFixed(0)}°` : ''}<br><span class="note">${esc(meaning(h.n, grpOf[h.n]))}</span>`).join('<br>') : '<span class="note">這一夜沒有列管的星經過這個方位（或都在白天）。可以改日期再看。</span>') + '</div>';
  }
  html += `<p class="note">北斗與九星：天樞＝貪狼、天璇＝巨門、天璣＝祿存、天權＝文曲、玉衡＝廉貞、開陽＝武曲、搖光＝破軍（輔弼兩星不在七星內）。配宿依地支配宿，是大略位置；實際星位以上面算出的時刻為準。</p>`;
  return html;
}
$('#lkGuide').onclick = () => {
  const tb = $('#lkTable');
  if (!tb.classList.contains('hidden') && tb.dataset.v === 'guide') { tb.classList.add('hidden'); return; }
  tb.innerHTML = '計算中…'; tb.dataset.v = 'guide'; tb.classList.remove('hidden');
  setTimeout(() => { tb.innerHTML = starGuide(); }, 30);
};

$('#lkClose').onclick = endLook;
$('#lkWhen').onchange = (e) => { lk.when = e.target.value ? new Date(e.target.value) : null; };
$('#lkNow').onclick = () => { lk.when = null; $('#lkWhen').value = ''; };
$('#lkFov').oninput = (e) => { $('#lkFovV').textContent = e.target.value + '°'; };
$('#bLook').onclick = startLook;

window.Field = { nav: startNav, look: startLook, elevAt, lookTargets, fetchRoute, prepRoute, locate, instr, roadName, sayNav, spokenD, fmtD, ARW, get navOn() { return nav.on; } };
}
