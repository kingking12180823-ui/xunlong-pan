// 一般導航（比照 Google 地圖）：搜尋地址／地名、地圖長按、貼座標或 Google 連結 → 道路逐段導航；沿途穴場、過峽、水口標示＋必要時輕提醒。
{
'use strict';
const X = window.XL, { map, S, dist, bearing, esc, toast, store } = X;
const $ = (q) => document.querySelector(q);
const G = { on: false, dest: null, mode: store.get('goMode', store.get('navMode', 'driving')), route: null, busy: false, last: 0, off: 0, said: {}, fail: 0, along: [], alerted: {}, alertT: null, cfgAlert: store.get('goAlert', true) };
const F = () => window.Field;
const fmtD = (m) => (m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' km' : Math.round(m) + ' m');

// ---- 按鈕、卡片 ----
const btn = document.createElement('button'); btn.id = 'goBtn'; btn.textContent = '導航'; document.body.append(btn);
btn.onclick = () => (G.on ? $('#goCard').scrollIntoView() : X.openPanel('pGo'));
$('#goMode').querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.m === G.mode); b.onclick = () => { G.mode = b.dataset.m; store.set('goMode', G.mode); $('#goMode').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); if (G.on) { G.route = null; getRoute('start'); } }; });
$('#goAlertOn').checked = G.cfgAlert; $('#goAlertOn').onchange = (e) => { G.cfgAlert = e.target.checked; store.set('goAlert', G.cfgAlert); };

// ---- 搜尋 ----
async function geocode(q) {
  const c = window.Follow?.me || S.me || { lat: map.getCenter().lat, lon: map.getCenter().lng };
  const tries = [
    async () => { const u = new URL('https://nominatim.openstreetmap.org/search'); Object.entries({ q, format: 'jsonv2', countrycodes: 'tw', 'accept-language': 'zh-TW', limit: 8 }).forEach(([k, v]) => u.searchParams.set(k, v)); const j = await (await fetch(u)).json(); return j.map((r) => ({ name: r.name || r.display_name.split(',')[0], addr: r.display_name, lat: +r.lat, lon: +r.lon })); },
    async () => { const u = new URL('https://photon.komoot.io/api/'); Object.entries({ q, limit: 8, lat: c.lat.toFixed(2), lon: c.lon.toFixed(2) }).forEach(([k, v]) => u.searchParams.set(k, v)); const j = await (await fetch(u)).json(); return j.features.filter((f) => f.properties.countrycode === 'TW').map((f) => ({ name: f.properties.name || '', addr: [f.properties.city, f.properties.district, f.properties.street, f.properties.housenumber].filter(Boolean).join(' '), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] })); },
  ];
  for (const t of tries) { try { const r = await t(); if (r.length) return r; } catch {} }
  return [];
}
function parseCoord(t) {
  t = t.trim();
  let m = t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || t.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || t.match(/[?&](?:q|query|destination|ll|daddr)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/) || t.match(/^(-?\d{1,2}\.\d+)\s*[,，\s]\s*(-?\d{2,3}\.\d+)$/);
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
  const r = await geocode(q);
  showResults(r);
}
function showResults(r) {
  $('#goRes').innerHTML = r.length ? r.map((x, i) => `<div class="site" data-i="${i}"><span>${esc(x.name)}<br><small>${esc(x.addr)}</small></span><small>${(() => { const me = window.Follow?.me || S.me; return me ? fmtD(dist(me, x)) : ''; })()}</small></div>`).join('') : '<p class="note">找不到。鄉間門牌在開放地圖常缺，可改打地名、在地圖上長按，或貼上 Google 地圖的座標。</p>';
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
  const X_ = X.panel(); if (X_ === 'pEdit' || X_ === 'pAim') return;
  try { navigator.vibrate?.(30); } catch {}
  const pop = new maplibregl.Popup({ maxWidth: '240px' }).setLngLat(ll).setHTML(`<b>這個點</b><br><small>${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}</small><div class="btns"><button class="small" id="lpGo">導航到這裡</button></div>`).addTo(map);
  pop.getElement().querySelector('#lpGo').onclick = () => { pop.remove(); setDest({ name: `地圖上的點 ${ll.lat.toFixed(4)}, ${ll.lng.toFixed(4)}`, lat: ll.lat, lon: ll.lng }); };
}

