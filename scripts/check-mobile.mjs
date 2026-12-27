import assert from 'node:assert/strict';

// Test the rendered hit areas before tapping. Locator.tap() alone can scroll
// an offscreen control into view and hide a regression on a small phone.
async function layout(page, screen, selectors) {
  await page.evaluate(({ screen, selectors }) => {
    const boxes = [];
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      const rect = node?.getBoundingClientRect();
      const fail = reason => {
        throw Error(`${screen}: ${selector} ${reason} at ${JSON.stringify(rect)}`);
      };
      if (!node?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
          !rect.width || !rect.height || rect.left < -0.5 || rect.top < -0.5 ||
          rect.right > innerWidth + 0.5 || rect.bottom > innerHeight + 0.5) fail('hidden or offscreen');
      if (node.matches('button, a, #power-plaque, #spin-ball-pad')) {
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        if (!node.contains(hit) || node.matches(':disabled')) fail('not tappable');
      }
      for (const other of boxes) {
        const dx = Math.min(rect.right, other.rect.right) - Math.max(rect.left, other.rect.left);
        const dy = Math.min(rect.bottom, other.rect.bottom) - Math.max(rect.top, other.rect.top);
        if (dx > 0.5 && dy > 0.5) fail(`overlaps ${other.selector} by ${dx} × ${dy}`);
      }
      boxes.push({ selector, rect });
    }
  }, { screen, selectors });
}

// The camera must leave all six pockets and every ball on bare cloth, even
// when drill instructions wrap or an OS inset changes the height of a bar.
export async function checkTable(page) {
  return page.evaluate(() => {
    const points = window.__FELT__.tablePoints();
    const top = document.querySelector('.table-top').getBoundingClientRect().bottom;
    const bottom = document.querySelector('.table-bottom').getBoundingClientRect().top;
    if (points.filter(p => p.type === 'pocket').length !== 6) throw Error('Missing pockets');
    for (const p of points) {
      if (p.x < 4 || p.x > innerWidth - 4 || p.y < top + 4 || p.y > bottom - 4 ||
          document.elementFromPoint(p.x, p.y)?.id !== 'game-canvas') {
        throw Error('Covered table point ' + JSON.stringify({p, top, bottom, innerWidth, innerHeight}));
      }
    }
    return points;
  });
}

/** Called by visual.mjs on a muted, touch-enabled page. Read state only.
 * All aim, shot and navigation actions go through Chromium's touch input. */
export async function mobile(page, snap) {
  assert.ok(await page.evaluate(() => navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches));
  const state = () => page.evaluate(() => window.__FELT__.getState());
  const tap = selector => page.locator(selector).tap();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ id: 1, x, y, radiusX: 4, radiusY: 4, force: 0.6 }],
  });
  const stroke = async (x, y, power) => {
    const before = await state();
    const travel = Math.min(190, page.viewportSize().height * 0.4);
    await touch('touchStart', x, y);
    await touch('touchMove', x, y + 10 + Math.round(travel * power));
    await page.waitForFunction(pct => document.querySelector('#hud-power-pct').textContent === pct,
      Math.round(power * 100) + '%', { timeout: 15000 });
    assert.ok(Math.abs((await state()).power - power) < 0.005);
    await touch('touchEnd');
    const shot = await state();
    assert.equal(shot.phase, 'shooting');
    assert.equal(shot.shotsRemaining, before.shotsRemaining - 1);
    assert.equal(shot.power, 0);
  };
  const controls = ['#btn-cam-toggle', '#btn-pause', '#spin-ball-pad', '#power-plaque'];
  const lesson = ['#btn-lessons', '#btn-retry', '#btn-next'];

  try {
    for (const [width, height] of [[320, 568], [568, 320]]) {
      const name = `phone-${width}x${height}`;
      await page.setViewportSize({ width, height });
      await snap(name + '-title', 550);
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [width, height]);
      await layout(page, name + ' title', ['.title-logo', '#btn-play-run', '#btn-practice', '#btn-play-daily', '#maker']);
      await tap('#btn-practice');
      await snap(name + '-school', 500);
      await layout(page, name + ' school', ['#school-overlay .draft-title', '.drill:first-child', '.drill:nth-child(2)']);
      await tap('.drill:first-child');
      await snap(name + '-lesson', 400);
      assert.equal((await state()).practice, 0);
      assert.equal(await page.innerText('#lesson-name'), 'Straight in');
      assert.ok(await page.getByRole('button', { name: /Shot school/i }).isVisible());
      await layout(page, name + ' lesson', ['#lesson', '.plaque-shots', '#fine-aim', '#power-plaque', '.plaque-spin']);
      await layout(page, name + ' input', [...controls, ...lesson, '#btn-hint', '#nudge-left', '#nudge-right']);

      // Break the default alignment, then reacquire the 1 by tapping it.
      const points = await checkTable(page);
      const {x: tx, y: ty} = points.at(-1);
      const line = (await state()).aim;
      await touch('touchStart', tx, ty);
      await touch('touchMove', tx + 32, ty);
      await touch('touchEnd');
      assert.ok((await state()).aim > line + 0.05);
      await page.touchscreen.tap(tx, ty);
      await page.waitForFunction(a => Math.abs(window.__FELT__.getState().aim - a) < 0.0001,
        line, { timeout: 30000 });
      await stroke(tx, ty, 0.28);
      await page.waitForFunction(() => window.__FELT__.getState().made !== null, null, { timeout: 240000 });
      await snap(name + '-result', 200);
      assert.equal((await state()).made, true, await page.innerText('#lesson-goal'));
      await layout(page, name + ' result', [...lesson, '#btn-review', '#btn-pause']);
      await tap('#btn-pause');
      await snap(name + '-pause', 550);
      await layout(page, name + ' pause', ['#pause-overlay .draft-title', '#btn-resume', '#btn-restart-pause', '#btn-title-pause']);
      await tap('#btn-title-pause');
    }

    assert.deepEqual(await page.evaluate(() => window.scores), []);
    await tap('#btn-play-run');
    await snap('phone-landscape-run', 550);
    assert.equal((await state()).practice, -1);
    await layout(page, 'landscape rack', ['.plaque-score', '.plaque-shots', '#power-plaque', '.plaque-spin']);
    await layout(page, 'landscape controls', [...controls, '#hud-shots-pips', '#hud-rack-score']);
    await checkTable(page);
    // Rotate with a live pull, then lift the finger. This must not cost a shot.
    await touch('touchStart', 284, 126);
    await touch('touchMove', 284, 190);
    assert.ok((await state()).power > 0.4);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.waitForFunction(() => innerWidth === 320 && window.__FELT__.getState().power === 0);
    await touch('touchEnd');
    await snap('phone-portrait-run', 400);
    assert.equal((await state()).shotsRemaining, 5);
    await checkTable(page);
    await page.setViewportSize({ width: 568, height: 320 });
    await page.waitForFunction(() => innerWidth === 568);
    await stroke(284, 126, 1);
    assert.equal(await page.locator('.shot-pip.spent').count(), 1);
    await snap('phone-landscape-break', 310);
    console.log('Small-phone touch aim, straight pots, menu layout and landscape break passed.');
  } finally {
    await cdp.detach();
  }
}
