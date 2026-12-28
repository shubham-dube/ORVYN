import type { ServerMessage } from '@orvyn/contracts';
import { b64, PcChannel, pcNonce, type PcPairing, unb64 } from '@orvyn/vault-crypto';
import { canVideo, PcVideo } from './pc-video';

/**
 * A terminal session with my PC (spec 0021 step 3, ADR-0019). Everything but finding it is encrypted with the key the PC
 * showed at pairing. Shells live on the PC: when the network drops, this finds the PC again and goes on where it was.
 */
export interface PcTerm {
  id: string;
  name: string;
  since: number;
  exit: number | null;
  /** tells me when what runs in it ends */
  watch?: boolean;
}
export interface PcShell {
  id: string;
  name: string;
}
export interface PcEntry {
  name: string;
  path: string;
  dir: boolean;
  size: number;
  /** unix ms */
  modified?: number | null;
}
export interface PcFiles {
  path: string;
  parent: string | null;
  list: PcEntry[];
  cut: boolean;
}
export type PcArea = [x: number, y: number, w: number, h: number];
/** From a part of all screens to a part of the one shown. */
export function onPicture([x, y, w, h]: PcArea, [ax, ay, aw, ah]: PcArea): PcArea {
  return [(x - ax) / aw, (y - ay) / ah, w / aw, h / ah];
}
/** What the remote deck knows (spec 0021 #11). */
export interface PcDeck {
  sound: { volume: number; muted: boolean } | null;
  files: PcFiles | null;
  clip: string | null;
  /** the last picture or file that arrived whole */
  file: { name: string; blob: Blob } | null;
  /** of the one on its way, 0..1 */
  progress: number | null;
  /** the live screen, its latest picture */
  screen: Blob | null;
  live: boolean;
  /** the live screen as video, when there is a straight way to the PC; it wins over `screen` */
  video: MediaStream | null;
  /** the part of all its screens that the video shows: x, y, width, height, 0..1 */
  area: PcArea;
  /** Desktop, Downloads… and the drives */
  places: PcEntry[];
  /** of a file going to the PC, 0..1 */
  sending: number | null;
}
/** A mouse or a key on the PC; x and y are 0..1 of all its screens together. */
export type PcInput =
  | { k: 'move' | 'down' | 'up'; x: number; y: number }
  | { k: 'click'; x: number; y: number; right?: boolean; double?: boolean }
  | { k: 'scroll'; x: number; y: number; dy: number }
  | { k: 'text'; text: string }
  | { k: 'key'; key: string };
export type PcDeckAsk =
  | { t: 'deck' }
  | { t: 'do'; what: 'lock' | 'sleep' | 'mute' | 'volume'; v?: number }
  | { t: 'open'; url: string }
  | { t: 'clip'; text?: string }
  | { t: 'shot' }
  | { t: 'files'; path?: string | null }
  | { t: 'get'; path: string }
  | { t: 'places' }
  | { t: 'openfile'; path: string };

/** Pilot on the PC (spec 0039): what it was asked, what it does, and what it waits for. */
export interface PcPilot {
  status: 'idle' | 'thinking' | 'working' | 'paused' | 'allow' | 'asking' | 'done' | 'failed' | 'stopped';
  wish: string;
  steps: { text: string; ok: boolean | null; /** where, of all screens */ at?: PcArea }[];
  say: string;
  risk: string | null;
  spent: number;
  cap: number;
  /** which AI has a key on the PC */
  keys: string[];
  /** done from memory, without an AI; `wrong` forgets that and asks one */
  skill?: boolean;
  /** what waits for its time; `when` in words */
  later?: { id: string; wish: string; when: string }[];
}
export type PcPilotAsk =
  | { do: 'view' | 'stop' | 'continue' | 'no' | 'wrong' }
  | { do: 'start'; wish: string }
  | { do: 'drop'; id: string }
  /** `n`: how many steps were shown with the question, so a late yes is not taken for the next one */
  | { do: 'yes'; n: number }
  | { do: 'say'; text: string };

export type PcStatus =
  'finding' | 'offline' | 'off' | 'locked' | 'pin' | 'open' | 'idle' | 'removed' | 'ended';

