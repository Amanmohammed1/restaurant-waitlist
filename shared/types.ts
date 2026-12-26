export type Shape = 'round' | 'square' | 'long';
export type Role = 'manager' | 'host';
export type Status = 'waiting' | 'notified' | 'seated' | 'done' | 'left' | 'noshow';

export interface Area {
  id: string;
  name: string;
  cols: number;
  rows: number;
}

export interface Table {
  id: string;
  areaId: string;
  label: string;
  seats: number;
  minParty: number;
  shape: Shape;
  x: number;
  y: number;
  rotated: boolean;
  /** Ids of tables this one can be pushed together with. */
  joins: string[];
}

export interface Floor {
  areas: Area[];
  tables: Table[];
}

/** All times are epoch milliseconds. */
export interface Party {
  id: string;
  name: string;
  phone: string | null;
  size: number;
  areaId: string | null;
  note: string;
  status: Status;
  source: 'host' | 'guest' | 'walkin';
  sample: boolean;
  joinedAt: number;
  /** Queue position is the sort order of this value. */
  orderAt: number;
  /** The guest asked not to be called before this time. */
  notBefore: number | null;
  /** True when the guest left and will return at `notBefore`. */
  comingBack: boolean;
  delays: number;
  passes: number;
  quoteLow: number | null;
  quoteHigh: number | null;
  tableIds: string[];
  tableLabel: string;
  notifiedAt: number | null;
  holdUntil: number | null;
  onWay: boolean;
  seatedAt: number | null;
  /** The host said the party is still seated until about this time. */
  extendedTo: number | null;
  endedAt: number | null;
  token: string;
  rev: number;
}

export const MESSAGE_KINDS = ['joined', 'nearly', 'ready', 'reminder'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const IMAGE_KINDS = ['logo', 'cover'] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

export interface Settings {
  color: string;
  /** Versions of the uploaded pictures. */
  logo: string | null;
  cover: string | null;
  holdMinutes: number;
  maxDelays: number;
  /** After this many skips a party goes first for any table that fits. */
  skipLimit: number;
  /** Usual dining minutes for parties of 1-2, 3-4, 5-6 and 7 or more. */
  dining: [number, number, number, number];
  selfJoin: boolean;
  maxOnlineParty: number;
  messages: Record<MessageKind, { on: boolean; text: string }>;
}

export interface Message {
  id: string;
  partyId: string;
  kind: string;
  body: string;
  direction: 'out' | 'in';
  /** `todo` waits for the host to send it from their own WhatsApp. */
  status: 'todo' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'received';
  error: string | null;
  at: number;
}

export interface Outlet {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  countryCode: string;
  isDemo: boolean;
  open: boolean;
  whatsapp: 'manual' | 'cloud';
  settings: Settings;
}

export interface HostState extends Floor {
  now: number;
  role: Role;
  outlet: Outlet;
  parties: Party[];
  /** Latest outgoing message per party. */
  messages: Record<string, Message>;
}

/** How a restaurant looks to its guests. The pictures are addresses. */
export interface Brand {
  name: string;
  slug: string;
  color: string;
  logo: string | null;
  cover: string | null;
}
export const imageUrl = (o: Pick<Outlet, 'slug' | 'settings'>, kind: ImageKind) =>
  o.settings[kind] && `/api/images/${o.slug}/${kind}?v=${o.settings[kind]}`;

export interface GuestView {
  now: number;
  outlet: Brand;
  party: Pick<
    Party,
    'name' | 'size' | 'status' | 'joinedAt' | 'notBefore' | 'comingBack' | 'holdUntil' | 'onWay' | 'tableLabel'
  >;
  ahead: number;
  wait: [number, number] | null;
  delaysLeft: number;
}

export interface JoinInfo extends Brand {
  countryCode: string;
  open: boolean;
  maxParty: number;
  areas: { id: string; name: string }[];
  waits: Record<number, [number, number] | null>;
}

export const DEFAULT_SETTINGS: Settings = {
  color: '#1f5135',
  logo: null,
  cover: null,
  holdMinutes: 10,
  maxDelays: 2,
  skipLimit: 3,
  dining: [45, 60, 75, 90],
  selfJoin: true,
  maxOnlineParty: 12,
  messages: {
    joined: {
      on: true,
      text: 'Hi {name}, you are on the waitlist at {restaurant} for {size}. Expected wait: {wait}. See your place live: {link}',
    },
    nearly: { on: true, text: 'Hi {name}, it is nearly your turn at {restaurant}. Please come back to the restaurant now. {link}' },
    ready: {
      on: true,
      text: 'Hi {name}, table {table} is ready for you at {restaurant}. Please come to the front desk within {minutes} minutes. {link}',
    },
    reminder: { on: true, text: 'Hi {name}, we can hold your table for 3 more minutes. Are you on your way? {link}' },
  },
};
