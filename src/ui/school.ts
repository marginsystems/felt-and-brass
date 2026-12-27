import type { AimPrediction, ShotInput } from '../sim/billiards-sim.ts';
import { DRILLS, type Verdict } from '../sim/practice.ts';
import type { PracticeMarks } from '../render/chalk.ts';

const key = 'felt-and-brass.school.v1';
const el = (id: string) => document.getElementById(id)!;

export class ShotSchool {
  index = -1;
  hints = true;
  shot: ShotInput | null = null;
  result: Verdict | null = null;
  replaying = false;
  record?: AimPrediction;
  private passed = 0;
  private marks: PracticeMarks;
  private cancelStroke: () => void;
  private overlay = el('school-overlay');

  constructor(marks: PracticeMarks, enter: (index: number, keepAim?: boolean) => void, leave: () => void,
    cancelStroke: () => void) {
    this.marks = marks;
    this.cancelStroke = cancelStroke;
    try { this.passed = Number(localStorage.getItem(key)) & ((1 << DRILLS.length) - 1); } catch { /* session only */ }
    DRILLS.forEach((d, index) => {
      const button = document.createElement('button');
      button.className = 'drill';
      button.innerHTML = `<span>${index + 1}</span><b>${d.name}</b><small></small>`;
      button.addEventListener('click', () => enter(index));
      el('drills').append(button);
    });
    this.updateProgress();
    const lessons = el('btn-lessons');
    lessons.onclick = () => this.choose();
    // Chrome can deliver touchend without synthesizing a click just after
    // rotation. Accept a single stationary tap, preserving scroll and cancel.
    let start: Touch | undefined;
    lessons.addEventListener('touchstart', event => {
      start = event.touches.length === 1 ? event.touches[0] : undefined;
    }, { passive: true });
    lessons.addEventListener('touchcancel', () => { start = undefined; });
    lessons.addEventListener('touchend', event => {
      const tap = start;
      start = undefined;
      if (!tap || event.touches.length || !event.cancelable) return;
      const end = event.changedTouches[0];
      if (end.identifier !== tap.identifier || Math.hypot(end.clientX - tap.clientX, end.clientY - tap.clientY) > 8 ||
          !lessons.contains(document.elementFromPoint(end.clientX, end.clientY))) return;
      event.preventDefault();
      this.choose();
    }, { passive: false });
    el('btn-school-back').onclick = () => this.close();
    el('btn-practice').onclick = () => this.choose();
    el('btn-hint').onclick = () => {
      this.hints = !this.hints;
      this.update();
    };
    el('btn-retry').onclick = () => enter(this.index, !!this.result);
    el('btn-next').onclick = () => {
      if (this.index + 1 < DRILLS.length) enter(this.index + 1);
      else leave();
    };
  }

  get choosing(): boolean { return !this.overlay.classList.contains('hidden'); }
  get active(): boolean { return this.index >= 0; }
  get current() { return DRILLS[this.index]; }

  choose(): void {
    this.cancelStroke();
    this.overlay.classList.remove('hidden');
    this.overlay.scrollTop = 0;
    el('hud').inert = el('title-overlay').inert = true;
    el('drills').querySelector('button')?.focus({ preventScroll: true });
  }

  close(): void {
    this.overlay.classList.add('hidden');
    el('hud').inert = el('title-overlay').inert = false;
  }

  reset(index = -1): void {
    this.close();
    this.index = index;
    this.shot = null;
    this.record = undefined;
    this.replaying = false;
    this.result = null;
    el('hud').classList.toggle('practice', this.active);
    el('hud').classList.remove('worked-example');
    el('btn-restart-pause').textContent = this.active ? 'RESET DRILL' : 'NEW RUN';
    this.marks.visible = this.active;
    this.update();
  }

  finish(result: Verdict): void {
    this.replaying = false;
    this.result = result;
    if (result.made) {
      this.passed |= 1 << this.index;
      try { localStorage.setItem(key, String(this.passed)); } catch { /* session only */ }
      this.updateProgress();
    }
    this.update();
  }

  private updateProgress(): void {
    let n = 0;
    [...el('drills').children].forEach((button, i) => {
      const done = !!(this.passed & (1 << i));
      if (done) n++;
      button.classList.toggle('done', done);
      button.querySelector('small')!.textContent = done ? '✓ Passed' : 'Play →';
    });
    el('school-progress').textContent = n ? `${n} of ${DRILLS.length} passed` : `${DRILLS.length} drills + Beat the ghost`;
  }

  update(): void {
    if (!this.active) return;
    const d = this.current;
    const ready = !this.shot;
    const showHint = ready && this.hints;
    this.marks.showDrill(d, showHint, this.result ? this.record : undefined);
    el('lesson-number').textContent = `${this.index + 1} / ${DRILLS.length}`;
    el('lesson-name').textContent = this.replaying ? 'Slow motion' : this.result ? this.result.made ? 'Drill passed' : 'Try again' : d.name;
    el('lesson-goal').textContent = this.result?.feedback ?? d.goal;
    const spin = d.sideSpin ? `${Math.round(d.sideSpin * 100)}% right` : d.topSpin ? `${Math.round(Math.abs(d.topSpin) * 100)}% ${d.topSpin > 0 ? 'follow' : 'draw'}` : 'center tip';
    el('lesson-tip').textContent = showHint ? d.tip :
      this.shot ? `Played at ${Math.round(this.shot.power * 100)}% power` : 'Gold shows the object ball. Blue shows the white after contact.';
    el('hud').classList.toggle('worked-example', showHint);
    el('power-mark').style.left = `${d.power * 100}%`;
    el('tip-mark').style.left = `${50 + (d.sideSpin ?? 0) * 32}%`;
    el('tip-mark').style.top = `${50 - d.topSpin * 32}%`;
    el('lesson').classList.toggle('passed', !!this.result?.made);
    el('btn-review').classList.toggle('hidden', !this.result);
    el('btn-retry').textContent = this.result ? 'Retry' : 'Reset';
    el('btn-hint').classList.toggle('hidden', !ready);
    el('btn-hint').setAttribute('aria-pressed', String(this.hints));
    el('btn-hint').textContent = this.hints ? 'Hint on' : 'Hint off';
    el('btn-next').textContent = this.index === DRILLS.length - 1 ? 'Finish' : 'Next →';
    const objective = d.bank ? 'One cushion' : d.zone ? 'Pot + position' : d.pocket.startsWith('side') ? 'Side pocket' : 'Corner pocket';
    const brief = this.result ? this.result.feedback.split('. ')[0] : this.shot ? `${Math.round(this.shot.power * 100)}% power`
      : showHint ? `${Math.round(100 * d.power)}% · ${spin}` : objective;
    el('lesson-brief').textContent = brief;
    el('lesson-guide').textContent = showHint ? `${Math.round(100 * d.power)}% power · ${spin}` : '';
  }
}
