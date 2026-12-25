import type { ReactNode } from 'react';
import type { Settings } from '../../../shared/types.ts';
import { api } from '../lib.ts';
import { useToast } from '../ui.tsx';

export interface OutletPatch { name?: string; timezone?: string; countryCode?: string; open?: boolean; settings?: Partial<Settings> }

/** Saves one change right away. The new value comes back through the live state. */
export function useSaveOutlet() {
  const toast = useToast();
  return (patch: OutletPatch) => api('PATCH', '/outlet', patch).catch(e => toast({ text: e.message, bad: true }));
}

/** One setting: its name on the left and its control on the right. */
export function Line({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <div className="line"><div><b>{title}</b>{hint && <p className="sub">{hint}</p>}</div>{children}</div>;
}
