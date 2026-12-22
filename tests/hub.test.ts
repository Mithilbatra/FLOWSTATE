import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../backend/config';
import { BusyError, Hub } from '../backend/hub';
import type { ScreenRead } from '../backend/vision';
import { screenRead } from './helpers';

const fixture = JSON.parse(readFileSync('data/fixtures/football-data-sample.json', 'utf8'));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
// tick() is private; the tests drive one update at a time instead of the timer loop.
const tick = (hub: Hub, advance = true) => (hub as unknown as { tick(a: boolean): Promise<void> }).tick(advance);

afterEach(() => vi.unstubAllGlobals());

describe('Hub live mode', () => {
  it('keeps showing the live match between polls instead of flipping to demo data', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('status=') ? json({ matches: [fixture] }) : json(fixture))));
    const hub = new Hub({ ...loadConfig({}), mode: 'live', apiKey: 'k' });
    await hub.refresh();
    expect(hub.current()?.mode).toBe('live');
    await tick(hub);
    await hub.refresh();
    expect(hub.current()?.mode).toBe('live');
  });

  it('keeps the real match through an API error, then falls back after 5 minutes (audit #1)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let fail = false;
      vi.stubGlobal('fetch', vi.fn(async (url: string) => (fail ? json({ message: 'down' }, 403) : url.includes('status=') ? json({ matches: [fixture] }) : json(fixture))));
      const hub = new Hub({ ...loadConfig({}), mode: 'live', apiKey: 'k' });
      await hub.refresh();
      const live = hub.current()!;
      fail = true;
      vi.setSystemTime(Date.now() + 20_000); // past the provider's 10 s cache
      await hub.refresh();
      const held = hub.current()!;
      expect(held.mode).toBe('live');
      expect(held.home.name).toBe(live.home.name);
      expect(held.notice).toMatch(/last live reading, retrying/);
      expect(held.momentum).toEqual(live.momentum); // flow history kept, not reset by a demo match
      vi.setSystemTime(Date.now() + 5 * 60_000);
      await hub.refresh();
      expect(hub.current()!.mode).toBe('demo');
      expect(hub.current()!.notice).toMatch(/showing demo data/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('switches to demo when the live match ends, and a later API error does not bring it back (audit #4)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let matches = [fixture];
      let fail = false;
      vi.stubGlobal('fetch', vi.fn(async (url: string) => (fail ? json({ message: 'down' }, 403) : url.includes('status=') ? json({ matches }) : json(fixture))));
      const hub = new Hub({ ...loadConfig({}), mode: 'live', apiKey: 'k' });
      await hub.refresh();
      expect(hub.current()!.mode).toBe('live');
      matches = []; // final whistle: nothing is in play any more
      vi.setSystemTime(Date.now() + 20_000); // past the provider's 10 s cache
      await hub.refresh();
      expect(hub.current()).toMatchObject({ mode: 'demo', notice: 'No live matches right now — showing demo data.' });
      fail = true;
      vi.setSystemTime(Date.now() + 20_000);
      await hub.refresh();
      expect(hub.current()!.mode).toBe('demo'); // not the finished match, held as if the API had only blipped
      expect(hub.current()!.notice).toMatch(/Live API unavailable .* showing demo data/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the demo fallback moving while the API is down, without re-polling every update', async () => {
    const fetchMock = vi.fn(async () => json({ message: 'bad token' }, 403));
    vi.stubGlobal('fetch', fetchMock);
    const hub = new Hub({ ...loadConfig({}), mode: 'live', apiKey: 'bad' });
    await hub.refresh();
    const calls = fetchMock.mock.calls.length;
    const first = hub.current()!;
    expect(first.mode).toBe('demo');
    expect(first.notice).toMatch(/Live API unavailable/);
    await tick(hub);
    await tick(hub);
    expect(fetchMock.mock.calls.length).toBe(calls);
    expect(hub.current()!.minute).toBe(first.minute + 2);
  });

  it('keeps the demo match moving while a live request hangs', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
      const hub = new Hub({ ...loadConfig({}), mode: 'live', apiKey: 'k' });
      hub.start();
      await vi.advanceTimersByTimeAsync(2_500);
      const first = hub.current()!;
      expect(first).toMatchObject({ mode: 'demo', notice: 'Waiting for the live API — showing demo data.' });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(hub.current()!.minute).toBeGreaterThan(first.minute);
      hub.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a live answer that lands after a match was recognised on screen, or after a switch to demo', async () => {
    for (const [meanwhile, mode] of [
      [(hub: Hub) => hub.ingestFrame('AAAA'), 'screen'],
      [(hub: Hub) => hub.setConfig({ mode: 'demo' }), 'demo'],
    ] as const) {
      let land!: () => void;
      const landed = new Promise<void>((resolve) => (land = resolve));
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        await landed;
        return url.includes('status=') ? json({ matches: [fixture] }) : json(fixture);
      }));
      const hub = new Hub({ ...loadConfig({}), mode: 'live', apiKey: 'k' }, async () => screenRead());
      const poll = hub.refresh();
      await meanwhile(hub);
      land();
      await poll;
      expect(hub.current()!.mode).toBe(mode);
    }
  });

  it('tries a corrected API key at once, even when it arrives during a poll with the old one', async () => {
    let reject!: () => void;
    const rejected = new Promise<void>((resolve) => (reject = resolve));
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (new Headers(init.headers).get('X-Auth-Token') === 'good') return url.includes('status=') ? json({ matches: [fixture] }) : json(fixture);
      await rejected;
      return json({ message: 'bad token' }, 403);
    }));
    const hub = new Hub({ ...loadConfig({}), mode: 'live', apiKey: 'bad' });
    const poll = hub.refresh();
    await hub.setConfig({ apiKey: 'good' });
    reject();
    await poll;
    await tick(hub);
    expect(hub.current()!.mode).toBe('live');
  });
});

