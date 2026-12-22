import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { describe, expect, it, vi } from 'vitest';
import { CompactOverlay } from '../src/components/CompactOverlay';
import { Controls } from '../src/components/Controls';
import { EventTimeline } from '../src/components/EventTimeline';
import { InsightPanel } from '../src/components/InsightPanel';
import { formationRows } from '../src/components/FormationPitch';
import { GoalBurst } from '../src/components/GoalBurst';
import { MatchHeader } from '../src/components/MatchHeader';
import { MomentumPanel } from '../src/components/MomentumPanel';
import { Onboarding } from '../src/components/Onboarding';
import { PlayerStats } from '../src/components/PlayerStats';
import { StatsPanel } from '../src/components/StatsPanel';
import { inFlow, minuteLabel } from '../src/utils/format';
import { topPlayers } from '../src/utils/players';
import { makeMatch } from './helpers';

const match = makeMatch(60);

describe('MatchHeader', () => {
  it('shows teams, score, competition and the demo badge', () => {
    render(<MatchHeader match={match} />);
    expect(screen.getByText('Manchester City')).toBeInTheDocument();
    expect(screen.getByText('Arsenal')).toBeInTheDocument();
    expect(screen.getByLabelText(`Score ${match.score.home} to ${match.score.away}`)).toBeInTheDocument();
    expect(screen.getByText('Premier League')).toBeInTheDocument();
    expect(screen.getByText('Demo mode')).toBeInTheDocument();
    expect(screen.getByLabelText('Match clock')).toHaveTextContent(`${match.minute}'`);
  });

  it('labels estimated provider stats', () => {
    render(<MatchHeader match={{ ...match, mode: 'live', estimated: true }} />);
    expect(screen.getByText('Live data')).toBeInTheDocument();
    expect(screen.getByText('Estimated stats')).toBeInTheDocument();
  });
});

describe('StatsPanel', () => {
  it('renders every stat row with both teams’ values', () => {
    render(<StatsPanel match={match} />);
    for (const label of ['Possession', 'Shots on target', 'Expected goals (xG)', 'Pass accuracy', 'Fouls', 'Corners', 'Offsides']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByLabelText(`Possession: ${match.home.stats.possession}% to ${match.away.stats.possession}%`)).toBeInTheDocument();
  });
});

describe('CompactOverlay', () => {
  it('shows score, possession and the lead insight, and hides AI when toggled off', () => {
    const { rerender } = render(<CompactOverlay match={match} showAI />);
    expect(screen.getByLabelText(`Score ${match.score.home} to ${match.score.away}`)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Possession /)).toBeInTheDocument();
    expect(screen.getByText(match.insights[0].title + '.')).toBeInTheDocument();
    rerender(<CompactOverlay match={match} showAI={false} />);
    expect(screen.queryByText(match.insights[0].title + '.')).not.toBeInTheDocument();
  });

  it('calls onExpand from the expand button', () => {
    const onExpand = vi.fn();
    render(<CompactOverlay match={match} showAI onExpand={onExpand} />);
    fireEvent.click(screen.getByLabelText('Expand to dashboard'));
    expect(onExpand).toHaveBeenCalled();
  });
});

describe('InsightPanel and EventTimeline', () => {
  it('renders 1-4 insight cards and the summary', () => {
    render(<InsightPanel match={match} />);
    expect(screen.getByText(match.summary)).toBeInTheDocument();
    expect(screen.getAllByRole('article').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('article').length).toBeLessThanOrEqual(4);
  });

  it('filters the timeline to key events and can show all', () => {
    render(<EventTimeline match={match} />);
    const keyCount = screen.queryAllByRole('listitem').length;
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(keyCount);
  });
});

