/** What a guest may see: their own place, never other guests' details. */
import { aheadOf, forecast, isAway, quoteFor, toRange } from '../../shared/engine.ts';
import { type Brand, type GuestView, imageUrl, type JoinInfo, type Party } from '../../shared/types.ts';
import type { loadWorld } from './store.ts';

type Snapshot = Awaited<ReturnType<typeof loadWorld>>;

const brand = ({ outlet, settings }: Snapshot): Brand => ({
  name: outlet.name, slug: outlet.slug, color: settings.color, logo: imageUrl(outlet, 'logo'), cover: imageUrl(outlet, 'cover'),
});

export function guestView(w: Snapshot, p: Party, waits = forecast(w)): GuestView {
  const waiting = p.status === 'waiting';
  return {
    now: w.now,
    outlet: brand(w),
    party: {
      name: p.name, size: p.size, status: p.status, joinedAt: p.joinedAt, notBefore: isAway(p, w.now) ? p.notBefore : null,
      comingBack: p.comingBack && isAway(p, w.now), holdUntil: p.holdUntil, onWay: p.onWay, tableLabel: p.tableLabel,
    },
    ahead: waiting ? aheadOf(p, w) : 0,
    wait: waiting ? toRange(waits.get(p.id)) : null,
    delaysLeft: Math.max(0, w.settings.maxDelays - p.delays),
  };
}

export function joinInfo(w: Snapshot): JoinInfo {
  const waits: JoinInfo['waits'] = {};
  for (let n = 1; n <= w.settings.maxOnlineParty; n++) waits[n] = quoteFor(n, null, w);
  return {
    ...brand(w), countryCode: w.outlet.countryCode,
    open: w.outlet.open && w.settings.selfJoin, maxParty: w.settings.maxOnlineParty,
    areas: w.areas.filter(a => w.tables.some(t => t.areaId === a.id)).map(a => ({ id: a.id, name: a.name })), waits,
  };
}
