'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const messages = [];
    page.on('console', message => messages.push(message.text()));
    page.on('pageerror', error => messages.push(String(error)));
    const port = Number(process.env.STATIC_PORT || 8000);
    await page.goto(`http://127.0.0.1:${port}/launch.html?manual=1`);
    const result = await page.evaluate(async () => {
      await cheerpjInit({ version: 17 });
      return cheerpjRunMain('VerifyBrowserSaveGrids',
        '/app/.ci-build/save-grids.jar:/app/jars/fixer_patch.jar:/app/jars/starfarer.api.jar');
    });
    // CheerpJ can return zero even after a Java assertion fails.
    assert.equal(result, 0);
    assert.ok(messages.some(line => line.includes('VerifyBrowserSaveGrids: OK')), messages.slice(-15).join('\n'));
    console.log('CheerpJ restored terrain and hyperspace cells correctly on all 400 passes.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