type Told =
  | { t: 'hello'; pc: string; shells: PcShell[]; terms: PcTerm[]; pilot?: boolean; video?: boolean }
  | { t: 'video'; sdp: string | null; area?: PcArea }
  | { t: 'pilot'; view: PcPilot }
  | { t: 'badpin'; left: number }
  | { t: 'opened'; id: string; terms: PcTerm[] }
  | { t: 'terms'; terms: PcTerm[] }
  | { t: 'out'; id: string; d: string; end: number; reset: boolean }
  | { t: 'exit'; id: string; code: number }
  | { t: 'deck'; sound: PcDeck['sound'] }
  | ({ t: 'files' } & PcFiles)
  | { t: 'clip'; text: string }
  | { t: 'did'; what: string }
  | { t: 'places'; list: PcEntry[] }
  | { t: 'putgot'; n: number }
  | { t: 'saved'; path: string; name: string }
  | { t: 'blob'; id: number; name: string; size: number; part: number }
  | { t: 'part'; id: number; n: number; d: string }
  | { t: 'error'; text: string }
  | { t: 'end'; why: string }
  | { t: 'pong' };

export interface PcTransport {
  /** false when there is no connection now */
  send(frame: { type: 'pc'; to?: string; s: string; d: string }): boolean;
  on(h: (m: ServerMessage) => void): () => void;
}
export interface PcEvents {
  changed(): void;
  output(id: string, text: string, reset: boolean): void;
  opened(id: string): void;
  problem(text: string): void;
  did(what: string): void;
}

const FIND_MS = 6_000;
/** a part of a file sent to the PC */
const PART = 24 * 1024;
const PING_MS = 20_000;
const QUIET_MS = 8_000;
const PASTE = 8_000;
/** What a terminal answers by itself (where the cursor is, what it is): the PC has answered already. */
const REPORT = /\x1b(\[(\d+;\d+R|[?>=]?[\d;]*c|\d*n|\?[\d;]*\$y|[IO])|[\]P][^\x07\x1b]*(\x07|\x1b\\))/g;

export class PcLink {
  status: PcStatus = 'finding';
  shells: PcShell[] = [];
  terms: PcTerm[] = [];
  /** this PC has Pilot; an older ORVYN there would end the session if asked */
  hasPilot = false;
  pilot: PcPilot | null = null;
  remote: PcDeck = {
    sound: null,
    files: null,
    clip: null,
    file: null,
    progress: null,
    screen: null,
    live: false,
    video: null,
    area: [0, 0, 1, 1],
    places: [],
    sending: null,
  };
  /** this PC can send its screen as video; not tried again in this session once it failed */
  private canFilm = false;
  private film: PcVideo | null = null;
  private outgoing: { name: string; bytes: Uint8Array; done(saved: string | null): void } | null = null;
  private coming: { id: number; name: string; size: number; parts: Uint8Array<ArrayBuffer>[] } | null = null;
  /** tries left after a wrong PIN */
  left: number | null = null;
  private s = '';
  private to = '';
  private chan: PcChannel | null = null;
  private pin: string | null = null;
  /** how much of each shell is here already */
  private ends = new Map<string, number>();
  private sizes = new Map<string, [number, number]>();
  private timers: ReturnType<typeof setTimeout>[] = [];
  private again = 0;
  private stopped = false;
  private readonly off: () => void;

  constructor(
    private readonly pair: PcPairing,
    private readonly net: PcTransport,
    private readonly events: PcEvents,
    private readonly deviceName: string,
  ) {
    this.off = net.on((m) => {
      if (m.type === 'hello') {
        if (
          this.status === 'finding' ||
          this.status === 'offline' ||
          this.status === 'open' ||
          this.status === 'pin'
        )
          void this.connect();
      } else if (m.type === 'pc' && m.s === this.s) this.frame(m.from, m.d);
    });
  }