describe('Hub screen mode', () => {
  // Barcelona 1-0 Real Madrid early in the second half, Madrid attacking.
  const read = (over: Partial<ScreenRead> = {}) =>
    screenRead({
      home_team: 'BAR', away_team: 'RMA', home_score: 1, clock: '55:10', period: 'second_half',
      possession: 'away', attacking_team: 'away', danger: 'final_third', caption: 'Madrid probing down the right.', ...over,
    });

  it('publishes what was read from the screen, then returns to demo when stopped', async () => {
    const hub = new Hub(loadConfig({}), async () => read());
    await expect(hub.ingestFrame('AAAA')).resolves.toEqual({ read: 'BAR 1–0 RMA · 55:10 · RMA attacking', football: true });
    const m = hub.current()!;
    expect(m.mode).toBe('screen');
    expect(m.score).toEqual({ home: 1, away: 0 });
    expect(m.minute).toBe(56);
    expect(m.insights[0]).toMatchObject({ id: 'live-read', text: 'Madrid probing down the right.' });
    await hub.stopScreen();
    expect(hub.current()!.mode).toBe('demo');
  });

  it('shows a notice until a match is recognised', async () => {
    const hub = new Hub(loadConfig({}), async () => read({ football_visible: false }));
    await hub.ingestFrame('AAAA');
    expect(hub.current()!.mode).toBe('demo');
    expect(hub.current()!.notice).toMatch(/Scanning your screen/);
  });

  it('ends the scan when frames stop arriving, and clears the scanning notice', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const hub = new Hub(loadConfig({}), async () => read({ football_visible: false }));
      await hub.ingestFrame('AAAA');
      expect(hub.current()!.notice).toMatch(/Scanning your screen/);
      vi.setSystemTime(Date.now() + 601_000);
      await tick(hub);
      expect(hub.current()!.mode).toBe('demo');
      expect(hub.current()!.notice).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not show a live-API error banner over screen data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ message: 'bad token' }, 403)));
    const hub = new Hub({ ...loadConfig({}), mode: 'live', apiKey: 'bad' }, async () => read());
    await hub.refresh();
    expect(hub.current()!.notice).toMatch(/Live API unavailable/);
    await hub.ingestFrame('AAAA');
    expect(hub.current()!.mode).toBe('screen');
    expect(hub.current()!.notice).toBeUndefined();
  });

  it('drops a frame that finishes after the user pressed stop (audit #4)', async () => {
    let release!: (r: ScreenRead) => void;
    const hub = new Hub(loadConfig({}), () => new Promise((resolve) => (release = resolve)));
    const inflight = hub.ingestFrame('AAAA');
    await hub.stopScreen();
    release(read());
    await expect(inflight).resolves.toEqual({ read: 'Scan stopped', football: true });
    expect(hub.current()!.mode).toBe('demo');
  });

  it('keeps the scan through a paused video, marked as paused (audit #2)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const hub = new Hub(loadConfig({}), async () => read());
      await hub.ingestFrame('AAAA');
      vi.setSystemTime(Date.now() + 10_000); // the overlay's next frame comes 10 s later
      await hub.ingestFrame('AAAA');
      vi.setSystemTime(Date.now() + 61_000); // paused: unchanged frames are not sent
      await tick(hub);
      expect(hub.current()!.mode).toBe('screen');
      expect(hub.current()!.notice).toMatch(/paused/);
      await hub.ingestFrame('AAAA'); // resumed
      expect(hub.current()!.screen?.frames).toBe(3);
      expect(hub.current()!.notice).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the match and its flow history through a 15-minute half-time show', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let next = read();
      const hub = new Hub(loadConfig({}), async () => next);
      const frame = async (r: ScreenRead) => {
        next = r;
        vi.setSystemTime(Date.now() + 10_000);
        await hub.ingestFrame('AAAA');
      };
      for (const clock of ['43:00', '44:00', '45:00', '45:00 +1:00', '45:00 +2:00']) await frame(read({ clock, period: 'first_half' }));
      const flow = hub.current()!.momentum;
      for (let i = 0; i < 90; i++) await frame(read({ football_visible: false })); // studio, pundits, adverts
      expect(hub.current()).toMatchObject({ mode: 'screen', score: { home: 1, away: 0 }, notice: 'No match on screen (half-time or an ad break) — showing the last reading.' });
      for (const clock of ['45:00', '45:10', '46:00', '47:00']) await frame(read({ clock }));
      expect(hub.current()!.notice).toBeUndefined();
      expect(hub.current()!.momentum.slice(0, flow.length)).toEqual(flow); // the first half's flow is kept
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a paused scan, goals included, while its overlay is open; ends it once the overlay goes quiet', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let next = read();
      const hub = new Hub(loadConfig({}), async () => next);
      for (const score of [1, 2, 2]) {
        next = read({ home_score: score });
        vi.setSystemTime(Date.now() + 10_000);
        await hub.ingestFrame('AAAA', 'window-a');
      }
      expect(hub.current()!.events.filter((e) => e.type === 'goal')).toHaveLength(1);
      for (let minute = 1; minute <= 30; minute++) {
        vi.setSystemTime(Date.now() + 60_000);
        hub.keepAlive('window-a'); // the overlay, paused, once a minute
        await tick(hub);
      }
      expect(hub.current()).toMatchObject({ mode: 'screen', score: { home: 2, away: 0 }, notice: 'Screen scan paused — showing the last reading.' });
      expect(hub.current()!.events.filter((e) => e.type === 'goal')).toHaveLength(1);
      for (let minute = 1; minute <= 11; minute++) {
        vi.setSystemTime(Date.now() + 60_000);
        hub.keepAlive('window-b'); // not the scanning window: does not keep it
        await tick(hub);
      }
      expect(hub.current()!.mode).toBe('demo');
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells the overlay when no football was visible (audit #6)', async () => {
    const hub = new Hub(loadConfig({}), async () => read({ football_visible: false }));
    await expect(hub.ingestFrame('AAAA')).resolves.toMatchObject({ football: false });
  });

  it('answers without waiting for a slow live poll, and accepts the next frame (audit #5)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let finishPoll = () => {};
      vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => (finishPoll = () => resolve(json({ matches: [] }))))));
      const hub = new Hub({ ...loadConfig({}), mode: 'live', apiKey: 'k' }, async () => read({ football_visible: false }));
      const started = performance.now();
      await hub.ingestFrame('AAAA'); // the live poll it triggered is still pending
      expect(performance.now() - started).toBeLessThan(1000);
      vi.setSystemTime(Date.now() + 10_000); // the overlay's next frame comes 10 s later
      await expect(hub.ingestFrame('AAAA')).resolves.toMatchObject({ football: false }); // not "Still reading"
      finishPoll();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads frames from one window at a time; another can take over after 30 s quiet (audit #9)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const hub = new Hub(loadConfig({}), async () => read());
      await hub.ingestFrame('AAAA', 'window-a');
      await expect(hub.ingestFrame('AAAA', 'window-b')).rejects.toThrow('Another window is already scanning');
      await hub.stopScreen('window-b'); // window B closing must not end A's scan
      expect(hub.current()!.mode).toBe('screen');
      vi.setSystemTime(Date.now() + 31_000); // A has gone quiet
      await expect(hub.ingestFrame('AAAA', 'window-b')).resolves.toMatchObject({ football: true });
      await hub.stopScreen('window-b');
      expect(hub.current()!.mode).toBe('demo');
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses frames from one scan less than 3 s apart (audit #9)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const hub = new Hub(loadConfig({}), async () => read());
      await hub.ingestFrame('AAAA', 'window-a');
      await expect(hub.ingestFrame('AAAA', 'window-a')).rejects.toThrow('Frames are arriving too fast');
      vi.setSystemTime(Date.now() + 3_000);
      await expect(hub.ingestFrame('AAAA', 'window-a')).resolves.toMatchObject({ football: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads one frame at a time', async () => {
    let release!: () => void;
    const hub = new Hub(loadConfig({}), () => new Promise((resolve) => (release = () => resolve(read()))));
    const first = hub.ingestFrame('AAAA');
    await expect(hub.ingestFrame('AAAA')).rejects.toBeInstanceOf(BusyError);
    release();
    await first;
  });
});
