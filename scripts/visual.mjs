// Run with Playwright on a Mergestorm box against a built, static dist/.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { mkdirSync } from 'node:fs';
import { once } from 'node:events';
const win = process.platform === 'win32';
const root = resolve('dist');
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const server = createServer(async (req,res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = resolve(root, path === '/' ? 'index.html' : '.' + path);
    if(!file.startsWith(root + sep)) throw new Error('bad path');
    const data = await readFile(file);
    res.writeHead(200, {'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Content-Length': data.length});
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
const out = process.env.OUT || 'qa_shots';
mkdirSync(out, {recursive:true});
const errors = [];
let browser, processServer;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const flags = ['--mute-audio', '--enable-webgl', '--enable-automation'];
  if (!win && process.env.MERGESTORM_BOX === '1') {
    if (process.env.SWIFT) flags.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
    else flags.push('--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist');
  }
  processServer = await chromium.launchServer({ channel: win ? 'chrome' : undefined, headless: !win, args: flags });
  const args = processServer.process().spawnargs;
  if (!args.includes('--mute-audio')) throw Error('Need muted Chrome');
  browser = await chromium.connect(processServer.wsEndpoint());
  const viewport = process.env.LANDSCAPE ? {width:844,height:390} : {width:390,height:844};
  const page = await browser.newPage(process.env.MOBILE
    ? {viewport, isMobile:true, hasTouch:true, deviceScaleFactor:Number(process.env.DPR || 2)}
    : {viewport:{width:1366,height:768}});
  page.setDefaultTimeout(100000);
  // On Linux, KTX2Loader avoids the ASTC and ETC2 textures that phones use and picks BC7,
  // which a software renderer decodes again for every pixel. Take the phone's path.
  if (process.env.MOBILE) await page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, 'platform', {get: () => 'iPhone'}));
  page.on('pageerror',e=>{ errors.push(e.message); console.error(e.message); });
  page.on('console',msg=>{
    if (process.env.CHECK_FALLBACK && msg.location().url.includes('/lightfield/') && msg.text().includes('404')) return;
    if(msg.type()==='error'||/GL_INVALID|GL_OUT_OF_MEMORY|Shader Error|WebGL.*(?:warning|error)/i.test(msg.text())){errors.push(msg.text()); console.error(msg.text());}});
  page.on('requestfailed',req=>{errors.push(req.url()); console.log('failed',req.url())});

  const renderer = await page.evaluate(()=>{
    const gl=document.createElement('canvas').getContext('webgl2');
    if(!gl) return null;
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
  });
  console.log({renderer});
  if(!renderer || (win && !renderer.includes('NVIDIA'))) throw Error('Unexpected renderer');
  if (process.env.PRODUCTION_URL) {
    const { checkPublished } = await import('./check-published.mjs');
    await checkPublished(page, out);
  } else {
  await page.addInitScript(()=>{
    localStorage.setItem('felt-and-brass.muted','1');
    window.scores = [];
    window.OWA={score:(v,meta)=>window.scores.push([v,meta])};
  });
  const rootUrl = new URL('http://127.0.0.1:'+server.address().port+'/');
  rootUrl.searchParams.set('mute','1');
  if (process.env.LIMITED_GL) await page.addInitScript(keepHDR => {
    const gl = WebGL2RenderingContext.prototype;
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 2 });
    const get = gl.getExtension;
    gl.getExtension = function (name) {
      return !keepHDR && /EXT_color_buffer_(half_)?float/i.test(name) ? null : get.call(this, name);
    };
    const parameters = gl.getInternalformatParameter;
    gl.getInternalformatParameter = function (target, format, pname) {
      if (pname === this.SAMPLES) return new Int32Array(0);
      return parameters.call(this, target, format, pname);
    };
  }, process.env.LIMITED_GL === 'hdr');
  if (process.env.PACING) {
    if (!win || !process.env.MOBILE) throw Error('Use MOBILE=1 on the NVIDIA box');
    await (await import('./check-pacing.mjs')).instrument(page);
  }
  await page.goto(rootUrl.href);
  await page.waitForFunction(()=>window.__FELT__?.ready || document.querySelector('#loading-status')?.textContent.includes('Failed'));
  if(!await page.evaluate(()=>window.__FELT__?.ready)) throw Error('boot failed');
  if (process.env.CHECK_FALLBACK && await page.evaluate(()=>window.__FELT__.lightfieldReady)) throw Error('Unexpected lightfield');
  const snap = async(name,ms=950)=>{
    // CSS transitions follow wall time. Camera smoothing counts at most
    // 50 ms per frame even on a slow software renderer.
    await page.evaluate(({ms, frames}) => new Promise(resolve => {
      const start = performance.now();
      const next = () => --frames <= 0 && performance.now() - start >= ms
        ? resolve() : requestAnimationFrame(next);
      requestAnimationFrame(next);
    }), {ms, frames: Math.min(27, Math.ceil(ms / 50))});
    await page.screenshot({path:out+'/'+name+'.jpg',quality:95});
    const rt = await page.evaluate(()=>window.__FELT__.inspectRender());
    console.log(name,rt.width,rt.height,rt.mode,rt.samples,rt.complete);
    if (!rt.complete || rt.mode==='MSAA' && rt.samples!==4) errors.push('invalid scene target '+name);
    if (!rt.depthBits || rt.canvasDepth) errors.push('unexpected depth buffers '+name);
    if (process.env.LIMITED_GL) {
      const filter = process.env.LIMITED_GL === 'hdr' ? 'SMAA' : 'FXAA';
      const [w,h] = await page.evaluate(()=>[innerWidth,innerHeight].map(n => Math.floor(n * devicePixelRatio)));
      if (rt.mode !== 'SSAA + ' + filter || rt.width !== 2*w || rt.height !== 2*h || rt.samples)
        errors.push('missing spatial fallback '+name);
    }
  };
  const run = f=>page.evaluate(f);
  if (process.env.LIGHT && !await run(()=>window.__FELT__.lightfieldReady)) throw Error('no lightfield');
  if (process.env.PACING) {
    await (await import('./check-pacing.mjs')).checkPacing(page, out, renderer);
  } else if (process.env.SMALL_PHONE) {
    const { mobile } = await import('./check-mobile.mjs');
    await mobile(page,snap);
  } else if (process.env.LIMITED_GL) {
    await page.setViewportSize({width:640,height:360});
    await page.click('#btn-practice');
    await page.locator('.drill').first().click();
    await snap('fallback',550);
  } else if (process.env.COVER) {
    await page.setViewportSize({width:1600,height:900});
    await run(()=>window.__FELT__.setCleanCoverMode(true,true));
    await snap('eight',320);
    await run(()=>window.__FELT__.setCamera([-0.66,0.95,0.24],[-0.34,0.859,0.06],30));
    await snap('eight-tight',160);
    await run(()=>window.__FELT__.setCamera([-0.77,0.943,0.37],[-0.34,0.869,0.06],25));
    await snap('eight-low',160);
    await run(()=>window.__FELT__.setCleanCoverMode(true));
    await snap('parlor',320);
    await run(()=>window.__FELT__.setCamera([-1.67,1.32,1.146],[0.12,1.08,-0.24],48));
    await snap('club',320);
    await run(()=>window.__FELT__.setCamera([0.22,0.994,0.35],[0.67,0.853,0],32));
    await snap('brass',160);
  } else if (process.env.MOBILE) {
    const { touch } = await import('./check-play.mjs');
    await touch(page,snap);
  } else if (process.env.CHECK_PLAY) {
    const { play } = await import('./check-play.mjs');
    await play(page,snap);
  } else {
  await snap('title',550);
  await snap('orbit',300);
  await page.click('#btn-practice');
  await snap('lessons',600);
  await page.locator('.drill').nth(0).click();
  await snap('straight',500);
  await page.click('#btn-next');
  await snap('cut',250);
  await page.click('#btn-next');
  await page.click('#btn-next');
  await snap('follow',250);
  await page.setViewportSize({width:390,height:844});
  await snap('phone',300);
  await page.setViewportSize({width:844,height:390});
  await snap('landscape',300);
  await page.setViewportSize({width:480,height:270});
  await snap('small',300);
  await page.click('#btn-lessons');
  await page.locator('#school-overlay').waitFor({state:'visible'});
  await page.click('#btn-school-back');
  await page.setViewportSize({width:390,height:844});
  await page.click('#btn-pause');
  await snap('pause',500);
  await page.click('#btn-title-pause');
  await snap('title-phone',550);
  await page.click('#btn-play-run');
  await snap('run-phone',1350);
  await page.setViewportSize({width:1366,height:768});
  await snap('run',400);
  await page.keyboard.press('v');
  await snap('table',350);
  if (process.env.LIGHT) {
    await run(()=>window.__FELT__.setCleanCoverMode(true,true));
    await snap('key',300);
    await run(()=>window.__FELT__.setLightfieldEnabled(false,true));
    await snap('no-diffuse',160);
    await run(()=>window.__FELT__.setLightfieldEnabled(true,false));
    await snap('no-specular',160);
    await run(()=>window.__FELT__.setLightfieldEnabled(true,true));
    await run(()=>window.__FELT__.setCleanCoverMode(true));
    await run(()=>window.__FELT__.setCamera([0.18,1.06,0.54],[0.69,0.85,0],24));
    await snap('rack',250);
    await run(()=>window.__FELT__.setCamera([0,1.36,1.35],[0,1.7,-3.2],48));
    await snap('window',250);
  }
  }
  }
  console.log('errors',errors.length);
  if(errors.length) throw Error(errors.join('\n'));
} finally {
  if(browser) await browser.close();
  if(processServer) await processServer.close();
  server.close();
}
