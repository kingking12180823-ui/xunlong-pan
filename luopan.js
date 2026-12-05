// 綜合羅盤資料與繪製。角度：0 = 北（子），順時針增加。
(function (g) {
  'use strict';
  const MOUNTAINS = '子癸丑艮寅甲卯乙辰巽巳丙午丁未坤申庚酉辛戌乾亥壬'.split('');
  const BRANCHES = '子丑寅卯辰巳午未申酉戌亥'.split('');
  const YANG_STEMS = '甲丙戊庚壬'.split('');
  const YIN_STEMS = '乙丁己辛癸'.split('');
  const GUA4 = { 艮: 1, 巽: 1, 坤: 1, 乾: 1 };
  const XIANTIAN = [['坤', '☷', 0], ['震', '☳', 45], ['離', '☲', 90], ['兌', '☱', 135], ['乾', '☰', 180], ['巽', '☴', 225], ['坎', '☵', 270], ['艮', '☶', 315]];
  const HOUTIAN = [['坎', '☵', 0], ['艮', '☶', 45], ['震', '☳', 90], ['巽', '☴', 135], ['離', '☲', 180], ['坤', '☷', 225], ['兌', '☱', 270], ['乾', '☰', 315]];
  // 二十八宿配十二地支（以地支所在 30° 均分，宿序逆時針）
  const XIU_BY_BRANCH = { 子: '女虛危', 丑: '斗牛', 寅: '尾箕', 卯: '氐房心', 辰: '角亢', 巳: '翼軫', 午: '柳星張', 未: '井鬼', 申: '觜參', 酉: '胃昴畢', 戌: '奎婁', 亥: '室壁' };

  const norm = (a) => ((a % 360) + 360) % 360;
  const stemsFor = (bi) => (bi % 2 === 0 ? YANG_STEMS : YIN_STEMS);

  function ringMountains(offset) {
    return MOUNTAINS.map((m, i) => {
      const c = i * 15 + offset;
      const cls = BRANCHES.includes(m) ? 'zhi' : GUA4[m] ? 'gua' : 'gan';
      return { a0: c - 7.5, a1: c + 7.5, t: m, cls };
    });
  }
  function ringChuanShan72() { // 甲子起於地盤壬位之末（347.5°），每格 5°，干維正中為大空亡
    const out = [];
    for (let k = 0; k < 12; k++) {
      const start = 347.5 + k * 30, st = stemsFor(k);
      for (let j = 0; j < 5; j++) {
        const s = st[j];
        out.push({ a0: start + j * 5, a1: start + j * 5 + 5, t: s + BRANCHES[k], cls: (s === '丙' || s === '庚' || s === '丁' || s === '辛') ? 'good' : '' });
      }
      out.push({ a0: start + 25, a1: start + 30, t: '空', cls: 'void' });
    }
    return out;
  }
  function ringTouDi60() { // 甲子起於地盤正針壬初（337.5°），每格 6°
    const out = [];
    for (let k = 0; k < 12; k++) {
      const start = 337.5 + k * 30, st = stemsFor(k);
      for (let j = 0; j < 5; j++) {
        const s = st[j];
        out.push({ a0: start + j * 6, a1: start + j * 6 + 6, t: s + BRANCHES[k], cls: (s === '丙' || s === '庚' || s === '丁' || s === '辛') ? 'good' : '' });
      }
    }
    return out;
  }
  function fenjinBranch(i) { // 地盤第 i 山屬於哪一地支組（壬→子、癸→丑、艮→寅…）
    return i % 2 === 0 ? i / 2 : ((i + 1) / 2) % 12;
  }
  function ring120() { // 每山五格各 3°，陽支用甲丙戊庚壬、陰支用乙丁己辛癸
    const out = [];
    for (let i = 0; i < 24; i++) {
      const bi = fenjinBranch(i), st = stemsFor(bi), start = i * 15 - 7.5;
      for (let j = 0; j < 5; j++) {
        const s = st[j];
        const cls = (s === '丙' || s === '庚' || s === '丁' || s === '辛') ? 'good' : (s === '戊' || s === '己') ? 'void' : 'weak';
        out.push({ a0: start + j * 3, a1: start + j * 3 + 3, t: s + BRANCHES[bi], cls });
      }
    }
    return out;
  }
  function ringXiu() {
    const out = [];
    BRANCHES.forEach((b, k) => {
      const list = XIU_BY_BRANCH[b].split(''), n = list.length, w = 30 / n, c = k * 30;
      list.forEach((x, j) => {
        const mid = c + ((n - 1) / 2) * w - j * w;
        out.push({ a0: mid - w / 2, a1: mid + w / 2, t: x, cls: 'xiu' });
      });
    });
    return out;
  }
  function ringGua(list) { return list.map(([n, s, c]) => ({ a0: c - 22.5, a1: c + 22.5, t: s + n, cls: 'gua8' })); }
  function ringDegrees() {
    const out = [];
    for (let d = 0; d < 360; d += 5) out.push({ a0: d, a1: d + 5, t: d % 15 === 0 ? String(d) : '', cls: 'deg' });
    return out;
  }

  // 由外到內
  const RINGS = [
    { id: 'deg', name: '周天 360°', r0: 476, r1: 500, cells: ringDegrees(), fs: 13, ticks: 1 },
    { id: 'xiu', name: '二十八宿（地支配宿）', r0: 444, r1: 476, cells: ringXiu(), fs: 20 },
    { id: 'fj120', name: '一百二十分金', r0: 396, r1: 444, cells: ring120(), fs: 15, stack: 1 },
    { id: 'tian', name: '天盤縫針', r0: 364, r1: 396, cells: ringMountains(7.5), fs: 22 },
    { id: 'td60', name: '透地六十龍', r0: 318, r1: 364, cells: ringTouDi60(), fs: 17, stack: 1 },
    { id: 'ren', name: '人盤中針', r0: 286, r1: 318, cells: ringMountains(-7.5), fs: 22 },
    { id: 'cs72', name: '穿山七十二龍', r0: 240, r1: 286, cells: ringChuanShan72(), fs: 15, stack: 1 },
    { id: 'di', name: '地盤正針（二十四山）', r0: 186, r1: 240, cells: ringMountains(0), fs: 34 },
    { id: 'ht', name: '後天八卦', r0: 142, r1: 186, cells: ringGua(HOUTIAN), fs: 19 },
    { id: 'xt', name: '先天八卦', r0: 98, r1: 142, cells: ringGua(XIANTIAN), fs: 19 },
  ];

  function pt(r, a) { const t = (a - 90) * Math.PI / 180; return [500 + r * Math.cos(t), 500 + r * Math.sin(t)]; }
  function sector(r0, r1, a0, a1) {
    const [x0, y0] = pt(r1, a0), [x1, y1] = pt(r1, a1), [x2, y2] = pt(r0, a1), [x3, y3] = pt(r0, a0);
    const large = a1 - a0 > 180 ? 1 : 0;
    return `M${x0.toFixed(1)},${y0.toFixed(1)}A${r1},${r1} 0 ${large} 1 ${x1.toFixed(1)},${y1.toFixed(1)}L${x2.toFixed(1)},${y2.toFixed(1)}A${r0},${r0} 0 ${large} 0 ${x3.toFixed(1)},${y3.toFixed(1)}Z`;
  }

  function svg(visible) {
    let s = '';
    let alt = 0;
    for (const R of RINGS) {
      if (visible && !visible[R.id]) continue;
      alt++;
      s += `<g class="ring r-${R.id} ${alt % 2 ? 'odd' : 'even'}">`;
      for (const c of R.cells) {
        s += `<path class="cell ${c.cls}" d="${sector(R.r0, R.r1, c.a0, c.a1)}"/>`;
        if (!c.t) continue;
        const mid = (c.a0 + c.a1) / 2, chars = [...c.t];
        if (R.id === 'deg') {
          const [x, y] = pt(R.r0 + 8, mid - 2.5);
          s += `<text class="tx deg" font-size="${R.fs}" transform="translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${norm(mid - 2.5)})">${c.t}</text>`;
          continue;
        }
        if (R.stack || (chars.length > 1 && R.id !== 'ht' && R.id !== 'xt')) {
          const step = R.fs * 1.02, rc = (R.r0 + R.r1) / 2, top = rc + (step * (chars.length - 1)) / 2;
          chars.forEach((ch, j) => {
            const [x, y] = pt(top - j * step, mid);
            s += `<text class="tx" font-size="${R.fs}" transform="translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${norm(mid)})">${ch}</text>`;
          });
        } else {
          const [x, y] = pt((R.r0 + R.r1) / 2, mid);
          s += `<text class="tx" font-size="${R.fs}" transform="translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${norm(mid)})">${c.t}</text>`;
        }
      }
      s += '</g>';
    }
    // 360° 細刻度
    if (!visible || visible.deg) {
      for (let d = 0; d < 360; d++) {
        const [x0, y0] = pt(500, d), [x1, y1] = pt(d % 5 === 0 ? 488 : 494, d);
        s += `<line class="tick" x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}"/>`;
      }
    }
    s += `<circle class="tianchi" cx="500" cy="500" r="96"/>`;
    s += `<line class="cross" x1="500" y1="0" x2="500" y2="1000"/><line class="cross" x1="0" y1="500" x2="1000" y2="500"/>`;
    return s;
  }

  function lookup(id, az) {
    const R = RINGS.find((r) => r.id === id); if (!R) return '';
    const a = norm(az);
    for (const c of R.cells) {
      const a0 = c.a0, a1 = c.a1;
      for (const sh of [-360, 0, 360]) if (a >= a0 + sh && a < a1 + sh) return c.t;
    }
    return '';
  }
  // 讀盤：給定方位角（盤面角度），回傳各層
  function read(az) {
    const out = {};
    for (const R of RINGS) out[R.id] = lookup(R.id, az);
    // 兼向：離山中線的度數
    const i = Math.round(norm(az) / 15) % 24, off = norm(az) - i * 15;
    const o = ((off + 180) % 360) - 180;
    out.jian = Math.abs(o) < 0.01 ? '正' : (o > 0 ? '兼' + MOUNTAINS[(i + 1) % 24] : '兼' + MOUNTAINS[(i + 23) % 24]) + ' ' + Math.abs(o).toFixed(1) + '°';
    return out;
  }

  g.Luopan = { RINGS, MOUNTAINS, svg, read, lookup, pt, norm };
})(window);
