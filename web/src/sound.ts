/** Sound on the guest's phone. Browsers allow it only after a tap, so joining and every later tap turn it on. */
import { useEffect, useSyncExternalStore } from 'react';

let audio: AudioContext | undefined;
let quiet: ReturnType<typeof setTimeout>;
const soundOn = () => audio?.state === 'running';

export function allowSound() {
  if (!audio) {
    audio = new AudioContext();
    audio.onstatechange = () => dispatchEvent(new Event('sound'));
  }
  return audio.resume().catch(() => {});
}

/** A rising bell melody: start in seconds, pitch in hertz, length in seconds. */
const MELODY = [
  [0, 784, 0.9], [0.15, 1046.5, 0.9], [0.3, 1318.5, 0.9], [0.45, 1568, 1.1],
  [0.85, 1318.5, 0.8], [1, 1568, 0.8], [1.15, 2093, 2], [1.15, 1318.5, 2], [1.15, 1046.5, 2],
];
/** What makes a tone sound like a bell: pitch, loudness and length, each relative to the main tone. */
const BELL = [[1, 1, 1], [2, 0.4, 0.6], [3.01, 0.18, 0.35], [5.4, 0.07, 0.15]];

/** Plays the melody once and returns its length in seconds. */
export function melody(ctx: BaseAudioContext) {
  const out = ctx.createDynamicsCompressor();
  const [volume, echo, repeat] = [ctx.createGain(), ctx.createDelay(), ctx.createGain()];
  volume.gain.value = 0.5;
  echo.delayTime.value = 0.19;
  repeat.gain.value = 0.28;
  volume.connect(out).connect(ctx.destination);
  volume.connect(echo).connect(repeat).connect(out);
  repeat.connect(echo);
  for (const [at, hz, length] of MELODY)
    for (const [pitch, loud, long] of BELL) {
      const [osc, gain] = [ctx.createOscillator(), ctx.createGain()];
      const start = ctx.currentTime + 0.02 + at;
      osc.frequency.value = hz * pitch;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(loud, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length * long);
      osc.connect(gain).connect(volume);
      osc.start(start);
      osc.stop(start + length * long);
    }
  return 3.2;
}

export function chime() {
  if (!audio || !soundOn()) return;
  // An iPhone in silent mode plays page sounds only as "playback". That stops the guest's music, so it lasts only for the ring.
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (session) session.type = 'playback';
  const seconds = melody(audio);
  clearTimeout(quiet);
  if (session) quiet = setTimeout(() => (session.type = 'auto'), seconds * 1000 + 1500);
}

/** Rings for a minute while `on`. Returns whether the browser allows sound now. */
export function useBell(on: boolean) {
  const ready = useSyncExternalStore(changed => {
    addEventListener('sound', changed);
    return () => removeEventListener('sound', changed);
  }, soundOn);
  useEffect(() => {
    const back = () => void (audio && document.visibilityState === 'visible' && allowSound());
    document.addEventListener('click', allowSound, true);
    document.addEventListener('visibilitychange', back);
    return () => {
      document.removeEventListener('click', allowSound, true);
      document.removeEventListener('visibilitychange', back);
    };
  }, []);
  useEffect(() => {
    if (!on) return;
    const ring = () => {
      chime();
      navigator.vibrate?.([300, 120, 300, 120, 600]);
    };
    ring();
    const t = setInterval(ring, 4000);
    const end = setTimeout(() => clearInterval(t), 60_000);
    return () => {
      clearInterval(t);
      clearTimeout(end);
      navigator.vibrate?.(0);
    };
  }, [on, ready]);
  return ready;
}
