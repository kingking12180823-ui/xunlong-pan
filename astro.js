// 太陽與恆星方位（精度約 0.1°–0.5°，足夠對照羅盤）
(function (g) {
  'use strict';
  const D = Math.PI / 180;
  const jd = (date) => date.getTime() / 86400000 + 2440587.5;

  function gmst(date) { // 度
    const d = jd(date) - 2451545.0, T = d / 36525;
    return ((280.46061837 + 360.98564736629 * d + 0.000387933 * T * T) % 360 + 360) % 360;
  }
  function altaz(raDeg, decDeg, date, lat, lon) {
    const H = (gmst(date) + lon - raDeg) * D, la = lat * D, de = decDeg * D;
    const sinAlt = Math.sin(la) * Math.sin(de) + Math.cos(la) * Math.cos(de) * Math.cos(H);
    const alt = Math.asin(sinAlt);
    const y = -Math.sin(H) * Math.cos(de);
    const x = Math.cos(la) * Math.sin(de) - Math.sin(la) * Math.cos(de) * Math.cos(H);
    let az = Math.atan2(y, x) / D; az = (az + 360) % 360;
    let altDeg = alt / D;
    if (altDeg > -1) altDeg += 1.02 / Math.tan((altDeg + 10.3 / (altDeg + 5.11)) * D) / 60; // 大氣折射
    return { az, alt: altDeg };
  }
  function sunRaDec(date) {
    const d = jd(date) - 2451545.0;
    const L = (280.460 + 0.9856474 * d) % 360, M = (357.528 + 0.9856003 * d) * D;
    const lam = (L + 1.915 * Math.sin(M) + 0.020 * Math.sin(2 * M)) * D;
    const eps = (23.439 - 0.0000004 * d) * D;
    const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) / D;
    const dec = Math.asin(Math.sin(eps) * Math.sin(lam)) / D;
    return { ra: (ra + 360) % 360, dec };
  }
  function sun(date, lat, lon) { const s = sunRaDec(date); return altaz(s.ra, s.dec, date, lat, lon); }
  // 歲差（J2000 → 觀測日期），一階近似
  function precess(ra, dec, date) {
    const t = (jd(date) - 2451545.0) / 365.25; // 年
    const m = 3.07496, n = 1.33621; // 秒/年、角秒/年…（n 以時秒）
    const dRa = (m + n * Math.sin(ra * D) * Math.tan(dec * D)) * t * 15 / 3600;
    const dDec = 20.0431 * Math.cos(ra * D) * t / 3600;
    return [ra + dRa, dec + dDec];
  }
  // [名稱, 組別, RA(時), Dec(度), 亮度]  J2000
  const H = (h, m) => (h + m / 60) * 15;
  const STARS = [
    ['北極星', '紫微', H(2, 31.8), 89.26, 2.0],
    ['天樞', '北斗', H(11, 3.7), 61.75, 1.8], ['天璇', '北斗', H(11, 1.8), 56.38, 2.4], ['天璣', '北斗', H(11, 53.8), 53.69, 2.4],
    ['天權', '北斗', H(12, 15.4), 57.03, 3.3], ['玉衡', '北斗', H(12, 54.0), 55.96, 1.8], ['開陽', '北斗', H(13, 23.9), 54.93, 2.2], ['搖光', '北斗', H(13, 47.5), 49.31, 1.9],
    ['角宿', '東方蒼龍', H(13, 25.2), -11.16, 1.0], ['亢宿', '東方蒼龍', H(14, 12.9), -10.27, 4.2], ['氐宿', '東方蒼龍', H(14, 50.9), -16.04, 2.8],
    ['房宿', '東方蒼龍', H(15, 58.9), -26.11, 2.9], ['心宿', '東方蒼龍', H(16, 21.2), -25.59, 2.9], ['尾宿', '東方蒼龍', H(16, 51.9), -38.05, 3.0], ['箕宿', '東方蒼龍', H(18, 5.8), -30.42, 3.0],
    ['斗宿', '北方玄武', H(18, 45.7), -26.99, 3.2], ['牛宿', '北方玄武', H(20, 21.0), -14.78, 3.1], ['女宿', '北方玄武', H(20, 47.7), -9.50, 3.8], ['虛宿', '北方玄武', H(21, 31.6), -5.57, 2.9],
    ['危宿', '北方玄武', H(22, 5.8), -0.32, 3.0], ['室宿', '北方玄武', H(23, 4.8), 15.21, 2.5], ['壁宿', '北方玄武', H(0, 13.2), 15.18, 2.8],
    ['奎宿', '西方白虎', H(0, 47.3), 24.27, 4.1], ['婁宿', '西方白虎', H(1, 54.6), 20.81, 2.6], ['胃宿', '西方白虎', H(2, 43.5), 27.71, 4.7], ['昴宿', '西方白虎', H(3, 44.9), 24.11, 3.7],
    ['畢宿', '西方白虎', H(4, 28.6), 19.18, 3.5], ['觜宿', '西方白虎', H(5, 35.1), 9.93, 3.4], ['參宿', '西方白虎', H(5, 40.8), -1.94, 1.8],
    ['井宿', '南方朱雀', H(6, 22.9), 22.51, 2.9], ['鬼宿', '南方朱雀', H(8, 31.6), 18.09, 5.4], ['柳宿', '南方朱雀', H(8, 37.7), 5.70, 4.1], ['星宿', '南方朱雀', H(9, 27.6), -8.66, 2.0],
    ['張宿', '南方朱雀', H(9, 51.5), -14.85, 4.1], ['翼宿', '南方朱雀', H(10, 59.8), -18.30, 4.1], ['軫宿', '南方朱雀', H(12, 15.8), -17.54, 2.6],
    ['天狼', '亮星', H(6, 45.1), -16.72, -1.5], ['織女', '亮星', H(18, 36.9), 38.78, 0.0], ['牛郎', '亮星', H(19, 50.8), 8.87, 0.8],
    ['大角', '亮星', H(14, 15.7), 19.18, -0.1], ['心宿二', '亮星', H(16, 29.4), -26.43, 1.0], ['南門二', '亮星', H(14, 39.6), -60.83, -0.3], ['老人星', '亮星', H(6, 24.0), -52.70, -0.7],
  ];
  const GROUP_COLOR = { 紫微: '#b28dff', 北斗: '#ffd65a', 東方蒼龍: '#4fc28a', 北方玄武: '#5aa7ff', 西方白虎: '#e9eef5', 南方朱雀: '#ff6b5a', 亮星: '#ffb347', 太陽: '#ffcc33' };

  function stars(date, lat, lon) {
    return STARS.map(([name, grp, ra, dec, mag]) => {
      const [r, d] = precess(ra, dec, date);
      const p = altaz(r, d, date, lat, lon);
      return { name, grp, mag, az: p.az, alt: p.alt, color: GROUP_COLOR[grp] };
    });
  }
  // 找未來 hours 小時內，某天體方位角經過 targetAz 的時刻
  function crossings(fn, targetAz, from, hours, stepMin) {
    const out = []; stepMin = stepMin || 2;
    let prev = null, prevT = null;
    for (let m = 0; m <= hours * 60; m += stepMin) {
      const t = new Date(from.getTime() + m * 60000), p = fn(t);
      const diff = ((p.az - targetAz + 540) % 360) - 180;
      if (prev !== null && Math.sign(diff) !== Math.sign(prev) && Math.abs(diff - prev) < 90) {
        const f = prev / (prev - diff), tt = new Date(prevT.getTime() + f * stepMin * 60000);
        out.push({ t: tt, alt: fn(tt).alt });
      }
      prev = diff; prevT = t;
    }
    return out;
  }
  // 出沒：天體升起、落下時的方位
  function riseSet(fn, from, hours) {
    const out = []; let prev = null, prevT = null;
    for (let m = 0; m <= hours * 60; m += 4) {
      const t = new Date(from.getTime() + m * 60000), p = fn(t);
      if (prev !== null && Math.sign(p.alt) !== Math.sign(prev)) {
        const f = prev / (prev - p.alt), tt = new Date(prevT.getTime() + f * 4 * 60000);
        out.push({ t: tt, rise: p.alt > 0, az: fn(tt).az });
      }
      prev = p.alt; prevT = t;
    }
    return out;
  }
  function starFn(name, lat, lon) {
    if (name === '太陽') return (t) => sun(t, lat, lon);
    const s = STARS.find((x) => x[0] === name); if (!s) return null;
    return (t) => { const [r, d] = precess(s[2], s[3], t); return altaz(r, d, t, lat, lon); };
  }
  g.Astro = { sun, stars, crossings, riseSet, starFn, STARS, GROUP_COLOR };
})(window);
