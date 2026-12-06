// 騎車接近提醒：GPS 接近候選穴場時震動、語音、跳卡片（可一鍵導航）。網頁版必須留在畫面上才收得到定位。
{
const X = window.XL, { map, S, dist, bearing, store, toast } = X;
const $ = (q) => document.querySelector(q);
const cfg = Object.assign({ on: false, dist: 2000, which: 'good', voice: true }, store.get('near', {}));
const seen = store.get('nearSeen', {}); // 名次 → 提醒時間（12 小時內不重複）
const R = { watch: null, me: null, prev: null, hd: null, lock: null, cur: null, queue: [] };
const DIR8 = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'], REL8 = ['前方', '右前方', '右方', '右後方', '後方', '左後方', '左方', '左前方'];
const fmt = (d) => (d >= 1000 ? (d / 1000).toFixed(1) + ' 公里' : Math.round(d / 10) * 10 + ' 公尺');
const keyOf = (s) => String(s['名次'] ?? s.name);
const NATIVE = window.XLNative; // Android App：鎖螢幕也能提醒、原生語音
function nativeSync() {
  if (!NATIVE) return;
  try {
    if (!cfg.on) { NATIVE.nearStop(); return; }
    const list = S.sites.filter((s) => isFinite(s.lat) && wanted(s)).map((s) => { const k = keyOf(s); const typ = s.type === '水口' ? '水口' : /^踏勘/.test(k) ? '你的踏勘點' : s.type === '觀察點' ? '觀察點' : '候選穴場';
      return { k, n: s.name, t: typ, s: s['名次'] && !/^踏勘/.test(k) ? String(s['名次']).replace(/^大坑/, '大坑 ') + '號' : String(s.name).replace(/^#\S+\s*/, ''), x: [s['類別'], s['幹枝'], s['分數'] && s['分數'] + ' 分'].filter(Boolean).join('・'), lat: +s.lat, lon: +s.lon }; });
    NATIVE.nearStart(JSON.stringify(list), cfg.dist, !!cfg.voice);
  } catch {}
}

$('#nrOn').checked = cfg.on; $('#nrDist').value = String(cfg.dist); $('#nrWhich').value = cfg.which; $('#nrVoice').checked = cfg.voice;
const saveCfg = () => store.set('near', cfg);
$('#nrDist').onchange = () => { cfg.dist = +$('#nrDist').value; saveCfg(); nativeSync(); check(); };
$('#nrWhich').onchange = () => { cfg.which = $('#nrWhich').value; saveCfg(); nativeSync(); check(); };
$('#nrVoice').onchange = () => { cfg.voice = $('#nrVoice').checked; saveCfg(); nativeSync(); if (cfg.voice) say('語音提醒已開啟'); };
$('#nrOn').onchange = () => { cfg.on = $('#nrOn').checked; saveCfg(); cfg.on ? start(true) : stop(); };

function wanted(s) {
  if (cfg.which === 'all') return true;
  const k = keyOf(s), t = s.type || '';
  if (t === '觀察點' || (!t && /觀測點|觀察點/.test(s.name || ''))) return false;
  if (s.src === 'user' || /^踏勘/.test(k)) return true;
  const two = s['兩路交會']; // 平洋龍此欄空白（不適用）；舊匯入沒有此欄 → 都算
  return two == null || two === '' || /^是/.test(two);
}
async function start(fromTap) {
  if (!navigator.geolocation) { toast('這支手機不支援定位'); return; }
  if (fromTap) {
    try { if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission(); } catch {}
    if (cfg.voice) say('接近提醒已開啟');
  }
  if (R.watch == null) R.watch = navigator.geolocation.watchPosition(onPos, (e) => { $('#nrStat').textContent = '定位失敗：' + e.message; }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  keepAwake(); chip('接近提醒：定位中…'); nativeSync();
  if (NATIVE) $('#nrStat').textContent = 'Android App：鎖螢幕或切到別的 app 也會提醒（通知列會顯示「接近提醒執行中」）。';
}
function stop() {
  if (R.watch != null) navigator.geolocation.clearWatch(R.watch); R.watch = null;
  try { R.lock?.release(); } catch {} R.lock = null; try { NATIVE?.keepAwake(false); } catch {} nativeSync();
  $('#nrChip').classList.add('hidden'); hideCard();
}
async function keepAwake() { if (NATIVE) { try { NATIVE.keepAwake(true); } catch {} return; } try { if ('wakeLock' in navigator && !R.lock && document.visibilityState === 'visible') { R.lock = await navigator.wakeLock.request('screen'); R.lock.addEventListener('release', () => (R.lock = null)); } } catch {} }
document.addEventListener('visibilitychange', () => { if (cfg.on && document.visibilityState === 'visible') keepAwake(); });
function chip(t) { const c = $('#nrChip'); c.textContent = t; c.classList.toggle('hidden', !cfg.on); }
$('#nrChip').onclick = () => X.openPanel('pSites');

function onPos(p) {
  const me = { lat: p.coords.latitude, lon: p.coords.longitude };
  // 行進方向：GPS 有給且在移動就用，否則用前後兩點（相距 25 m 以上）
  if (p.coords.heading != null && !isNaN(p.coords.heading) && (p.coords.speed || 0) > 1.5) R.hd = p.coords.heading;
  else if (R.prev && dist(R.prev, me) > 25) R.hd = bearing(R.prev, me);
  if (!R.prev || dist(R.prev, me) > 25) R.prev = me;
  R.me = me; check();
}
function check() {
  if (!cfg.on || !R.me) return;
  if (NATIVE) try { Object.assign(seen, JSON.parse(NATIVE.nearSeen() || '{}')); } catch {}
  const now = Date.now(), hits = []; let best = null;
  S.sites.forEach((s, i) => {
    if (!isFinite(s.lat) || !wanted(s)) return;
    const d = dist(R.me, s); if (!best || d < best.d) best = { s, i, d };
    if (d <= cfg.dist && !(now - (seen[keyOf(s)] || 0) < 12 * 3600e3)) hits.push({ s, i, d });
  });
  const nm = best ? (best.s['名次'] ? '#' + best.s['名次'] : best.s.name) : '';
  chip(best ? `接近提醒中｜最近 ${nm} ${fmt(best.d)}` : '接近提醒中｜還沒有匯入穴位');
  $('#nrStat').textContent = best ? `定位正常。最近的是 ${best.s.name}，${fmt(best.d)}。` : '定位正常，但還沒有匯入穴位。';
  if (!hits.length) return;
  hits.sort((a, b) => a.d - b.d);
  if (!$('#navCard').classList.contains('hidden')) return; // 正在導航時不打斷
  for (const h of hits) { seen[keyOf(h.s)] = now; try { NATIVE?.nearMark(keyOf(h.s)); } catch {} }
  store.set('nearSeen', seen);
  R.queue = hits.slice(1).concat(R.queue);
  if (!R.cur) show(hits[0]); else R.queue.unshift(hits[0]);
}
function dirText(az) {
  const c = DIR8[Math.round(az / 45) % 8];
  if (R.hd == null) return { short: c + '方', long: `${c}方（${Math.round(az)}°）` };
  const r = REL8[Math.round((((az - R.hd) % 360) + 360) % 360 / 45) % 8];
  return { short: r, long: `${r}（${c}，${Math.round(az)}°）` };
}
function show(h) {
  const s = h.s, k = keyOf(s), az = bearing(R.me, s), dt = dirText(az);
  const typ = s.type === '水口' ? '水口' : /^踏勘/.test(k) ? '你的踏勘點' : s.type === '觀察點' ? '觀察點' : '候選穴場';
  const fs = S.dragons.filter((f) => String(f.properties.site) === k);
  const park = fs.find((f) => f.properties.r === 'park'), walk = fs.find((f) => f.properties.r === 'walk');
  const sub = [];
  sub.push([s['類別'], s['幹枝'], s['分數'] && s['分數'] + ' 分', s['海拔'] && '海拔 ' + s['海拔'] + ' m'].filter(Boolean).join('・'));
  if (park) { const pc = { lat: park.geometry.coordinates[1], lon: park.geometry.coordinates[0] }; sub.push(`下車點離你 ${fmt(dist(R.me, pc))}${park.properties.road ? '（' + park.properties.road + '）' : ''}`); }
  if (walk) { const lo = +walk.properties.last_offroad_m || 0; sub.push(`下車後步行 ${Math.round(+walk.properties.walk_m || 0)} m${lo > 0 ? `，最後 ${Math.round(lo)} m 沒有路` : '，有路到穴邊'}`); }
  if (R.queue.length) sub.push(`附近還有 ${R.queue.length} 處，按「略過」看下一處`);
  R.cur = h;
  $('#nrDir').innerHTML = `${dt.short} ${fmt(h.d)} <small>${dt.long.slice(dt.short.length)}</small>`;
  $('#nrName').textContent = `${typ} ${s.name}`;
  $('#nrSub').textContent = sub.filter(Boolean).join('\n');
  $('#nearCard').classList.remove('hidden');
  try { navigator.vibrate?.([300, 150, 300, 150, 300]); } catch {}
  const spoken = `${dt.short}${fmt(h.d)}，有${typ}${s['名次'] && !/^踏勘/.test(k) ? String(s['名次']).replace(/^大坑/, '大坑 ') + '號' : String(s.name).replace(/^#\S+\s*/, '')}`;
  say(spoken);
  if (document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') {
    navigator.serviceWorker?.ready.then((r) => r.showNotification('尋龍盤：' + typ + ' ' + s.name, { body: `${dt.long} ${fmt(h.d)}`, tag: 'near-' + k, vibrate: [300, 150, 300] })).catch(() => {});
  }
}
function say(t) {
  if (cfg.voice && NATIVE) { try { NATIVE.speak(t); } catch {} return; }
  if (!cfg.voice || !('speechSynthesis' in window)) return;
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'zh-TW'; u.rate = 1; speechSynthesis.speak(u); } catch {}
}
function hideCard() { $('#nearCard').classList.add('hidden'); R.cur = null; }
function next() { hideCard(); const n = R.queue.shift(); if (n && R.me) show({ ...n, d: dist(R.me, n.s) }); }
$('#nrSkip').onclick = next;
$('#nrSee').onclick = () => { const h = R.cur; hideCard(); R.queue = []; if (h) X.goSite(h.i); };
$('#nrGo').onclick = () => { const h = R.cur; hideCard(); R.queue = []; if (!h) return; X.goSite(h.i); window.Field?.nav(); };

if (cfg.on) start(false);
window.Near = { check, state: R, cfg, seen };
}
