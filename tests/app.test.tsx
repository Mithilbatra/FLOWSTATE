import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import type { Match } from '../src/types/match';
import { makeMatch } from './helpers';

const feed = vi.hoisted(() => ({ match: null as Match | null }));
vi.mock('../src/hooks/useMatchStream', () => ({ useMatchStream: () => ({ match: feed.match, link: 'live', refresh: async () => {} }) }));

afterEach(() => {
  delete window.documentPictureInPicture;
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('keeps the floating overlay, and its scan state, while Settings is open', async () => {
  feed.match = makeMatch(60);
  localStorage.setItem('flowstate.settings', JSON.stringify({ onboarded: true }));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ requestedMode: 'demo', hasKey: false }))));
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const pip = frame.contentWindow!; // stands in for the Picture-in-Picture window
  Object.defineProperty(pip.navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia: vi.fn().mockRejectedValue(new Error('cancelled')) } });
  window.documentPictureInPicture = { requestWindow: async () => pip, window: null };

  const { unmount } = render(<App />);
  fireEvent.click(screen.getByRole('button', { name: /Scan my screen/ }));
  const inPip = within(pip.document.body);
  fireEvent.click(await inPip.findByRole('button', { name: /Scan my screen/ }));
  await inPip.findByText('Screen sharing was cancelled or is blocked.');

  fireEvent.click(screen.getByRole('button', { name: 'Data source settings' }));
  expect(screen.getByRole('button', { name: /Enter the field/ })).toBeInTheDocument();
  // The same overlay, not a remounted one: its state survived.
  expect(inPip.getByText('Screen sharing was cancelled or is blocked.')).toBeInTheDocument();
  unmount(); // before the window goes, so React can take its portal out of it
  frame.remove();
});
