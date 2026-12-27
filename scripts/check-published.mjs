import assert from 'node:assert/strict';

// Exercise the same sandboxed iframe that players see, without submitting scores.
export async function checkPublished(page, out) {
  const host = process.env.PRODUCTION_URL;
  const assets = new Map();
  await page.addInitScript(() => {
    if (window.top === window) {
      localStorage.setItem('owa:vol:3f23d90bc9e1f746918a1d40', JSON.stringify({level:1,muted:true}));
    }
  });
  page.on('response', r => {
    if (r.url().startsWith('https://play.openwebarcade.com/b/')) {
      assets.set(r.url(), r.status());
      if (!r.ok()) console.error('Asset error', r.status(), r.url());
    }
  });
  await page.goto(host, {waitUntil:'domcontentloaded'});
  const frame = await (await page.waitForSelector('#game')).contentFrame();
  assert.ok(frame);
  await frame.waitForFunction(() => window.__FELT__?.ready || document.querySelector('#loading-status')?.textContent.includes('Failed'));
  const src = await page.getAttribute('#game','src');
  console.log('Published frame',src);
  if (process.env.BUILD_ID) assert.ok(src.endsWith('/' + process.env.BUILD_ID + '/'));
  const js = [...assets.keys()].find(k => k.startsWith(src + 'assets/index-') && k.endsWith('.js'));
  console.log('Script',js);
  assert.ok(js && assets.get(js) === 200);
  if (process.env.BUNDLE) assert.ok(js.endsWith('/'+process.env.BUNDLE));
  // The same rule as HANDHELD in src/main.ts.
  const phone = await frame.evaluate(() => matchMedia('(pointer: coarse)').matches ||
    navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  for (const path of phone
    ? ['lightfield/diffuse.bin', ...['parlor.glb','room-light.ktx2','reflections.ktx2','street.ktx2',
      'lm_table.ktx2','lm_arch.ktx2','lm_props.ktx2'].map(name => 'phone/' + name)]
    : ['models/parlor.glb','hdr/room-pmrem.bin','lightfield/diffuse.bin','lightfield/reflections.bin',
      'skies/parlor/cobblestone_street_night_4k.hdr','textures/lm_table.webp','textures/lm_arch.webp','textures/lm_props.webp']) {
    assert.equal(assets.get(src+path), 200, path);
  }
  const info = await frame.evaluate(() => ({
    field:window.__FELT__?.lightfieldReady, render:window.__FELT__?.inspectRender(),
  }));
  console.log('Production lighting and render target',info);
  assert.ok(info.field && info.render.complete);
  await frame.waitForSelector('#btn-practice',{state:'visible'});
  await page.screenshot({path:out+'/live.jpg',quality:96});
  await frame.click('#btn-practice');
  assert.equal(await frame.locator('.drill').count(),7);
  await frame.locator('.drill').first().click();
  await page.mouse.move(700,380);
  await page.mouse.down();
  await page.mouse.move(700,443,{steps:5});
  await page.mouse.up();
  await frame.waitForFunction(() => window.__FELT__.getState().made !== null,null,{timeout:240000});
  assert.equal(await frame.evaluate(()=>window.__FELT__.getState().made),true);
  await page.screenshot({path:out+'/live-drill.jpg',quality:95});
  console.log('Published drill passed',await frame.innerText('#lesson-name'));
  await frame.click('#btn-lessons');
  await frame.click('#btn-ghost');
  await frame.click('#match-action');
  assert.equal(await frame.evaluate(()=>window.__FELT__.getState().match.placing), false);
  await frame.click('#match-exit');
  console.log('Published ghost placement passed');
}
