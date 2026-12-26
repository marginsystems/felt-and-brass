import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUT = process.env.OUT || path.join(ROOT, 'qa_shots');
fs.mkdirSync(OUT, { recursive: true });
const preview = new URL(process.env.PREVIEW_URL || 'http://127.0.0.1:5201/');
preview.searchParams.set('mute', '1');

const win = process.platform === 'win32';
const server = await chromium.launchServer({
  executablePath: process.env.CHROME_PATH,
  channel: win && !process.env.CHROME_PATH ? 'chrome' : undefined,
  headless: !win,
  args: ['--mute-audio', '--enable-webgl', '--window-size=1280,720'],
});

try {
  if (!server.process().spawnargs.includes('--mute-audio')) throw Error('Muted launch required');
  const browser = await chromium.connect(server.wsEndpoint());
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  const failedRequests = [];

  // Install OWA live score spy before app boots to verify live score reporting!
  await page.addInitScript(() => {
    window.__OWA_CALLS__ = [];
    window.OWA = {
      score(value, opts) {
        window.__OWA_CALLS__.push({ value, opts });
      },
    };
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      console.error('[console.error]', msg.text());
      errors.push(msg.text());
    } else if (msg.type() === 'warning') {
      console.log('[console.warn]', msg.text());
    }
  });
  page.on('pageerror', (err) => {
    console.error('[pageerror]', err.message);
    errors.push(err.message);
  });
  page.on('requestfailed', (req) => {
    failedRequests.push(`${req.url()} (${req.failure()?.errorText})`);
  });

  await page.goto(preview.href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__FELT__ && window.__FELT__.ready), null, { timeout: 120000 });
  await page.waitForTimeout(1400);

  if (process.env.MEASURE_FPS) {
    // Measure live Chromium WebGL2 FPS over 45 frames
    const fps = await page.evaluate(
      () =>
        new Promise((resolve) => {
          let frames = 0;
          const t0 = performance.now();
          function tick() {
            frames++;
            if (frames >= 45) {
              resolve(Math.round((frames * 1000) / (performance.now() - t0)));
            } else {
              requestAnimationFrame(tick);
            }
          }
          requestAnimationFrame(tick);
        }),
    );
    console.log(`[QA] Measured Chromium WebGL2 FPS: ${fps}`);
  }

  // 1. Live beauty title screen (with rainy street window!)
  await page.screenshot({ path: path.join(OUT, '01_title.png') });
  console.log('[QA] Saved 01_title.png');

  // 2. Active aiming view + verify interactive mouse aim & drag-down pullback + Space strike!
  await page.click('#btn-play-run');
  await page.waitForTimeout(700);
  // Test horizontal mouse drag aim
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(695, 360, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  // Test downward mouse drag pullback + release strike
  await page.mouse.move(640, 300);
  await page.mouse.down();
  await page.mouse.move(640, 440, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(260);
  const afterMouseShot = await page.evaluate(() => window.__FELT__.getState());
  if (afterMouseShot.shotsRemaining >= 5) {
    throw new Error('Mouse drag-back strike did not fire shot!');
  }
  console.log('[QA] Verified mouse aim + drag-back strike! shotsRemaining =', afterMouseShot.shotsRemaining);

  // Reset to crisp fresh Ante 1 rack to test Space key hold-and-release & capture clean 02_aiming.png
  await page.evaluate(() => {
    window.__FELT__.startRun(false);
    window.__FELT__.setAim(0.035, 0.56);
  });
  await page.waitForTimeout(1000);
  await page.screenshot({ path: path.join(OUT, '02_aiming.png') });
  console.log('[QA] Saved 02_aiming.png');

  // Test Spacebar hold & release strike
  await page.keyboard.down('Space');
  await page.waitForTimeout(450);
  await page.keyboard.up('Space');
  await page.waitForTimeout(220);
  const afterSpaceShot = await page.evaluate(() => window.__FELT__.getState());
  if (afterSpaceShot.shotsRemaining >= 5) {
    throw new Error('Spacebar hold-release strike did not fire shot!');
  }
  console.log('[QA] Verified Spacebar hold-and-release strike! shotsRemaining =', afterSpaceShot.shotsRemaining);

  // 3. Action shot — Brass Bumper shockwave + Crystal Rack + Magnet field + live Chips×Mult callout!
  await page.evaluate(() => {
    window.__FELT__.setupShowcaseAction();
  });
  await page.waitForTimeout(360);
  await page.screenshot({ path: path.join(OUT, '03_action_shot.png') });
  console.log('[QA] Saved 03_action_shot.png');

  // Wait for shot to settle and inspect live score + window.OWA.score calls
  await page.waitForFunction(() => window.__FELT__.getState().phase !== 'shooting', null, { timeout: 300000 });
  const postActionState = await page.evaluate(() => window.__FELT__.getState());
  const owaCalls = await page.evaluate(() => window.__OWA_CALLS__);
  console.log('[QA] Post-action state:', JSON.stringify(postActionState));
  console.log('[QA] window.OWA.score live calls:', JSON.stringify(owaCalls));
  if (!owaCalls || owaCalls.length === 0 || owaCalls[owaCalls.length - 1].value <= 0) {
    throw new Error('No positive settled score was posted!');
  }

  // 4. Overhead tactical table view (verify dust faded to 0 + delicate magnetic field ring + pitch-black pockets!)
  await page.evaluate(() => {
    window.__FELT__.setOverhead(true);
  });
  await page.waitForTimeout(1400);
  await page.screenshot({ path: path.join(OUT, '04_overhead.png') });
  console.log('[QA] Saved 04_overhead.png');

  // 5. Between-rack Brass Relic Draft screen
  await page.evaluate(() => {
    window.__FELT__.setOverhead(false);
    window.__FELT__.openRelicDraftDemo();
  });
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUT, '05_relic_draft.png') });
  console.log('[QA] Saved 05_relic_draft.png');

  // Verify Victory / Run Summary Ledger overlay + OWA live score badge!
  await page.evaluate(() => {
    window.__FELT__.openSummaryDemo(true);
  });
  await page.waitForTimeout(500);
  const owaBadgeText = await page.textContent('.owa-score-pill');
  console.log('[QA] Victory summary OWA badge:', owaBadgeText?.trim());
  if (!owaBadgeText || !owaBadgeText.includes('POSTED')) {
    throw new Error('OWA live score badge missing from Victory/Summary ledger!');
  }

  // 6. Clean hero cover showcase frame (1280x720) -> converted to cover.jpg!
  await page.evaluate(() => {
    window.__FELT__.setCleanCoverMode(true);
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, '06_cover_raw.png') });
  console.log('[QA] Saved 06_cover_raw.png');
  if (failedRequests.length) throw Error(failedRequests.join('\n'));
  if (errors.length) throw Error(errors.join('\n'));
  await browser.close();
  console.log('[QA] Captures, controls and score checks passed.');
} finally {
  await server.close();
}
