#!/usr/bin/env node
/*
 * 畫面品質檢查的校正工具：對測試照片集計算每張照片的品質量測，統計各項提示的觸發率。
 *
 *   node tools/quality.js          計算（每次最多約 2 分鐘，沒做完再執行一次），結果存在 testset/cache/quality.json
 *   node tools/quality.js report   各項提示的觸發率，以及觸發的照片清單
 *
 * 門檻在 web/src/engine.js 的 QUALITY。
 */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const E = require(path.join(ROOT, 'web/src/engine.js'));
const cacheDir = path.join(ROOT, 'testset/cache');
const OUT = path.join(cacheDir, 'quality.json');
const labels = fs.readFileSync(path.join(ROOT, 'testset/labels.csv'), 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/).slice(1)
  .map((r) => r.split(',')).filter((r) => r[0]).map(([file, type]) => ({ file: file.trim(), type: (type || '').trim() }));

function load(file) {
  const b = fs.readFileSync(path.join(cacheDir, file + '.rgba'));
  const w = b.readUInt32LE(0), h = b.readUInt32LE(4);
  return { width: w, height: h, data: new Uint8ClampedArray(b.buffer, b.byteOffset + 8, w * h * 4) };
}
function down(img, W) {
  const k = W / img.width, H = Math.round(img.height * k), o = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const si = (Math.min(img.height - 1, Math.floor(y / k)) * img.width + Math.min(img.width - 1, Math.floor(x / k))) * 4, di = (y * W + x) * 4;
    o[di] = img.data[si]; o[di + 1] = img.data[si + 1]; o[di + 2] = img.data[si + 2]; o[di + 3] = 255;
  }
  return { width: W, height: H, data: o };
}

const cmd = process.argv[2] || 'compute';
let cache = {};
try { cache = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { /* 第一次 */ }
const sig = require('crypto').createHash('md5').update(fs.readFileSync(path.join(ROOT, 'web/src/engine.js'))).digest('hex');
if (cache.__sig !== sig) cache = { __sig: sig };

if (cmd === 'compute') {
  const F = require(path.join(ROOT, 'test/face-load.js'));
  const t0 = Date.now(); let done = 0, left = 0;
  for (const L of labels) {
    if (cache[L.file]) continue;
    if (Date.now() - t0 > 110000) { left++; continue; }
    if (!fs.existsSync(path.join(cacheDir, L.file + '.rgba'))) continue;
    const img = load(L.file);
    const a = E.analyze(down(img, 200), { faces: F.detect(img) });
    const q = a.quality;
    cache[L.file] = { type: L.type, q: { topEmpty: q.topEmpty, bottomEmpty: q.bottomEmpty, night: q.night, veil: q.veil, clipped: q.clipped, segs: q.segs, edgeCuts: q.edgeCuts }, subject: a.subject.box };
    done++;
  }
  fs.writeFileSync(OUT, JSON.stringify(cache));
  console.log(`計算 ${done} 張${left ? `，還有 ${left} 張，請再執行一次` : '，全部完成'}`);
} else {
  const rows = Object.entries(cache).filter(([k]) => k !== '__sig');
  const kinds = ['過曝', '霧光', '上方', '下方', '切到'];
  const hit = Object.fromEntries(kinds.map((k) => [k, []]));
  for (const [file, r] of rows) {
    const tips = E.qualityTips(r.q, { box: r.subject });
    for (const k of kinds) if (tips.some((t) => t.includes(k === '過曝' ? '太亮' : k === '霧光' ? '霧光' : k === '上方' ? '上方' : k === '下方' ? '下方' : '切到'))) hit[k].push(file);
  }
  console.log(`共 ${rows.length} 張，夜景 ${rows.filter(([, r]) => r.q.night).length} 張`);
  for (const k of kinds) console.log(`${k}：${hit[k].length} 張（${(hit[k].length / rows.length * 100).toFixed(0)}%） ${hit[k].join(' ')}`);
}
