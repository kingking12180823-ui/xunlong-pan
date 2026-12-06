// 編輯模式：新增／移動／刪除穴位與觀察點、改名稱類別備註、修改步行路線（有路／無路）。只存本機，可匯出。
{
const { map, S, dist, esc, toast, store, idb } = window.XL;
const $ = (q) => document.querySelector(q);
const XL = window.XL;
const E = { tool: 'sel', sel: -1, pin: null, delArm: 0, route: null, undo: [] };
const log = store.get('edits', { deleted: [] });
const HINT = {
  sel: '點地圖上的穴位或觀察點來選取，再改名稱、類別、備註，或移動、刪除。',
  穴場: '點地圖上要新增穴場的位置。', 觀察點: '點地圖上要新增觀察點的位置。', 水口: '點地圖上要新增水口的位置。',
};
const keyOf = (s) => String(s?.['名次'] ?? '');
const bare = (s) => String(s.name || '').replace(/^#\S+\s*/, '');
const typeOf = (s) => s.type || (/觀測點|觀察點/.test(s.name || '') ? '觀察點' : '穴場');
const feats = (k) => S.dragons.filter((f) => String(f.properties.site) === String(k));

// ---------- 儲存與復原 ----------
let saveT = 0;
async function save(dragons) {
  XL.saveSites(); store.set('edits', log);
  if (dragons) { clearTimeout(saveT); toast('儲存中…'); await idb.set('dragons', S.dragons); toast('已存在這支手機'); }
  XL.drawSites(); if (dragons) XL.drawDragons(); renderCount();
}
function snap(k) { E.undo.push({ sites: S.sites.map((o) => ({ ...o })), k, f: k != null ? feats(k) : null, del: log.deleted.slice() }); if (E.undo.length > 30) E.undo.shift(); }
$('#edUndo').onclick = async () => {
  const u = E.undo.pop(); if (!u) { toast('沒有可復原的修改'); return; }
  endRoute(); dropPin();
  S.sites = u.sites; log.deleted = u.del;
  if (u.k != null) S.dragons = S.dragons.filter((f) => String(f.properties.site) !== String(u.k)).concat(u.f);
  E.sel = -1; showForm(); await save(u.k != null); XL.highlightSite(S.selSite); toast('已復原');
};

// ---------- 工具列 ----------
function setTool(t) {
  E.tool = t; document.querySelectorAll('#edTool button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
  $('#edHint').textContent = HINT[t]; map.getCanvas().style.cursor = t === 'sel' ? '' : 'crosshair';
}
$('#edTool').onclick = (e) => { const b = e.target.closest('button'); if (!b || E.route) return; dropPin(); setTool(b.dataset.t); };

XL.panelHook = (p) => {
  $('#sheet').classList.toggle('edit', p === 'pEdit');
  if (p === 'pEdit') { setTool('sel'); const i = S.sites.findIndex((o) => S.selSite && keyOf(o) === String(S.selSite)); if (i >= 0 && E.sel < 0) E.sel = i; showForm(); renderCount(); reveal(); }
  else { endRoute(); dropPin(); map.getCanvas().style.cursor = ''; }
};

map.on('click', (e) => {
  if (XL.panel() !== 'pEdit' || E.route) return;
  if (E.tool === 'sel') {
    // 用螢幕距離找最近的點（3D 地形下比查圖層準），28 px 內算點到
    let bi = -1, bd = 28 * 28; const bb = map.getBounds();
    S.sites.forEach((o, i) => { if (!bb.contains([o.lon, o.lat])) return; const q = map.project([o.lon, o.lat]), d = (q.x - e.point.x) ** 2 + (q.y - e.point.y) ** 2; if (d < bd) { bd = d; bi = i; } });
    dropPin(); E.sel = bi; showForm();
    if (bi >= 0) XL.highlightSite(keyOf(S.sites[bi]));
    return;
  }
  // 新增
  snap(null);
  const n = 1 + Math.max(0, ...S.sites.map((s) => +(/^U(\d+)$/.exec(keyOf(s)) || [0, 0])[1]));
  const k = 'U' + n, t = E.tool;
  S.sites.push({ name: `#${k} 新${t}`, '名次': k, type: t, '類別': t === '穴場' ? '自訂穴場' : t, lat: +e.lngLat.lat.toFixed(6), lon: +e.lngLat.lng.toFixed(6), src: 'user', edited: true });
  E.sel = S.sites.length - 1; save(false); XL.renderSiteList(); setTool('sel'); showForm(); XL.highlightSite(k);
  toast(`已新增${t} ${k}，可在下方改名稱`); setTimeout(() => $('#edName').select(), 50);
});

// 選到的點被下方面板蓋住時，把地圖往上移
function reveal() {
  const s = S.sites[E.sel]; if (!s) return;
  const y = map.project([s.lon, s.lat]).y, top = $('#sheet').getBoundingClientRect().top;
  if (y > top - 40 || y < 60) map.easeTo({ center: [s.lon, s.lat], offset: [0, -(window.innerHeight - top) / 2 - 20], duration: 400 });
}
// ---------- 表單 ----------
function showForm() {
  const s = S.sites[E.sel];
  $('#edForm').classList.toggle('hidden', !s);
  if (!s) return;
  $('#edName').value = bare(s); $('#edType').value = typeOf(s); $('#edNote').value = s['備註'] || s.note || '';
  const k = keyOf(s), w = feats(k).find((f) => f.properties.r === 'walk');
  $('#edPos').textContent = `${k ? '#' + k + '　' : ''}${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}${s.src === 'user' ? '　（自己新增）' : s.edited ? '　（已修改）' : ''}${w ? `\n步行路線 ${Math.round(+w.properties.walk_m || 0)} m，最後無路 ${Math.round(+w.properties.last_offroad_m || 0)} m` : '\n尚無步行路線'}`;
  $('#edRoute').textContent = w ? '編輯步行路線' : '畫步行路線';
  $('#edRoute').disabled = !k; E.delArm = 0; $('#edDel').textContent = '刪除';
}
$('#edSave').onclick = () => {
  const s = S.sites[E.sel]; if (!s) return;
  snap(null);
  const k = keyOf(s), nm = $('#edName').value.trim() || '未命名', t = $('#edType').value;
  s.name = (k ? '#' + k + ' ' : '') + nm; s.type = t; s['備註'] = $('#edNote').value.trim();
  if (s.src === 'user' && /^自訂|^水口$|^觀察點$/.test(s['類別'] || '')) s['類別'] = t === '穴場' ? '自訂穴場' : t;
  s.edited = true; save(false); XL.renderSiteList(); showForm(); toast('已套用');
};
$('#edMove').onclick = () => {
  const s = S.sites[E.sel]; if (!s) return;
  if (E.pin) { dropPin(); return; }
  const el = document.createElement('div'); el.className = 'edpin';
  E.pin = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([s.lon, s.lat]).addTo(map);
  $('#edMove').textContent = '完成移動'; $('#edMove').classList.add('on');
  toast('按住虛線圈拖到新位置，放開就存');
  E.pin.on('dragend', () => {
    const p = E.pin.getLngLat(); snap(null);
    s.lat = +p.lat.toFixed(6); s.lon = +p.lng.toFixed(6); s.edited = true; save(false); showForm();
    $('#edMove').textContent = '完成移動'; $('#edMove').classList.add('on');
    toast(`已移到 ${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}`);
  });
};
function dropPin() { if (E.pin) { E.pin.remove(); E.pin = null; } $('#edMove').textContent = '移動'; $('#edMove').classList.remove('on'); }
$('#edDel').onclick = async () => {
  const s = S.sites[E.sel]; if (!s) return;
  if (Date.now() - E.delArm > 4000) { E.delArm = Date.now(); $('#edDel').textContent = '再按一次確定刪除'; return; }
  const k = keyOf(s); snap(k || null); dropPin();
  S.sites.splice(E.sel, 1);
  const shared = k && S.sites.some((o) => keyOf(o) === k);
  if (k && !shared) S.dragons = S.dragons.filter((f) => String(f.properties.site) !== k);
  if (s.src !== 'user') log.deleted.push({ '名次': k, name: s.name, lat: s.lat, lon: s.lon });
  E.sel = -1; showForm(); XL.highlightSite(''); await save(!!k && !shared); XL.renderSiteList(); toast('已刪除（可按「復原」）');
};

// ---------- 步行路線 ----------
const M = (a, b) => dist({ lat: a[1], lon: a[0] }, { lat: b[1], lon: b[0] });
function segDist(p, a, b) { // 點到線段距離（局部平面，m）
  const kx = 111320 * Math.cos(p[1] * Math.PI / 180), ky = 110540;
  const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky, bx = (b[0] - p[0]) * kx, by = (b[1] - p[1]) * ky;
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
function nearTag(mid, segs) {
  let best = 'O', bd = 1e9;
  for (const f of segs) { const c = f.geometry.coordinates; for (let i = 0; i < c.length - 1; i++) { const d = segDist(mid, c[i], c[i + 1]); if (d < bd) { bd = d; best = f.properties.r === 'road' ? 'R' : 'O'; } } }
  return best;
}
function ensureLayers() {
  if (map.getSource('ed-route')) return;
  map.addSource('ed-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'ed-case', type: 'line', source: 'ed-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 8 } });
  map.addLayer({ id: 'ed-road', type: 'line', source: 'ed-route', filter: ['==', ['get', 't'], 'R'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#13a05a', 'line-width': 5 } });
  map.addLayer({ id: 'ed-off', type: 'line', source: 'ed-route', filter: ['==', ['get', 't'], 'O'], layout: { 'line-join': 'round' }, paint: { 'line-color': '#e0251b', 'line-width': 5, 'line-dasharray': [1.4, 1] } });
}
// 起點預設：地圖中心若在 1.5 km 內用中心，否則放在穴南方約 130 m，再自己拖
function startNear(xue) { const c = map.getCenter(), d = M([c.lng, c.lat], xue); return d > 30 && d < 1500 ? [c.lng, c.lat] : [xue[0], xue[1] - 0.0012]; }
$('#edRoute').onclick = () => {
  const s = S.sites[E.sel], k = keyOf(s); if (!s || !k) return;
  dropPin();
  const f = feats(k), walk = f.find((x) => x.properties.r === 'walk' && /步行路線/.test(x.properties.label)) || f.find((x) => x.properties.r === 'walk');
  const park = f.find((x) => x.properties.r === 'park'), xue = [s.lon, s.lat];
  let cs, tags;
  if (walk && walk.geometry.coordinates.length > 1) {
    cs = walk.geometry.coordinates.map((c) => [c[0], c[1]]);
    if (M(cs[0], xue) < M(cs[cs.length - 1], xue)) cs.reverse();
    const segs = f.filter((x) => x.properties.r === 'road' || x.properties.r === 'offroad');
    const st = walk.properties.segs;
    tags = typeof st === 'string' && st.length === cs.length - 1 ? [...st] : cs.slice(1).map((c, i) => segs.length ? nearTag([(c[0] + cs[i][0]) / 2, (c[1] + cs[i][1]) / 2], segs) : 'O');
    if (cs.length === 2 && M(cs[0], cs[1]) < 5) { // 穴在路邊：拉開一點方便拖
      cs[0] = startNear(xue);
    }
  } else {
    const p0 = park && M(park.geometry.coordinates, xue) > 5 ? park.geometry.coordinates : startNear(xue);
    cs = [[p0[0], p0[1]], xue]; tags = ['O'];
  }
  E.route = { k, cs, tags, tool: 'drag', mk: [] };
  ensureLayers(); $('#edForm').classList.add('hidden'); $('#edRouteBox').classList.remove('hidden');
  document.querySelectorAll('#edTool button').forEach((b) => (b.disabled = true));
  setRTool('drag'); drawRoute();
  // 平面俯視比較好拖；路線放在面板上方
  const pb = window.innerHeight - $('#sheet').getBoundingClientRect().top + 40;
  map.fitBounds(cs.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(cs[0], cs[0])), { padding: { top: 90, bottom: Math.max(60, pb), left: 50, right: 70 }, maxZoom: 17, pitch: 0, duration: 0 });
};
function setRTool(t) { if (!E.route) return; E.route.tool = t; document.querySelectorAll('#edRTool button').forEach((b) => b.classList.toggle('on', b.dataset.t === t)); drawRoute(); }
$('#edRTool').onclick = (e) => { const b = e.target.closest('button'); if (b) setRTool(b.dataset.t); };
function routeInfo() {
  const r = E.route; let w = 0, rd = 0, last = 0, tail = true;
  for (let i = r.tags.length - 1; i >= 0; i--) { const d = M(r.cs[i], r.cs[i + 1]); w += d; if (r.tags[i] === 'R') { rd += d; tail = false; } else if (tail) last += d; }
  return { walk_m: Math.round(w), road_m: Math.round(rd), offroad_m: Math.round(w - rd), last_offroad_m: Math.round(last) };
}
const RHINT = { drag: '按住節點拖曳。P＝下車點，穴＝終點（終點跟著穴位，不能拖）。', tog: '點每段中間的「有／無」切換：綠實線＝有路，紅虛線＝無路越野。', add: '點每段中間的「＋」在那裡加一個節點。', del: '點要刪的節點（下車點和穴不能刪）。' };
function drawRoute() {
  const r = E.route; if (!r) return;
  map.getSource('ed-route').setData({ type: 'FeatureCollection', features: r.tags.map((t, i) => ({ type: 'Feature', properties: { t }, geometry: { type: 'LineString', coordinates: [r.cs[i], r.cs[i + 1]] } })) });
  for (const m of r.mk) m.remove(); r.mk = [];
  const n = r.cs.length;
  r.cs.forEach((c, i) => {
    const el = document.createElement('div'); el.className = 'edv' + (i === 0 || i === n - 1 ? ' end' : '');
    if (i === 0) { el.className = 'edm pk'; el.textContent = 'P'; el.style.background = '#1d5fd1'; }
    if (i === n - 1) { el.className = 'edm xe'; el.textContent = '穴'; el.style.background = '#b8322a'; }
    const m = new maplibregl.Marker({ element: el, draggable: r.tool === 'drag' && i < n - 1 }).setLngLat(c).addTo(map);
    m.on('drag', () => { const p = m.getLngLat(); r.cs[i] = [p.lng, p.lat]; map.getSource('ed-route').setData({ type: 'FeatureCollection', features: r.tags.map((t, j) => ({ type: 'Feature', properties: { t }, geometry: { type: 'LineString', coordinates: [r.cs[j], r.cs[j + 1]] } })) }); });
    m.on('dragend', () => drawRoute());
    if (r.tool === 'del' && i > 0 && i < n - 1) el.addEventListener('click', (ev) => { ev.stopPropagation(); r.cs.splice(i, 1); r.tags.splice(i, 1); drawRoute(); });
    r.mk.push(m);
  });
  if (r.tool === 'tog' || r.tool === 'add') r.tags.forEach((t, i) => {
    const a = r.cs[i], b = r.cs[i + 1], el = document.createElement('div');
    el.className = 'edm ' + (t === 'R' ? 'road' : 'off'); el.textContent = r.tool === 'add' ? '＋' : t === 'R' ? '有' : '無';
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (r.tool === 'tog') r.tags[i] = t === 'R' ? 'O' : 'R';
      else { r.cs.splice(i + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); r.tags.splice(i, 0, t); }
      drawRoute();
    });
    r.mk.push(new maplibregl.Marker({ element: el }).setLngLat([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]).addTo(map));
  });
  const ri = routeInfo();
  $('#edRouteInfo').textContent = `${RHINT[r.tool]}\n共 ${ri.walk_m} m：有路 ${ri.road_m} m、無路 ${ri.offroad_m} m，最後無路 ${ri.last_offroad_m} m。`;
}
function endRoute() {
  if (!E.route) return;
  for (const m of E.route.mk) m.remove(); E.route = null;
  map.getSource('ed-route')?.setData({ type: 'FeatureCollection', features: [] });
  $('#edRouteBox').classList.add('hidden'); document.querySelectorAll('#edTool button').forEach((b) => (b.disabled = false)); showForm();
}
$('#edRCancel').onclick = endRoute;
$('#edRSave').onclick = async () => {
  const r = E.route; if (!r) return;
  const k = r.k, s = S.sites[E.sel], old = feats(k);
  snap(k);
  const ri = routeInfo(), oldWalk = old.find((x) => x.properties.r === 'walk'), oldPark = old.find((x) => x.properties.r === 'park');
  const cs = r.cs.map((c) => [+c[0].toFixed(6), +c[1].toFixed(6)]);
  const base = { site: k, kind: 'access', edited: true };
  const out = [];
  const pp = { ...(oldPark?.properties || {}), ...base, name: '下車點' }; delete pp.r; delete pp.label;
  out.push(XL.normFeature({ type: 'Point', coordinates: cs[0] }, '下車點', pp));
  const wp = { ...(oldWalk?.properties || {}), ...base, name: '步行路線', ...ri, segs: r.tags.join(''), edited_at: new Date().toISOString().slice(0, 16) }; delete wp.r; delete wp.label;
  out.push(XL.normFeature({ type: 'LineString', coordinates: cs }, '步行路線', wp));
  let i = 0;
  while (i < r.tags.length) {
    let j = i; while (j + 1 < r.tags.length && r.tags[j + 1] === r.tags[i]) j++;
    const seg = cs.slice(i, j + 2), nm = r.tags[i] === 'R' ? '有路段' : '無路越野段';
    out.push(XL.normFeature({ type: 'LineString', coordinates: seg }, nm, { ...base, name: nm, length_m: Math.round(seg.slice(1).reduce((a, c, q) => a + M(seg[q], c), 0)) }));
    i = j + 1;
  }
  S.dragons = S.dragons.filter((f) => !(String(f.properties.site) === k && f.properties.kind === 'access')).concat(out);
  if (s) { s.edited = true; s.routeEdited = true; }
  endRoute(); await save(true); XL.highlightSite(k);
  toast(`路線已存：${ri.walk_m} m，最後無路 ${ri.last_offroad_m} m`);
};

// ---------- 匯出 ----------
function changed() { return S.sites.filter((s) => s.src === 'user' || s.edited); }
function renderCount() {
  const c = changed(), u = c.filter((s) => s.src === 'user').length, r = c.filter((s) => s.routeEdited).length;
  $('#edCount').textContent = `目前修改：新增 ${u} 處、修改 ${c.length - u} 處（其中路線 ${r} 條）、刪除 ${log.deleted.length} 處。\n修改只存在這支手機。匯出 GeoJSON 可在別支手機用「穴位 → 匯入」還原；CSV 方便用 Excel 看。`;
}
function stamp() { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`; }
async function deliver(name, text, mime) {
  if (window.XLNative) { const b64 = btoa(unescape(encodeURIComponent(text))); toast(window.XLNative.saveFile(name, mime, b64)); return; }
  const file = new File([text], name, { type: mime });
  try { if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); toast('已下載 ' + name);
}
function exportGeo() {
  const fs = [];
  for (const s of changed()) {
    const p = { ...s, kind: 'site', _name: s.name }; delete p.lat; delete p.lon;
    fs.push({ type: 'Feature', properties: p, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } });
    if (s.routeEdited) for (const f of feats(keyOf(s)).filter((x) => x.properties.kind === 'access')) { const q = { ...f.properties }; delete q.r; delete q.label; fs.push({ type: 'Feature', properties: q, geometry: f.geometry }); }
  }
  for (const d of log.deleted) fs.push({ type: 'Feature', properties: { kind: 'site', '名次': d['名次'], _name: d.name, _deleted: true }, geometry: { type: 'Point', coordinates: [d.lon, d.lat] } });
  return { type: 'FeatureCollection', name: '尋龍盤_我的修改', exported: new Date().toISOString(), features: fs };
}
$('#edExport').onclick = () => {
  const g = exportGeo(); if (!g.features.length) { toast('還沒有任何修改'); return; }
  deliver(`尋龍_我的修改_${stamp()}.json`, JSON.stringify(g), 'application/json');
};
$('#edCsv').onclick = () => {
  const rows = [['狀態', '名次', '名稱', '類別', '緯度', '經度', '備註', '步行m', '有路m', '無路m', '最後無路m', '路線節點(經,緯;…)']];
  const q = (v) => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  for (const s of changed()) {
    const w = s.routeEdited ? feats(keyOf(s)).find((f) => f.properties.r === 'walk') : null, wp = w?.properties || {};
    rows.push([s.src === 'user' ? '新增' : '修改', keyOf(s), bare(s), typeOf(s), s.lat, s.lon, s['備註'] || '', wp.walk_m, wp.road_m, wp.offroad_m, wp.last_offroad_m, w ? w.geometry.coordinates.map((c) => c.join(',')).join(';') : '']);
  }
  for (const d of log.deleted) rows.push(['刪除', d['名次'], String(d.name || '').replace(/^#\S+\s*/, ''), '', d.lat, d.lon, '', '', '', '', '', '']);
  if (rows.length === 1) { toast('還沒有任何修改'); return; }
  deliver(`尋龍_我的修改_${stamp()}.csv`, '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv');
};
setTool('sel'); renderCount();
}