describe('screen-mode rendering', () => {
  it('shows "—" for stats the source cannot measure instead of 0', () => {
    render(<StatsPanel match={{ ...match, mode: 'screen', missing: ['passAccuracy'] }} />);
    expect(screen.getByLabelText('Pass accuracy: not available from this source')).toHaveTextContent('——');
  });

  it('shows "—" in the overlay for shots on target and possession it cannot see', () => {
    render(<CompactOverlay match={{ ...match, mode: 'screen', missing: ['possession', 'shotsOnTarget'] }} showAI={false} />);
    expect(screen.getByText('SOT —')).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Possession /)).toBeNull();
  });
});

describe('GoalBurst', () => {
  it('fires when a side scores, not on first render', () => {
    const { rerender } = render(<GoalBurst match={match} />);
    expect(screen.queryByText('Goal')).not.toBeInTheDocument();
    rerender(<GoalBurst match={{ ...match, score: { ...match.score, away: match.score.away + 1 } }} />);
    expect(screen.getByText('Goal')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(match.away.name);
  });
});

describe('topPlayers', () => {
  it('has no top dribbler until someone completes a dribble', () => {
    const players = match.players.map((p) => ({ ...p, dribbles: 0 }));
    expect(topPlayers(players).dribbler).toBeUndefined();
  });
});

describe('PlayerStats', () => {
  it('labels each pick and column with what it is ranked by', () => {
    const p = match.players[0];
    const players = [
      { ...p, name: 'Busy', touches: 100, passes: 10, dribbles: 0, tackles: 0, interceptions: 0, shots: 0 }, // impact 21
      { ...p, name: 'Decisive', touches: 50, passes: 0, dribbles: 10, tackles: 0, interceptions: 0, shots: 0 }, // impact 30
    ];
    render(<PlayerStats match={{ ...match, players }} />);
    expect(screen.getByText('30 impact · 50 touches')).toBeInTheDocument(); // most involved, though Busy has more touches
    expect(screen.getByRole('columnheader', { name: 'Tkl+Int' })).toBeInTheDocument();
  });
});

describe('formationRows', () => {
  it('parses valid formations and rejects invalid ones', () => {
    expect(formationRows('4-3-3')).toEqual([1, 4, 3, 3]);
    expect(formationRows('4-2-3-1')).toEqual([1, 4, 2, 3, 1]);
    expect(formationRows('')).toBeNull();
    expect(formationRows('5-5-5')).toBeNull();
  });
});

describe('Onboarding (audit #9)', () => {
  it("starts from the server's mode and keeps its key when the field is left empty", async () => {
    const calls: { url: string; body?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body as string | undefined });
      const body = url === '/api/health' ? { ok: true, requestedMode: 'live', hasKey: true } : {};
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    try {
      const onDone = vi.fn();
      render(<Onboarding onDone={onDone} />);
      await waitFor(() => expect(screen.getByRole('radio', { name: /Live fixtures/ })).toBeChecked());
      expect(screen.getByPlaceholderText(/Leave empty to keep/)).not.toBeRequired();
      fireEvent.click(screen.getByRole('button', { name: /Enter the field/ }));
      await waitFor(() => expect(onDone).toHaveBeenCalled());
      expect(JSON.parse(calls.find((c) => c.url === '/api/config')!.body!)).toEqual({ mode: 'live' });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Controls (audit #6)', () => {
  it('marks the current view on plain buttons, with no tab roles it cannot live up to', () => {
    const update = vi.fn();
    render(<Controls settings={{ view: 'tactical', compact: false, showAI: true, onboarded: true }} update={update} link="live" onRefresh={async () => {}} onScanScreen={() => {}} />);
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    const views = within(screen.getByRole('group', { name: 'Views' })).getAllByRole('button');
    expect(views.map((b) => b.textContent)).toEqual(['Match', 'Metavision', 'Rankings']);
    expect(views.map((b) => b.getAttribute('aria-current'))).toEqual([null, 'true', null]);
    fireEvent.click(views[2]);
    expect(update).toHaveBeenCalledWith({ view: 'players' });
  });
});

describe('flow (audit #12)', () => {
  const threat = (home: number[]) => home.map((h, i) => ({ minute: i + 1, home: h, away: 30, net: 0, territory: 50 }));

  it("needs 3 minutes of the side's own threat averaging 50 or more", () => {
    expect(inFlow(threat([90, 90]), 'home')).toBe(false);
    expect(inFlow(threat([0, 49, 50, 51]), 'home')).toBe(true);
    expect(inFlow(threat([0, 49, 50, 50]), 'home')).toBe(false);
    expect(inFlow(threat([0, 49, 50, 51]), 'away')).toBe(false);
  });

  it('shows the flow badge only for the side in flow', () => {
    render(<MomentumPanel match={{ ...match, momentum: threat([10, 50, 50, 50]) }} />);
    expect(screen.getByText(`⚡ ${match.home.short} entered flow`)).toBeInTheDocument();
    expect(screen.queryByText(`⚡ ${match.away.short} entered flow`)).toBeNull();
  });
});

describe('CompactOverlay in its floating window', () => {
  it('shares the screen from the window it is drawn in, and its close button closes that window', async () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const pip = frame.contentWindow!; // stands in for the Picture-in-Picture window
    const getDisplayMedia = vi.fn().mockRejectedValue(new Error('cancelled'));
    Object.defineProperty(pip.navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } });
    const close = vi.spyOn(pip, 'close').mockImplementation(() => {});
    render(createPortal(<CompactOverlay match={match} showAI floating />, pip.document.body));
    const inPip = within(pip.document.body);
    fireEvent.click(inPip.getByRole('button', { name: /Scan my screen/ }));
    await waitFor(() => expect(inPip.getByText('Screen sharing was cancelled or is blocked.')).toBeInTheDocument());
    expect(getDisplayMedia).toHaveBeenCalledTimes(1); // the floating window's own, where the click happened
    fireEvent.click(inPip.getByRole('button', { name: 'Close overlay' }));
    expect(close).toHaveBeenCalledTimes(1);
    frame.remove();
  });
});

describe('minute labels in extra time', () => {
  it('reads minutes past 90 as added time, unless the match is in extra time', () => {
    expect(minuteLabel(93, 'live')).toBe("90+3'");
    expect(minuteLabel(106, 'live', true)).toBe("106'");
    expect(minuteLabel(122, 'live', true)).toBe("120+2'");
    expect(minuteLabel(106, 'halftime', true)).toBe('HT');
  });

  it("shows 106', not 90+16', on the dashboard and the overlay", () => {
    const et = { ...match, status: 'live' as const, minute: 106, extraTime: true };
    render(<MatchHeader match={et} />);
    expect(screen.getByLabelText('Match clock')).toHaveTextContent("106'");
    const { container } = render(<CompactOverlay match={et} showAI={false} />);
    expect(container.querySelector('.clock')).toHaveTextContent("106'");
  });

  it("labels events like the clock: 90+2', 45+2' and 92' of extra time", () => {
    const goal = { type: 'goal' as const, side: 'home' as const, player: 'Haaland', text: 'Goal! Haaland' };
    const events = [{ ...goal, id: 1, minute: 47, firstHalf: true }, { ...goal, id: 2, minute: 92, extraTime: true }, { ...goal, id: 3, minute: 92 }];
    const { container } = render(<><EventTimeline match={{ ...match, events }} /><CompactOverlay match={{ ...match, events }} showAI={false} /><MomentumPanel match={{ ...match, events }} /></>);
    const labels = (selector: string) => [...container.querySelectorAll(selector)].map((el) => el.textContent!.split(' ')[0]);
    expect(labels('.tl-min')).toEqual(["90+2'", "92'", "45+2'"]);
    expect(labels('.chip')).toEqual(["90+2'", "92'", "45+2'"]);
    expect(labels('.cp-event')).toEqual(["90+2'"]);
  });
});
