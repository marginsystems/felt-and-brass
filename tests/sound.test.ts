import assert from 'node:assert/strict';
import test from 'node:test';
import { ParlorAudio } from '../src/audio/parlor-audio.ts';

test('restoring mute creates no audio and unmuting explicitly requests the room tone', () => {
  const audio = new ParlorAudio();
  audio.setMuted(true);
  audio.unlock(); // No browser or AudioContext is available in this test.
  let unlocks = 0;
  audio.unlock = () => { ++unlocks; };
  assert.equal(audio.toggleMute(), false);
  assert.equal(unlocks, 1);
  assert.equal(audio.toggleMute(), true);
  assert.equal(unlocks, 1);
});
