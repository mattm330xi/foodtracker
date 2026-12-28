import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import SeasonPage from '../routes/season/+page.svelte';

let state: Record<string, any>;
let posts: any[];

beforeEach(() => {
  posts = [];
  state = {
    today: '2026-12-30', now: '10:10', laterTime: null, workoutTime: '08:00',
    checkins: [], scores: [], memos: [], extras: [],
  };
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit = {}) => {
    if (init.method !== 'POST') return new Response(JSON.stringify(state));
    const body = JSON.parse(String(init.body));
    posts.push(body);
    if (body.action === 'later') state.laterTime = body.time;
    if (body.action === 'checkin') state.checkins = body.status ? [{ date: body.date, status: body.status }] : [];
    return new Response('{"success":true}');
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const button = (name: string) => waitFor(() => {
  const el = screen.getByRole<HTMLButtonElement>('button', { name });
  expect(el.disabled).toBe(false);
  return el;
});

describe('season screen', () => {
  it('moves the session: offers only times still ahead, then shows the new schedule', async () => {
    render(SeasonPage);
    expect(await screen.findByText('8:00 am: Time to start')).toBeTruthy();
    await fireEvent.click(await button('Later today'));
    expect(screen.queryByRole('button', { name: '10:00 am' })).toBeNull();
    await fireEvent.click(await button('6:00 pm'));

    await screen.findByText('Moved to 6:00 pm');
    expect(posts).toEqual([{ action: 'later', time: '18:00' }]);
    expect(screen.getByText('6:00 pm: This is the time you picked')).toBeTruthy();
    expect(screen.queryByText(/12:00 pm:/)).toBeNull();
    expect(await button('Pick another time')).toBeTruthy();
  });

  it('stops asking once the session is logged, and can undo it', async () => {
    render(SeasonPage);
    await fireEvent.click(await button('Done'));
    await screen.findByText('Logged: Done');
    expect(screen.getByText('Nothing scheduled today.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Later today' })).toBeNull();
    await fireEvent.click(await button('Change'));
    expect(await button('Later today')).toBeTruthy();
  });

  it('offers 5 minutes before accepting a skip', async () => {
    render(SeasonPage);
    await fireEvent.click(await button('Not feeling it'));
    expect(posts).toEqual([]);
    await fireEvent.click(await button('Not today'));
    await waitFor(() => expect(posts).toEqual([{ action: 'checkin', date: '2026-12-30', status: 'busy' }]));
  });

  it('lets you check in while the reminder check is still loading', async () => {
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url === '/api/push' ? new Promise(() => {}) : answer(url, init)));
    vi.stubGlobal('PushManager', class {});
    vi.stubGlobal('Notification', class {});
    Object.defineProperty(navigator, 'serviceWorker', { value: {}, configurable: true });
    try {
      render(SeasonPage);
      await fireEvent.click(await button('Done'));
      await screen.findByText('Logged: Done');
    } finally {
      delete (navigator as any).serviceWorker;
    }
  });

  it('has no Later today button on a day without a session', async () => {
    state.today = '2026-12-28';
    render(SeasonPage);
    await screen.findByText('No game today');
    expect(screen.queryByRole('button', { name: 'Later today' })).toBeNull();
  });
});
