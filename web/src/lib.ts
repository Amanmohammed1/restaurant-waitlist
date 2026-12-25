import { useEffect, useRef, useState } from 'react';

export const APP_NAME = 'Tablewait';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T = any>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body !== undefined || method === 'POST' ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : method === 'POST' ? '{}' : undefined,
    });
  } catch {
    throw new ApiError(0, 'No connection. Check the internet and try again.');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, json?.error ?? 'Something went wrong. Please try again.');
  return json;
}

/** Difference between this device's clock and the server's, so timers agree on every screen. */
let clockOffset = 0;
export const serverNow = () => Date.now() + clockOffset;

/** Keeps the latest state from a live stream, and reconnects by itself. */
export function useLive<T extends { now: number }>(path: string, stream = `${path}/stream`) {
  const [data, setData] = useState<T | null>(null);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout>;
    let stopped = false;
    const open = () => {
      source = new EventSource(`/api${stream}`);
      source.onmessage = e => {
        const next: T = JSON.parse(e.data);
        clockOffset = next.now - Date.now();
        setData(next);
        setOnline(true);
        setError(null);
      };
      source.onerror = async () => {
        setOnline(false);
        source?.close();
        // Find out why: signed out, page gone, or just no connection.
        const problem = await api('GET', path).then(() => null, (x: ApiError) => x);
        if (stopped) return;
        if (problem && [401, 403, 404].includes(problem.status)) return setError(problem);
        retry = setTimeout(open, 2000);
      };
    };
    const wake = () => {
      if (document.visibilityState !== 'visible' || source?.readyState === EventSource.OPEN) return;
      clearTimeout(retry);
      source?.close();
      open();
    };
    open();
    // Free hosting puts the app to sleep without new requests, and an open stream does not count as one.
    const awake = setInterval(() => document.visibilityState === 'visible' && fetch('/healthz').catch(() => {}), 5 * 60_000);
    document.addEventListener('visibilitychange', wake);
    addEventListener('online', wake);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(awake);
      source?.close();
      document.removeEventListener('visibilitychange', wake);
      removeEventListener('online', wake);
    };
  }, [path, stream]);

  return { data, online, error };
}

/** Re-renders on a timer and returns the server time. */
export function useNow(everyMs = 1000) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return serverNow();
}

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!ref.current) return;
    const watch = new ResizeObserver(([e]) => setSize({ width: e.contentRect.width, height: e.contentRect.height }));
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return [ref, size] as const;
}

export function useMedia(query: string) {
  const [match, setMatch] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const update = () => setMatch(m.matches);
    update();
    m.addEventListener('change', update);
    return () => m.removeEventListener('change', update);
  }, [query]);
  return match;
}

/** Stops the screen from turning off while the page is open. */
export function useStayAwake(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const take = () =>
      document.visibilityState === 'visible' &&
      navigator.wakeLock.request('screen').then(l => (done ? void l.release() : void (lock = l)), () => {});
    take();
    document.addEventListener('visibilitychange', take);
    return () => {
      done = true;
      lock?.release();
      document.removeEventListener('visibilitychange', take);
    };
  }, [on]);
}

export const minutes = (ms: number) => Math.max(0, Math.floor(ms / 60_000));
export const people = (n: number) => (n === 1 ? '1 person' : `${n} people`);
export const clock = (ms: number, timeZone?: string) => new Date(ms).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone });
export const countdown = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const showPhone = (digits: string) =>
  digits.startsWith('91') && digits.length === 12 ? `+91 ${digits.slice(2, 7)} ${digits.slice(7)}` : `+${digits}`;

/** Black or white, whichever is easier to read on this colour. */
export function onColor(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? '#17201a' : '#ffffff';
}

/** Copies text. Browsers only allow the modern way on https, so a local network demo uses the old one. */
export async function copy(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const box = Object.assign(document.createElement('textarea'), { value: text });
  document.body.append(box);
  box.select();
  document.execCommand('copy');
  box.remove();
}

/** A random UUID that also works without https. */
export function newId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
