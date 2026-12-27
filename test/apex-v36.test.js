'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const htmlPath = path.join(root, 'public', 'apps', 'apex-dusk.html');
const raceUiPath = path.join(root, 'public', 'apex-race.js');
const html = fs.readFileSync(htmlPath, 'utf8');
const raceUi = fs.readFileSync(raceUiPath, 'utf8');

function grab(source, re, name) {
  const match = source.match(re);
  assert.ok(match, `缺少代码段：${name}`);
  return match[0];
}

// 所有内联脚本至少必须通过语法解析，避免补丁截断整个游戏。
const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
assert.ok(inlineScripts.length > 0, 'apex-dusk 应包含内联游戏脚本');
for (const [index, match] of inlineScripts.entries()) {
  new vm.Script(match[1], { filename: `apex-inline-${index}.js` });
}
new vm.Script(raceUi, { filename: 'apex-race.js' });

// 车辆梯度：最低级和最高级必须有可感知差距，而不是 238~249 的窄区间。
assert.ok(html.includes('max: 208, accel: 64, handling: 64, drift: 62, nitro: 70'), '新手车性能基线应更低');
assert.ok(html.includes('max: 278, accel: 100, handling: 100, drift: 98, nitro: 100'), '顶级车性能上限应明显更高');
assert.ok(html.includes('nitroCap'), '氮气需要独立极速上限');
assert.ok(!html.includes('g2.cornerStress'), '玩家弯道不应被自动减速/推头干预');
assert.ok(!html.includes('const cornerLimit'), '玩家车辆不应存在自动弯道限速');
assert.ok(html.includes('158 + rng() * 158'), '高速弯之间需要更长直道');

// 十张图必须有独立生态种子、景观签名和更硬的弯角生成器。
for (const id of [
  'dusk-ring', 'harbor-bridge', 'neon-center', 'gold-coast', 'canyon-pass',
  'storm-tunnel', 'sakura-hill', 'aurora-ice', 'serpent-ridge', 'apex-crown'
]) {
  assert.ok(html.includes(id), `缺少赛道 ${id}`);
}
assert.ok(html.includes('function buildTrackLayout('), '缺少分段赛道生成器');
assert.ok(html.includes('function buildTrackSignature('), '缺少赛道专属景观生成器');
assert.ok(raceUi.includes('trackTurnCount'), '赛事中心应展示动态弯角数量');
assert.ok(raceUi.includes('trackBiomeLabel'), '赛事中心应展示赛道生态标签');

// 实际执行纯赛道生成函数，覆盖 10 图 × 5 难度。
const tracksCode = grab(html, /var RACE_TRACKS = \[[\s\S]*?\n  \];/, 'RACE_TRACKS');
const rngCode = grab(html, /function mulberry32\(a\) \{[\s\S]*?\n  \}/, 'mulberry32');
const layoutCode = grab(
  html,
  /function buildTrackLayout\(track, difficulty\) \{[\s\S]*?\n  \}\n  function resetTrackPath/,
  'buildTrackLayout'
).replace(/\n  function resetTrackPath$/, '');
const curvatureCode = grab(html, /function curvatureAt\(rawS\) \{[\s\S]*?\n  \}/, 'curvatureAt');

const ctx = {
  clamp2: (n, a, b) => Math.max(a, Math.min(b, n)),
  lerp2: (a, b, t) => a + (b - a) * t,
  smoothStep01: t => {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  }
};
vm.createContext(ctx);
vm.runInContext(
  `${tracksCode}\n${rngCode}\n${layoutCode}\n${curvatureCode}\n` +
  'this.RACE_TRACKS=RACE_TRACKS;this.buildTrackLayout=buildTrackLayout;this.curvatureAt=curvatureAt;',
  ctx
);

let hardestCornerCount = 0;
for (const track of ctx.RACE_TRACKS) {
  let easyCorners = 0;
  let hardCorners = 0;
  let hardLayout = null;
  for (let difficulty = 1; difficulty <= 5; difficulty++) {
    const layout = ctx.buildTrackLayout(track, difficulty);
    if (difficulty === 5) hardLayout = layout;
    ctx.trackLayout = layout;
    assert.ok(Number.isFinite(layout.length) && layout.length > 800, `${track.id} 赛道长度异常`);
    assert.ok(layout.corners.length >= 4, `${track.id} d${difficulty} 弯角过少`);
    if (difficulty === 1) easyCorners = layout.corners.length;
    if (difficulty === 5) hardCorners = layout.corners.length;

    let heading = 0;
    let x = 0;
    let z = 0;
    for (let s = 0; s < layout.length + 300; s += 8) {
      const curvature = ctx.curvatureAt.call({ trackLayout: layout }, s);
      assert.ok(Number.isFinite(curvature) && Math.abs(curvature) <= 0.2, `${track.id} 曲率异常`);
      heading += curvature * 8;
      x += Math.sin(heading) * 8;
      z -= Math.cos(heading) * 8;
      assert.ok([heading, x, z].every(Number.isFinite), `${track.id} 路径积分出现非有限值`);
    }
  }
  assert.ok(hardCorners >= easyCorners, `${track.id} 高难度弯角不应少于低难度`);
  const openGaps = [];
  for (let i = 0; i < hardLayout.corners.length - 1; i++) {
    const current = hardLayout.corners[i];
    const next = hardLayout.corners[i + 1];
    if (current.type === 'chicane' || next.type === 'chicane') continue;
    openGaps.push(next.start - (current.start + current.total));
  }
  if (openGaps.length >= 3) {
    const averageGap = openGaps.reduce((sum, gap) => sum + gap, 0) / openGaps.length;
    assert.ok(averageGap > 70, `${track.id} 普通弯间直道过短：${averageGap.toFixed(1)}m`);
  }
  hardestCornerCount = Math.max(hardestCornerCount, hardCorners);
}
assert.ok(hardestCornerCount >= 10, '最高难度应有密集直角/回头弯');

console.log('apex-v36 tests passed');
