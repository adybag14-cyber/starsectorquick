const fs = require('node:fs');
const assert = require('node:assert/strict');
const { intervalStats } = require('./cheerpj-paired-experiment');

// Test all three variants in a single live campaign. No measurement from
// another browser, scene, or renderer enters the within-run comparisons.
exports.run = async function (page, out) {
  const report = { design: 'ABCCBA CABBAC', blocks: [], variants: {
    A: 'per-primitive JNI, static usage, uncached attribute enables',
    B: 'stream and batched JNI',
    C: 'stream and batched JNI, shared uploads'
  }};
  const names = ['__LWJGL_COMMAND_BATCH__', '__testStatic', '__LWJGL_SHARED_UPLOAD__'];
  const size = await page.evaluate(() => {
    const canvas = document.getElementById('lwjglCanvas');
    return [canvas.width, canvas.height];
  });
  const saved = await page.evaluate(keys => keys.map(k => [k, Object.hasOwn(window, k), window[k]]), names);
  const snapshot = reset => {
    if (reset) window.__lwjglResetPresentationTimingWindow();
    const { draws, drawVertices, batchVertices, legacyVertices, batchCalls } = window.__lwjglVertexBatchStats;
    const { width, height } = document.getElementById('lwjglCanvas');
    const { calls, commands, vertices } = window.__lwjglCommandBatchStats;
    return {
      at: performance.now(), swap: window.__lwjglPresentationStats.swapCount,
      canvas: [width, height], state: window.__STARSECTOR_RUNTIME_STATE__.state,
      counters: { calls, commands, vertices, draws, drawVertices, batchVertices, legacyVertices, batchCalls,
        uploads: window.__lwjglGroupStats.uploads, grouped: window.__lwjglGroupStats.draws, depthReads: window.__lwjglDepthStateStats.driverReads },
      intervals: reset ? undefined : window.__lwjglSnapshotPresentationIntervals().intervalsMs
    };
  };
  const wait = goal => page.waitForFunction(n => window.__lwjglPresentationStats.swapCount >= n, goal,
    { timeout: 120000, polling: 200 });
  const save = () => fs.writeFileSync(out + '/command-screen.json', JSON.stringify(report));
  try {
    for (const id of report.design.replace(/ /g, '')) {
      const warm = await page.evaluate(id => {
        window.__LWJGL_COMMAND_BATCH__ = id !== 'A';
        window.__testStatic = id === 'A';
        window.__LWJGL_SHARED_UPLOAD__ = id === 'C';
        return window.__lwjglPresentationStats.swapCount;
      }, id);
      await wait(warm + 24);
      const before = await page.evaluate(snapshot, true);
      await wait(before.swap + 241);
      const after = await page.evaluate(snapshot, false);
      const delta = Object.fromEntries(Object.entries(after.counters).map(([k,v]) => [k, v - before.counters[k]]));
      delta.swap = after.swap - before.swap;
      const row = { id, delta, statistics: intervalStats(after.intervals), canvas: after.canvas,
        wall: after.at - before.at, state: after.state };
      report.blocks.push({ ...row, intervalsMs: after.intervals });
      console.log('[command-screen]', JSON.stringify(row));
      save();
      assert.equal(row.state, 'campaign');
      assert.deepEqual(row.canvas, size);
      assert.equal(after.intervals.length, 240);
      assert.equal(delta.drawVertices, delta.batchVertices + delta.legacyVertices);
      assert.ok(delta.draws > delta.swap && delta.drawVertices > delta.draws);
      assert.equal(delta.calls > 0, id !== 'A');
      assert.equal(delta.grouped > delta.uploads && delta.uploads > 0, id === 'C');
    }
    report.ok = true;
  } finally {
    await page.evaluate(saved => {
      for (const [k, set, v] of saved) {
        if (set) window[k] = v; else delete window[k];
      }
    }, saved);
    save();
  }
};
