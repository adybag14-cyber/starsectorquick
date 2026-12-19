'use strict';
// Exercise real bitmap transfer, compositor output, input and recovery in
// Chromium. Browser refresh measurement is controlled only in the two rate
// selection tests. The WebGL contexts, worker, messages and pixels are real.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const { browserRendererProfile } = require('./browser-renderer-profile');

const root = path.resolve(__dirname, '../build/final/wasm-modules');
const server = http.createServer((req, res) => {
  if (req.url === '/') {
    res.setHeader('Content-Type', 'text/html');
    return res.end('<!doctype html><style>body{margin:0}div{position:relative;width:192px;height:144px}canvas{width:100%;height:100%;position:absolute;inset:0}</style><div><canvas tabindex="0" width="96" height="72"></canvas></div>');
  }
  if (['/lwjgl-presenter.js', '/lwjgl-present-worker.js'].includes(req.url)) {
    res.setHeader('Content-Type', 'text/javascript');
    return res.end(fs.readFileSync(path.join(root, req.url.slice(1))));
  }
  res.writeHead(404).end();
});

async function exercise(browser, mode) {
  const page = await browser.newPage({ viewport: {width: 220, height: 175} });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto('http://127.0.0.1:' + server.address().port + '/');
    const enabled = await page.evaluate(async mode => {
      const { createPresenter } = await import('/lwjgl-presenter.js');
      const c = document.querySelector('canvas');
      const opts = { alpha: false, antialias: false, preserveDrawingBuffer: true };
      const original = window.requestAnimationFrame;
      if (typeof mode === 'number') {
        let t = 0;
        window.requestAnimationFrame = callback => queueMicrotask(() => callback(t += 1000 / mode));
      } else if (mode === 'broken') {
        window.__LWJGL_WORKER_PRESENTATION__ = true;
        window.Worker = class {
          postMessage() { queueMicrotask(() => this.onmessage({data: -1})); }
          terminate() {}
        };
      } else window.__LWJGL_WORKER_PRESENTATION__ = mode;
      const presenter = await createPresenter(c, opts);
      window.requestAnimationFrame = original;
      const gl = presenter ? presenter.gl : c.getContext('webgl2', opts);
      if (!gl) throw Error('missing WebGL2');
      window.presenter = presenter;
      window.clicks = 0;
      c.addEventListener('click', () => { window.clicks++; c.focus(); });
      window.paint = (scene, n) => {
        window.__STARSECTOR_RUNTIME_STATE__ = {state: scene};
        gl.disable(gl.SCISSOR_TEST);
        gl.clearColor(n & 1, 0, 1, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(12, 8, 36, 26);
        gl.clearColor(0, 1, n & 1, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (gl.getError()) throw Error('WebGL failed');
        if (presenter) presenter.present();
      };
      return !!presenter;
    }, mode);
    assert.equal(enabled, mode === true || mode === 144);
    const images = [];
    const capture = async () => {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const png = PNG.sync.read(await page.locator('div').screenshot({timeout: 8000}));
      images.push(png);
    };
    await page.evaluate(() => window.paint('title', 0));
    await capture();
    for (const n of [1, 2]) {
      await page.evaluate(n => window.paint('campaign', n), n);
      if (enabled) {
        await page.waitForFunction(n => window.presenter.stats.acknowledged === n, n, {timeout: 4000});
        assert.equal(await page.evaluate(() => window.presenter.stats.mode), 'worker');
      }
      await capture();
    }
    // Leave and re-enter the campaign. The main image must be visible
    // immediately, and the worker must take over again on a fresh reply.
    await page.evaluate(() => window.paint('title', 1));
    if (enabled) assert.equal(await page.evaluate(() => window.presenter.stats.mode), 'main');
    await capture();
    await page.evaluate(() => window.paint('campaign', 2));
    if (enabled) await page.waitForFunction(() => window.presenter.stats.acknowledged === 3, null, {timeout: 4000});
    await capture();
    await page.mouse.click(55, 66);
    assert.ok(await page.evaluate(() => window.clicks === 1 && document.activeElement === document.querySelector('canvas')));
    await page.evaluate(() => {
      document.querySelector('div').style.cssText = 'width:96px;height:72px';
    });
    await capture();
    // A synchronous burst prevents acknowledgement processing. The queue
    // must stay bounded and show the latest frame on the original canvas.
    await page.evaluate(() => { for (let i = 0; i < 8; i++) window.paint('campaign', i); });
    if (enabled) {
      const stats = await page.evaluate(() => window.presenter.stats);
      assert.equal(stats.mode, 'main');
      assert.equal(stats.fallback, 'backlog');
      assert.equal(stats.maxPending, 6);
      assert.equal(await page.locator('canvas').count(), 1);
    }
    await capture();
    assert.deepEqual(errors, []);
    return images;
  } finally { await page.close(); }
}

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, args: browserRendererProfile().args });
  try {
    const reference = await exercise(browser, false);
    assert.ok(!reference[0].data.equals(reference[1].data));
    assert.equal(reference[5].width, 96);
    for (const mode of [true, 144, 60, 'broken']) {
      const trial = await exercise(browser, mode);
      for (const [i, image] of trial.entries()) {
        assert.ok(reference[i].data.equals(image.data), 'compositor pixels differ for ' + mode + ' at ' + i);
      }
    }
    console.log('Presenter verified on 28 framebuffers including boot, worker, CSS resize, fallback and direct mode.');
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => server.close());