  /** Looks for the PC (again). The PIN is kept in memory only, until the session ends. */
  async connect(): Promise<void> {
    if (this.stopped) return;
    this.clear();
    this.chan = null;
    this.to = '';
    this.unfilm();
    this.coming = null;
    this.outgoing?.done(null);
    this.outgoing = null;
    this.remote = { ...this.remote, progress: null, sending: null };
    const s = await pcNonce();
    if (this.stopped) return;
    this.s = s;
    this.set('finding');
    this.net.send({ type: 'pc', s, d: `o.${this.pair.id}` });
    this.later(FIND_MS, () => {
      if (this.status === 'finding') this.set('offline');
    });
  }

  stop(): void {
    if (this.stopped) return;
    if (this.chan) this.ask({ t: 'bye' });
    this.unfilm();
    this.stopped = true;
    this.pin = null;
    this.clear();
    this.off();
  }

  enterPin(pin: string): void {
    this.pin = pin;
    if (this.chan) this.ask({ t: 'auth', pin, name: this.deviceName });
  }
  open(shell: string | undefined, cols: number, rows: number): void {
    this.ask({ t: 'new', shell, cols, rows });
  }
  attach(id: string, cols: number, rows: number): void {
    this.sizes.set(id, [cols, rows]);
    this.ask({ t: 'attach', id, cols, rows, from: this.ends.get(id) ?? 0 });
  }
  /** The screen here is gone; next time from the start. */
  detach(id: string): void {
    this.ends.delete(id);
    this.sizes.delete(id);
    if (this.status === 'open') this.ask({ t: 'detach', id });
  }
  resize(id: string, cols: number, rows: number): void {
    this.sizes.set(id, [cols, rows]);
    if (this.status === 'open') this.ask({ t: 'size', id, cols, rows });
  }
  /** False when it did not go out: nothing typed is sent later by surprise. */
  type(id: string, text: string): boolean {
    const clean = text.replace(REPORT, '');
    if (this.status !== 'open') return false;
    for (let i = 0; i < clean.length; i += PASTE) this.ask({ t: 'in', id, d: clean.slice(i, i + PASTE) });
    return true;
  }
  deck(m: PcDeckAsk): void {
    if (this.status === 'open') this.ask({ ...m });
    else this.events.problem('Not connected');
  }
  pilotAsk(m: PcPilotAsk): void {
    if (this.status !== 'open') this.events.problem('Not connected');
    else if (this.hasPilot) this.ask({ t: 'pilot', ...m });
  }
  /** The screen as it changes. Sharp sends more; fast is for a slow connection. */
  live(on: boolean, sharp = true): void {
    this.remote = { ...this.remote, live: on };
    const filmed = this.film !== null;
    this.unfilm();
    if (this.status === 'open') {
      if (filmed && !on) this.ask({ t: 'video' });
      // pictures at once; the PC stops them when the video is there
      this.ask({ t: 'live', on, width: sharp ? 1600 : 960, quality: sharp ? 65 : 45 });
      if (on && this.canFilm && canVideo()) {
        const film: PcVideo = new PcVideo({
          offer: (sdp) => this.film === film && this.ask({ t: 'video', sdp, width: sharp ? 1920 : 1280 }),
          shown: (video) => {
            if (this.film !== film) return;
            this.remote = { ...this.remote, video };
            this.events.changed();
          },
          gone: () => this.film === film && this.unfilmed(),
        });
        this.film = film;
      }
    }
    this.events.changed();
  }
  input(i: PcInput): void {
    if (this.status !== 'open') return;
    if (!this.film?.send(i)) this.ask({ t: 'input', ...i });
  }
  /** A file into the PC's Downloads; its path there, or null. */
  put(name: string, bytes: Uint8Array): Promise<string | null> {
    if (this.status !== 'open' || this.outgoing) return Promise.resolve(null);
    return new Promise((done) => {
      this.outgoing = { name, bytes, done };
      this.remote = { ...this.remote, sending: 0 };
      this.events.changed();
      this.ask({ t: 'put', name, size: bytes.length });
    });
  }
  watch(id: string, on: boolean): void {
    this.ask({ t: 'watch', id, on });
  }
  close(id: string): void {
    this.ends.delete(id);
    this.sizes.delete(id);
    this.ask({ t: 'close', id });
  }

