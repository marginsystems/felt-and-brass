// Opt-in. Measure the full frame (including shadows and post-processing) on
// NVIDIA Chrome. CPU throttling changes main-thread speed, not GPU throughput.
import { writeFile } from 'node:fs/promises';

export async function instrument(page) {
  await page.addInitScript(() => {
    // Only time callbacks that actually submit scene geometry. Keep the
    // measurement callback itself outside the measured interval.
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = cb => raf(stamp => {
      const info = window.frameStats;
      if (!info || info.autoReset) return cb(stamp);
      const initial = info.render.calls, start = performance.now();
      cb(stamp);
      if (info.render.calls > initial) window.submitTime = performance.now() - start;
    });
    const devtools = window.__THREE_DEVTOOLS__ = new EventTarget();
    devtools.addEventListener('observe', ({ detail }) => {
      if (detail.isWebGLRenderer) window.frameStats = detail.info;
    });
  });
}

export async function checkPacing(page, out, renderer) {
  const session = await page.context().newCDPSession(page);
  const throttle = Number(process.env.SLOWDOWN || 4);
  const viewport = await page.evaluate(() => ({width: innerWidth, height: innerHeight, dpr: devicePixelRatio}));
  const report = { renderer, throttle, viewport, browser: page.context().browser().version(), target: await page.evaluate(() => window.__FELT__.inspectRender()) };
  console.log('Target', report.target, 'CPU slowdown', throttle);
  if (!report.target.complete || report.target.width !== viewport.width * viewport.dpr ||
      report.target.height !== viewport.height * viewport.dpr || report.target.samples !== 4) {
    throw Error('Expected a complete, full-resolution 4× MSAA target on NVIDIA');
  }
  await session.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  const sample = async (label, duration, settle = 800) => {
    await page.waitForTimeout(settle);
    report[label] = await page.evaluate(async ({ label, duration }) => {
      const stats = window.frameStats;
      if (!stats) throw Error('Missing Three.js renderer');
      const next = () => new Promise(requestAnimationFrame);
      const frames = [], calls = [], triangles = [], submit = [];
      const before = stats.autoReset;
      stats.autoReset = false;
      try {
        const start = await next();
        let stamp = start;
        if (label === 'break') window.__FELT__.fireShot(0, 0.96);
        do {
          stats.reset();
          window.submitTime = 0;
          if (label === 'aim') window.__FELT__.setAim(0.12 * Math.sin((stamp - start) * 0.003), 0.72);
          const now = await next();
          frames.push(now - stamp);
          calls.push(stats.render.calls);
          submit.push(window.submitTime);
          triangles.push(stats.render.triangles);
          stamp = now;
        } while (stamp - start < duration);
        function percentile(samples, p) {
          samples.sort((a,b) => a-b);
          return +samples[Math.ceil(p * samples.length) - 1].toFixed(1);
        }
        return { n: frames.length, fps: +(frames.length * 1000 / (stamp - start)).toFixed(1),
          p50ms: percentile(frames, .50), p95ms: percentile(frames, .95),
          p99ms: percentile(frames, .99), maxMs: percentile(frames, 1),
          // A 60 Hz rAF clock normally alternates 16 and 17 ms intervals.
          // Keep the spikes as well as the averages so drops stay visible.
          over25ms: frames.filter(dt => dt > 25).length,
          over50ms: frames.filter(dt => dt > 50).length,
          submit50ms: percentile(submit, .5), submit95ms: percentile(submit, .95),
          calls: percentile(calls, .5), triangles: percentile(triangles, .5),
          maxCalls: Math.max(...calls), minCalls: Math.min(...calls) };
      } finally {
        stats.autoReset = before;
        stats.reset();
      }
    }, {label, duration});
    console.log(label, JSON.stringify(report[label]));
    if (label !== 'pause' && !report[label].calls) throw Error('No frames drawn');
    await page.screenshot({path: out + '/' + label + '.jpg', quality: 93});
  };
  try {
    await page.evaluate(() => {
      window.__FELT__.startRun(true);
      window.__FELT__.setOverhead(true);
    });
    await sample('aim', 4000, 2000);
    await sample('break', 4000, 0);
    await page.click('#btn-pause');
    await sample('pause', 1000);
    await page.click('#btn-resume');
    // Reset the layout so the cue view never depends on how far the break
    // progressed on a throttled CPU.
    await page.evaluate(() => {
      window.__FELT__.startRun(true);
      window.__FELT__.setOverhead(false);
    });
    await sample('table', 3000, 1800);
    // Keep this separate from passing the functional rendering checks.
    // A single missed refresh disqualifies an otherwise fast sample.
    report.steady60 = [report.aim, report.break, report.table].every(sample =>
      sample.fps >= 59.5 && sample.p95ms <= 18 && sample.over25ms === 0 && sample.minCalls > 0);
    console.log('Steady 60 across all active samples:', report.steady60);
    await writeFile(out + '/profile.json', JSON.stringify(report, null, 2));
  } finally {
    await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await session.detach();
  }
}
