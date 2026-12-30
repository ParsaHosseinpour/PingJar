import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HoldConfirmButton } from './HoldConfirmButton';
import { MorphButton } from './MorphButton';
import { SegmentedTabs } from './SegmentedTabs';
import { ToggleSwitch } from './ToggleSwitch';
import { UptimeBar30d } from './UptimeBar30d';

describe('SegmentedTabs', () => {
  it('slides selection on click and ArrowRight/ArrowLeft keyboard events', () => {
    const onChange = vi.fn();
    render(
      <SegmentedTabs
        ariaLabel="Mode"
        value="signin"
        onChange={onChange}
        tabs={[
          { value: 'signin', label: 'Sign in' },
          { value: 'signup', label: 'Sign up' },
          { value: 'reset', label: 'Reset' },
        ]}
      />,
    );

    const tablist = screen.getByRole('tablist', { name: 'Mode' });
    fireEvent.keyDown(tablist, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('signup');

    fireEvent.click(screen.getByRole('tab', { name: 'Reset' }));
    expect(onChange).toHaveBeenCalledWith('reset');
  });
});

describe('HoldConfirmButton', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('ignores quick tap and only confirms after full 900ms hold', () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    render(<HoldConfirmButton ariaLabel="Delete API" onConfirm={onConfirm} />);

    const btn = screen.getByRole('button', { name: /delete api/i });
    fireEvent.pointerDown(btn, { button: 0, pointerType: 'mouse' });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    fireEvent.pointerUp(btn);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.pointerDown(btn, { button: 0, pointerType: 'mouse' });
    expect(screen.getByText(/keep holding/i)).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('ToggleSwitch', () => {
  it('exposes switch semantics and toggles checked state once via button or label', () => {
    const onChange = vi.fn();
    render(<ToggleSwitch id="pub" checked={false} onChange={onChange} label="Public" />);

    const sw = screen.getByRole('switch', { name: 'Public' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByText('Public'));
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

describe('MorphButton', () => {
  it('disables button while loading and shows settled label on success', () => {
    const { rerender } = render(
      <MorphButton
        phase="loading"
        idleLabel="Save"
        loadingLabel="Saving…"
        successLabel="Saved"
      />,
    );
    const btn = screen.getByRole('button', { name: 'Saving…' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');

    rerender(
      <MorphButton
        phase="success"
        idleLabel="Save"
        loadingLabel="Saving…"
        successLabel="Saved"
      />,
    );
    expect(screen.getByRole('button', { name: 'Saved' })).toBeEnabled();
  });
});

describe('UptimeBar30d', () => {
  it('uses responsive flex layout instead of fixed grid-cols-30', () => {
    const bars = Array.from({ length: 30 }, (_, i) => ({
      day: new Date(Date.UTC(2026, 10, 29 + i)).toISOString().slice(0, 10),
      state: 'up' as const,
      totalChecks: 10,
      upChecks: 10,
      uptimePct: 100,
      avgLatencyMs: 120,
    }));
    render(<UptimeBar30d bars={bars} overallUptimePct={100} />);

    const group = screen.getByRole('group', { name: /30-day daily uptime bar/i });
    expect(group.className).toContain('flex');
    expect(group.className).not.toContain('grid-cols-30');
  });
});