// ---- 目的地與路線 ----
map.on('load', () => {
  map.addSource('go-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addSource('go-along', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const before = map.getLayer('site-pt') ? 'site-pt' : undefined;
  map.addLayer({ id: 'go-route-case', type: 'line', source: 'go-route', filter: ['==', ['get', 't'], 'route'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 11 } }, before);
  map.addLayer({ id: 'go-route', type: 'line', source: 'go-route', filter: ['==', ['get', 't'], 'route'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1a73e8', 'line-width': 7 } }, before);
  map.addLayer({ id: 'go-band', type: 'line', source: 'go-route', filter: ['==', ['get', 't'], 'route'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1a73e8', 'line-opacity': 0.07, 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 10, 30, 15, 900] } }, 'go-route-case');
  map.addLayer({ id: 'go-along', type: 'symbol', source: 'go-along', layout: { 'icon-image': 'i-ring', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'text-field': ['get', 'lbl'], 'text-size': 13, 'text-offset': [0, -1.7], 'text-anchor': 'bottom', 'text-allow-overlap': false, 'text-optional': true, 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#000', 'text-halo-color': '#ffe14d', 'text-halo-width': 2 } });
  map.addLayer({ id: 'go-dest', type: 'symbol', source: 'go-route', filter: ['==', ['get', 't'], 'dest'], layout: { 'icon-image': 'i-dest', 'icon-anchor': 'bottom', 'icon-allow-overlap': true } });
  map.on('click', 'go-along', (e) => { const p = e.features[0].properties; if (p.i !== '' && p.i != null && +p.i >= 0) X.goSite(+p.i); });
});
function setDest(d) {
  X.closePanel();
  const rec = store.get('goRecent', []).filter((x) => dist(x, d) > 30); rec.unshift({ name: d.name, lat: d.lat, lon: d.lon }); store.set('goRecent', rec.slice(0, 8));
  G.dest = d; G.on = true; G.route = null; G.said = {}; G.alerted = {}; G.fail = 0;
  $('#goAlongBtn').classList.add('hidden'); $('#goAlongList').classList.add('hidden'); $('#goCard').classList.remove('hidden'); $('#goTo').textContent = '→ ' + d.name; $('#goMain').textContent = '規劃路線中…'; $('#goSub').textContent = ''; $('#goArrow').textContent = '…';
  window.Follow?.start(); window.Follow?.set('heading', true);
  draw(); if (window.Follow?.me) getRoute('start'); else $('#goMain').textContent = '定位中…';
}
function draw() {
  const f = [];
  if (G.route) f.push({ type: 'Feature', properties: { t: 'route' }, geometry: { type: 'LineString', coordinates: G.route.line } });
  if (G.dest) f.push({ type: 'Feature', properties: { t: 'dest' }, geometry: { type: 'Point', coordinates: [G.dest.lon, G.dest.lat] } });
  map.getSource('go-route')?.setData({ type: 'FeatureCollection', features: f });
  map.getSource('go-along')?.setData({ type: 'FeatureCollection', features: G.along.map((a) => ({ type: 'Feature', properties: { lbl: a.lbl, i: a.i ?? -1 }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } })) });
}
async function getRoute(why) {
  const me = window.Follow?.me; if (!me || G.busy || !G.dest) return;
  G.busy = true; G.last = Date.now();
  const r = await F().fetchRoute(me, G.dest, G.mode); G.busy = false;
  if (!r) { G.fail++; $('#goArrow').textContent = '⚠'; $('#goMain').textContent = '取不到道路路線（沒網路或服務忙）'; $('#goSub').textContent = '可按「Google 地圖」，或稍後自動再試。'; return; }
  G.fail = 0; G.route = F().prepRoute(r); G.said = {}; G.off = 0;
  alongSites(); draw();
  const n = G.along.filter((a) => a.kind === 'site').length;
  F().sayNav(why === 'reroute' ? '已重新規劃路線。' : `開始導航，全程 ${F().spokenD(G.route.total)}，大約 ${Math.max(1, Math.round(G.route.dur / 60))} 分鐘。${n ? '沿途有 ' + n + ' 處穴場。' : ''}`);
  step();
}
// 沿途 1 km 內的穴場（不含觀察點）、與過峽／水口
function alongSites() {
  const R = G.route, out = [];
  const side = (loc, p) => { const a = R.line[loc.k], b = R.line[loc.k + 1] || a; const cr = (b[0] - a[0]) * (p.lat - a[1]) - (b[1] - a[1]) * (p.lon - a[0]); return cr > 0 ? '左' : '右'; };
  S.sites.forEach((s, i) => {
    if (!isFinite(s.lat) || s.type === '觀察點' || /觀測點|觀察點/.test(s.name || '')) return;
    if (Math.abs(s.lat - R.line[0][1]) > 2 && Math.abs(s.lat - R.line[R.line.length - 1][1]) > 2) return;
    const loc = F().locate(R, s); if (loc.off > 1000) return;
    const star = /^踏勘/.test(String(s['名次'] || '')), kou = s.type === '水口' || s['類別'] === '水口';
    const good = star || s.src === 'user' || (!kou && (s['兩路交會'] == null || s['兩路交會'] === '' || /^是/.test(s['兩路交會'])));
    const nm = star ? '★' + String(s.name).replace(/^#\S+\s*/, '') : kou ? '水口 ' + String(s.name).replace(/^#\S+\s*/, '') : '#' + s['名次'];
    out.push({ kind: kou ? 'kou' : 'site', i, lat: s.lat, lon: s.lon, along: loc.along, off: loc.off, side: side(loc, s), good: good && !kou, lbl: nm, desc: [s['類別'], s['幹枝'], s['分數'] && s['分數'] + ' 分'].filter(Boolean).join('・') });
  });
  for (const f of S.dragons || []) {
    const r = f.properties.r; if (f.geometry.type !== 'Point' || (r !== 'xia' && r !== 'kou')) continue;
    const c = f.geometry.coordinates, p = { lat: c[1], lon: c[0] }; const loc = F().locate(G.route, p); if (loc.off > 1000) continue;
    if (out.some((o) => dist(o, p) < 60)) continue;
    out.push({ kind: r, lat: p.lat, lon: p.lon, along: loc.along, off: loc.off, side: side(loc, p), good: false, lbl: (r === 'xia' ? '過峽' : '水口') + ' #' + f.properties.site, desc: f.properties.label || '' });
  }
  G.along = out.sort((a, b) => a.along - b.along);
  renderAlong();
}
function renderAlong(here = 0) {
  const ahead = G.along.filter((a) => a.along > here - 50);
  const ns = ahead.filter((a) => a.kind === 'site').length, nx = ahead.filter((a) => a.kind === 'xia').length, nk = ahead.filter((a) => a.kind === 'kou').length;
  $('#goAlongBtn').classList.toggle('hidden', !G.route);
  $('#goAlongBtn').textContent = ahead.length ? `沿途：穴場 ${ns}${nx ? '・過峽 ' + nx : ''}${nk ? '・水口 ' + nk : ''} ▸` : '沿途 1 km 內沒有穴場';
  $('#goAlongList').innerHTML = ahead.map((a) => `<div class="site" data-i="${a.i ?? -1}" data-lat="${a.lat}" data-lon="${a.lon}"><span><b>${esc(a.lbl)}</b> <small>${esc(a.desc)}</small></span><small>${fmtD(Math.max(0, a.along - here))} 後・${a.side}側 ${fmtD(a.off)}</small></div>`).join('');
}
$('#goAlongBtn').onclick = () => $('#goAlongList').classList.toggle('hidden');
$('#goAlongList').onclick = (e) => { const el = e.target.closest('.site'); if (!el) return; window.Follow?.set('off', true); map.flyTo({ center: [+el.dataset.lon, +el.dataset.lat], zoom: 15 }); toast('看完按右邊定位鈕回到跟隨'); };

// ---- 每次定位：逐段指示、偏離重算、沿途提醒 ----
window.Follow?.onPos(() => { if (G.on) step(); });
function step() {
  const me = window.Follow?.me; if (!G.on || !me) return;
  if (!G.route) { if (!G.busy && Date.now() - G.last > (G.fail ? 30000 : 0)) getRoute('start'); return; }
  const R = G.route, loc = F().locate(R, me), tol = Math.max(45, (me.acc || 0) * 1.5);
  if (dist(me, G.dest) < 40) { F().sayNav('已到達目的地'); $('#goArrow').textContent = '🏁'; $('#goMain').textContent = '已到達'; $('#goSub').textContent = G.dest.name; return; }
  if (loc.off > tol) { G.off++; if (G.off >= 3 && Date.now() - G.last > 10000) { getRoute('reroute'); return; } } else G.off = 0;
  let i = 0; while (i + 1 < R.steps.length && R.stepAt[i + 1] <= loc.along + 5) i++;
  const nx = R.steps[i + 1], dNext = nx ? R.stepAt[i + 1] - loc.along : R.total - loc.along, cur = R.steps[i];
  const rest = Math.max(0, R.total - loc.along), sec = R.dur * (rest / (R.total || 1)), eta = new Date(Date.now() + sec * 1000);
  const m = nx?.maneuver || { type: 'arrive' };
  $('#goArrow').textContent = m.type === 'arrive' ? '🏁' : /roundabout|rotary/.test(m.type) ? '⟳' : F().ARW[m.modifier] || '↑';
  $('#goMain').textContent = `${fmtD(Math.max(0, dNext))}　${nx ? F().instr(nx, i + 1).replace('抵達下車點', '抵達') : '抵達目的地'}`;
  $('#goSub').textContent = `${F().roadName(cur) ? F().roadName(cur) + '　' : ''}剩 ${fmtD(rest)}・${Math.max(1, Math.round(sec / 60))} 分・${String(eta.getHours()).padStart(2, '0')}:${String(eta.getMinutes()).padStart(2, '0')} 到${loc.off > tol ? `　⚠ 偏離 ${Math.round(loc.off)} m` : ''}`;
  const TH = { driving: [800, 250, 50], 'two-wheeler': [600, 200, 40], bicycling: [300, 100, 25], walking: [120, 30] }[G.mode] || [500, 150, 40];
  if (nx) for (const th of TH) { const k = (i + 1) + '-' + th; if (dNext <= th && !G.said[k]) { for (const t2 of TH) if (t2 >= th) G.said[(i + 1) + '-' + t2] = 1; const tx = F().instr(nx, i + 1).replace('抵達下車點', '抵達目的地'); F().sayNav(th === TH[TH.length - 1] ? tx : `${F().spokenD(dNext)}後，${tx}`); break; } }
  renderAlong(loc.along);
  // 沿途提醒：只提醒「前方 1 km 內、兩路交會的穴場或你的踏勘點」；一聲短音＋一行小橫幅，不講長語音、不動地圖；同時只一則
  if (G.cfgAlert && $('#goAlert').classList.contains('hidden')) {
    const a = G.along.find((x) => x.good && !G.alerted[x.lbl] && x.along - loc.along > 0 && x.along - loc.along <= 1000);
    if (a) { G.alerted[a.lbl] = 1; $('#goAlertTxt').innerHTML = `前方 <b>${fmtD(a.along - loc.along)}</b>・${a.side}側 ${fmtD(a.off)}：<b>${esc(a.lbl)}</b> <small>${esc(a.desc)}</small>`; $('#goAlert').classList.remove('hidden'); $('#goAlert').dataset.i = a.i; beep(); clearTimeout(G.alertT); G.alertT = setTimeout(() => $('#goAlert').classList.add('hidden'), 25000); }
  }
}
function beep() { try { const ac = beep.ac || (beep.ac = new (window.AudioContext || window.webkitAudioContext)()); const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(0.0001, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.35); o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.4); navigator.vibrate?.(80); } catch {} }
$('#goAlertX').onclick = () => $('#goAlert').classList.add('hidden');
$('#goAlertSee').onclick = () => { const i = +$('#goAlert').dataset.i; $('#goAlert').classList.add('hidden'); if (i >= 0) { window.Follow?.set('off', true); X.goSite(i); toast('看完按右邊定位鈕回到跟隨'); } };
$('#goEnd').onclick = () => { G.on = false; G.dest = null; G.route = null; G.along = []; draw(); $('#goCard').classList.add('hidden'); $('#goAlert').classList.add('hidden'); try { speechSynthesis.cancel(); } catch {} window.Follow?.set('center', true); };
$('#goGoogle').onclick = () => {
  if (!G.dest) return; const u = new URL('https://www.google.com/maps/dir/'); u.searchParams.set('api', '1');
  const me = window.Follow?.me; if (me) u.searchParams.set('origin', me.lat.toFixed(6) + ',' + me.lon.toFixed(6));
  u.searchParams.set('destination', G.dest.lat.toFixed(6) + ',' + G.dest.lon.toFixed(6)); u.searchParams.set('travelmode', G.mode);
  if (window.XLNative) window.XLNative.openExternal(u.toString()); else window.open(u.toString(), '_blank');
};
window.Go = { setDest };
}