  // ------------------------------------------------------------------ inside
  private set(s: PcStatus) {
    this.status = s;
    this.events.changed();
  }
  private unfilm() {
    this.film?.close();
    this.film = null;
    if (this.remote.video) this.remote = { ...this.remote, video: null, area: [0, 0, 1, 1] };
  }
  /** No way through, or it broke: pictures from here on. */
  private unfilmed() {
    this.canFilm = false;
    if (this.remote.live) this.live(true);
  }
  private later(ms: number, f: () => void) {
    this.timers.push(setTimeout(f, ms));
  }
  private clear() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  private ask(m: Record<string, unknown>) {
    if (!this.chan) return;
    if (!this.net.send({ type: 'pc', to: this.to, s: this.s, d: this.chan.seal(JSON.stringify(m)) }))
      this.chan = null; // the next connection starts again
  }

  private frame(from: string, d: string) {
    if (!this.chan && !this.to && d.startsWith('r.')) {
      this.to = from;
      this.chan = new PcChannel(this.pair.key, `${this.s}.${d.slice(2)}`, 'c');
      this.clear();
      if (this.pin) this.enterPin(this.pin);
      else this.set('pin');
      // a device that only claims to be the PC can't answer anything
      if (this.pin) this.later(FIND_MS * 2, () => this.status === 'finding' && this.set('offline'));
      return;
    }
    if (this.to && from !== this.to) return;
    if (d.startsWith('x.')) return this.ended(d.slice(2));
    if (!this.chan) return;
    let m: Told;
    try {
      m = JSON.parse(this.chan.open(d)) as Told;
    } catch {
      return this.ended('gone');
    }
    this.told(m);
  }

  private ended(why: string) {
    this.chan = null;
    this.s = '';
    this.clear();
    if (why === 'gone') {
      // a message went missing on the way: start again, slower each time
      this.set('finding');
      return this.later(Math.min(10_000, 300 * 2 ** this.again++), () => void this.connect());
    }
    this.pin = null;
    this.left = null;
    this.set(
      why === 'off' || why === 'locked' || why === 'idle' || why === 'removed' ? why : ('ended' as const),
    );
  }

  private arrived() {
    const c = this.coming;
    if (!c) return;
    const have = c.parts.reduce((n, p) => n + p.length, 0);
    // a live picture shows no progress: it is replaced in a moment anyway
    if (c.name !== 'live.jpg') this.remote = { ...this.remote, progress: c.size ? have / c.size : 1 };
    if (have >= c.size) {
      const picture = c.name === 'screen.jpg' || c.name === 'live.jpg';
      const blob = new Blob(c.parts, { type: picture ? 'image/jpeg' : 'application/octet-stream' });
      this.remote =
        c.name === 'live.jpg'
          ? { ...this.remote, progress: null, screen: blob }
          : { ...this.remote, progress: null, file: { name: c.name, blob } };
      this.coming = null;
    }
    this.events.changed();
  }

  private beat() {
    this.clear();
    this.later(PING_MS, () => {
      this.ask({ t: 'ping' });
      this.later(QUIET_MS, () => void this.connect());
    });
  }

