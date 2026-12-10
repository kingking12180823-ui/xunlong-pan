// 現場核對清單：R-X05a 金魚嘴判雙合水（蟹眼上分、蝦鬚夾穴、金魚嘴下合）
// 每個點的勾選存在手機（localStorage xl.checks），以座標為鍵，重匯資料也不會掉。
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const load = () => { try { return JSON.parse(localStorage.getItem('xl.checks') || '{}'); } catch { return {}; } };
  const save = (all) => { try { localStorage.setItem('xl.checks', JSON.stringify(all)); } catch {} };
  const keyOf = (s) => (+s.lat).toFixed(5) + ',' + (+s.lon).toFixed(5);

  // need：必要（缺一不成）；plus：加分
  const ITEMS = [
    { id: 'xie', need: true, t: '蟹眼上分', d: '穴後（上方）微水從一點分成兩股', y: '「兩水分處曰蟹眼」《地理大成》卷首 p.54L' },
    { id: 'xia', need: true, t: '蝦鬚夾穴', d: '兩股微水繞穴兩旁；不必有水，有寸高寸低的痕跡、草色土色差即可（深約 3–30 cm）', y: '「砂內界穴之微水，曰蝦鬚水」同上' },
    { id: 'yu', need: true, t: '金魚嘴下合', d: '兩股在穴前合成尖點，距穴約 1.6–3.2 m（五尺～一丈）', y: '「兩水合處曰金魚」同上；「蝦鬚水送到脈下交合，謂之壟口」《方外別傳》卷三 p129' },
    { id: 'ping', t: '合處略平（小明堂）', d: '合點周圍比穴場平緩（約 <5%）', y: '「小明堂者金魚水合處畧有平坦是也」《地理大成》卷首 p.69L' },
    { id: 'chan', t: '外有蟬翼砂', d: '兩股水外側各有一道薄薄的微隆起，把水關住', y: '「魚腮之外，兩旁生兩塍路，微茫而出，略高……名曰蟬翼」《方外別傳》p120' },
    { id: 'zhu', t: '合後不直洩', d: '合點以下不直沖下坡，有轉折或唇簷擋住', y: '「界割穴前，住而不去」《方外別傳》p120；「無合名為割腳流」《堪輿漫興》' },
  ];

  function verdict(c) {
    const v = c?.v || {};
    const any = ITEMS.some((it) => v[it.id]);
    if (!any) return { k: 'none', t: '尚未核對' };
    const plus = ITEMS.filter((it) => !it.need && v[it.id]).length;
    if (v.xie && v.xia && v.yu) return { k: 'ok', t: `雙合水成立（加分 ${plus}/3）` };
    if (v.xie && !v.yu) return { k: 'bad', t: '有分無合＝割腳，不成穴' };
    if (v.yu && !v.xie) return { k: 'bad', t: '有合無分，不成穴' };
    return { k: 'part', t: '必要三項未齊' };
  }

  function summary(s) {
    const c = load()[keyOf(s)];
    const r = verdict(c);
    return r.k === 'none' ? '' : r.t;
  }

  let cur = null;
  function open(s) {
    cur = s;
    const all = load(), c = all[keyOf(s)] || { v: {}, note: '' };
    $('#ckName').textContent = s.name || '';
    $('#ckList').innerHTML = ['必要（缺一不成）', '加分'].map((h, g) => `<div class="ckGrp">${h}</div>` + ITEMS.filter((it) => !!it.need === !g).map((it) =>
      `<label class="ckItem"><input type="checkbox" data-id="${it.id}" ${c.v[it.id] ? 'checked' : ''}><span><b>${esc(it.t)}</b><br>${esc(it.d)}<br><small>${esc(it.y)}</small></span></label>`).join('')).join('');
    $('#ckNote').value = c.note || '';
    $('#ckWhen').textContent = c.at ? '上次核對：' + new Date(c.at).toLocaleString('zh-TW', { hour12: false }) : '';
    show();
    $('#checkView').classList.remove('hidden');
  }
  function show() {
    const c = load()[keyOf(cur)];
    const r = verdict(c), e = $('#ckVerdict');
    e.textContent = r.t; e.className = 'ck-' + r.k;
  }
  function store() {
    if (!cur) return;
    const all = load(), k = keyOf(cur), v = {};
    document.querySelectorAll('#ckList input[type=checkbox]').forEach((x) => { if (x.checked) v[x.dataset.id] = true; });
    const note = $('#ckNote').value.trim();
    if (!Object.keys(v).length && !note) delete all[k];
    else all[k] = { name: cur.name || '', lat: +cur.lat, lon: +cur.lon, v, note, at: Date.now() };
    save(all); show();
  }

  $('#ckList').addEventListener('change', store);
  $('#ckNote').addEventListener('input', store);
  $('#ckClose').onclick = () => { $('#checkView').classList.add('hidden'); cur = null; };
  $('#ckClear').onclick = () => { document.querySelectorAll('#ckList input[type=checkbox]').forEach((x) => { x.checked = false; }); $('#ckNote').value = ''; store(); };

  window.Check = { open, summary };
})();
