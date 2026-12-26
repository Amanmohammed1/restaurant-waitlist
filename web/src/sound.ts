/** Sound on the guest's phone. Browsers allow it only after a tap, so joining and every later tap turn it on. */
import { useEffect, useSyncExternalStore } from 'react';

let audio: AudioContext | undefined;
let quiet: ReturnType<typeof setTimeout>;
let hush = () => {};
const soundOn = () => audio?.state === 'running';

export function allowSound() {
  if (!audio) {
    audio = new AudioContext();
    audio.onstatechange = () => dispatchEvent(new Event('sound'));
  }
  return audio.resume().catch(() => {});
}

/** The ring, as a rising melody that ends in a trill: start in seconds, pitch in hertz, length in seconds. */
const RISE = [1046.5, 1318.5, 1568, 2093, 1568, 2093];
const RING = [
  ...RISE.map((hz, i) => [i * 0.12, hz, 0.2]),
  ...Array.from({ length: 14 }, (_, i) => [0.72 + i * 0.055, i % 2 ? 2093 : 2637, 0.09]),
];
/** How far one ring lies from the next. */
const EVERY = 1.65;

/**
 * Plays the ring twice, and returns a function that cuts it short. A page cannot turn up the phone's volume, so the ring itself is as loud as a phone can play:
 * bright tones near 3 kHz, where small speakers and ears are strongest, pushed to the full level.
 */
export function melody(ctx: BaseAudioContext) {
  const [thin, bright, full] = [ctx.createBiquadFilter(), ctx.createBiquadFilter(), ctx.createWaveShaper()];
  thin.type = 'highpass';
  thin.frequency.value = 600;
  bright.type = 'peaking';
  bright.frequency.value = 3000;
  bright.Q.value = 0.8;
  bright.gain.value = 9;
  full.curve = Float32Array.from({ length: 2049 }, (_, i) => 0.88 * Math.tanh((i / 1024 - 1) * 4));
  full.oversample = '4x';
  thin.connect(bright).connect(full).connect(ctx.destination);
  for (const from of [0, EVERY])
    for (const [at, hz, length] of RING) {
      const [osc, gain] = [ctx.createOscillator(), ctx.createGain()];
      const start = ctx.currentTime + 0.02 + from + at;
      osc.type = 'triangle';
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.9, start + 0.004);
      gain.gain.setValueAtTime(0.9, start + length * 0.6);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
      osc.connect(gain).connect(thin);
      osc.start(start);
      osc.stop(start + length);
    }
  return () => full.disconnect();
}

export function chime() {
  if (!audio || !soundOn()) return;
  // An iPhone in silent mode plays page sounds only as "playback". That stops the guest's music, so it lasts only for the ring.
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (session) session.type = 'playback';
  hush = melody(audio);
  clearTimeout(quiet);
  if (session) quiet = setTimeout(() => (session.type = 'auto'), 5000);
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
    const t = setInterval(ring, 2 * EVERY * 1000);
    const end = setTimeout(() => clearInterval(t), 60_000);
    return () => {
      clearInterval(t);
      clearTimeout(end);
      hush();
      navigator.vibrate?.(0);
    };
  }, [on, ready]);
  return ready;
}