  private told(m: Told) {
    if (this.status === 'open') this.beat();
    switch (m.t) {
      case 'hello': {
        // back after a drop: the live screen goes on
        if (this.remote.live) queueMicrotask(() => this.live(true));
        this.shells = m.shells;
        this.terms = m.terms;
        this.hasPilot = m.pilot === true;
        this.canFilm = m.video === true;
        if (!this.hasPilot) this.pilot = null;
        this.left = null;
        this.again = 0;
        this.set('open');
        this.pilotAsk({ do: 'view' });
        this.beat();
        for (const [id, [c, r]] of this.sizes)
          if (m.terms.some((t) => t.id === id)) this.attach(id, c, r);
          else this.ends.delete(id);
        break;
      }
      case 'badpin':
        this.pin = null;
        this.left = m.left;
        this.set('pin');
        break;
      case 'video':
        if (!this.film) break;
        if (m.sdp) {
          this.remote = { ...this.remote, area: m.area ?? [0, 0, 1, 1] };
          this.film.answer(m.sdp);
        } else this.unfilmed();
        break;
      case 'pilot':
        this.pilot = m.view;
        this.events.changed();
        break;
      case 'opened':
        this.terms = m.terms;
        this.ends.set(m.id, 0);
        this.events.opened(m.id);
        this.events.changed();
        break;
      case 'terms':
        this.terms = m.terms;
        this.events.changed();
        break;
      case 'out':
        this.ends.set(m.id, m.end);
        this.events.output(m.id, m.d, m.reset);
        this.ask({ t: 'ack', id: m.id, end: m.end });
        break;
      case 'exit':
        this.terms = this.terms.map((t) => (t.id === m.id ? { ...t, exit: m.code } : t));
        this.events.changed();
        break;
      case 'deck':
        this.remote = { ...this.remote, sound: m.sound };
        this.events.changed();
        break;
      case 'files':
        this.remote = { ...this.remote, files: { path: m.path, parent: m.parent, list: m.list, cut: m.cut } };
        this.events.changed();
        break;
      case 'clip':
        this.remote = { ...this.remote, clip: m.text };
        this.events.changed();
        this.remote = { ...this.remote, clip: null };
        break;
      case 'blob':
        this.coming = { id: m.id, name: m.name, size: m.size, parts: [] };
        if (m.name !== 'live.jpg') this.remote = { ...this.remote, progress: 0 };
        this.arrived();
        break;
      case 'part': {
        const c = this.coming;
        if (!c || c.id !== m.id || c.parts.length !== m.n) break;
        c.parts.push(new Uint8Array(unb64(m.d)));
        this.ask({ t: 'got', id: c.id, n: c.parts.length });
        this.arrived();
        break;
      }
      case 'places':
        this.remote = { ...this.remote, places: m.list };
        this.events.changed();
        break;
      case 'putgot': {
        const o = this.outgoing;
        if (!o) break;
        const from = m.n * PART;
        this.remote = { ...this.remote, sending: o.bytes.length ? from / o.bytes.length : 1 };
        this.events.changed();
        if (from < o.bytes.length)
          this.ask({ t: 'putpart', n: m.n, d: b64(o.bytes.slice(from, from + PART)) });
        break;
      }
      case 'saved':
        this.outgoing?.done(m.path);
        this.outgoing = null;
        this.remote = { ...this.remote, sending: null };
        this.events.changed();
        break;
      case 'did':
        this.events.did(m.what);
        break;
      case 'error':
        if (this.outgoing) {
          this.outgoing.done(null);
          this.outgoing = null;
          this.remote = { ...this.remote, sending: null };
        }
        this.events.problem(m.text);
        break;
      case 'end':
        this.ended(m.why);
        break;
      case 'pong':
        break;
    }
  }
}

// ------------------------------------------------------------------ the pairings of this browser
// The key is encrypted under a browser key that can't be read out, so a copy of the saved data is not enough. The PIN is
// never kept: it is checked on the PC, which counts the tries.

interface Saved {
  id: string;
  user: string;
  name: string;
  iv: Uint8Array<ArrayBuffer>;
  key: ArrayBuffer;
  wrap: CryptoKey;
}

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('orvyn-pc', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('pairs', { keyPath: 'id' });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error('indexedDB'));
  });
}
async function store<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  try {
    return await new Promise<T>((resolve, reject) => {
      const r = f(d.transaction('pairs', mode).objectStore('pairs'));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error('indexedDB'));
    });
  } finally {
    d.close();
  }
}

export async function savePairing(user: string, p: PcPairing): Promise<void> {
  const wrap = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrap, new Uint8Array(p.key));
  await store('readwrite', (s) => s.put({ id: p.id, user, name: p.name, iv, key, wrap } satisfies Saved));
}
export async function pairings(user: string): Promise<PcPairing[]> {
  const all = (await store('readonly', (s) => s.getAll())) as Saved[];
  return Promise.all(
    all
      .filter((x) => x.user === user)
      .map(async (x) => ({
        id: x.id,
        name: x.name,
        key: new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: x.iv }, x.wrap, x.key)),
      })),
  );
}
export async function forgetPairing(id: string): Promise<void> {
  await store('readwrite', (s) => s.delete(id));
}
