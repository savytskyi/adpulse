import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DateRangePicker } from './DateRangePicker';

describe('DateRangePicker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-16T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('applies quick presets immediately and closes the popover', () => {
    const onApply = vi.fn();

    render(
      <DateRangePicker
        label="Date range"
        onApply={onApply}
        value={{ startDate: '2026-04-10', endDate: '2026-04-12' }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Date range: 10 Apr to 12 Apr' }));
    fireEvent.click(screen.getByRole('button', { name: 'Last week' }));

    expect(onApply).toHaveBeenCalledWith({ startDate: '2026-04-09', endDate: '2026-04-15' });
    expect(screen.queryByRole('button', { name: 'Last week' })).not.toBeInTheDocument();
  });

  it('uses the workspace calendar when a preset is selected near UTC midnight', () => {
    vi.setSystemTime(new Date('2026-03-29T22:30:00Z'));
    const onApply = vi.fn();
    render(<DateRangePicker
      label="Date range"
      onApply={onApply}
      timezone="Europe/Rome"
      value={{ startDate: '2026-03-28', endDate: '2026-03-28' }}
    />);

    fireEvent.click(screen.getByRole('button', { name: 'Date range: 28 Mar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));

    expect(onApply).toHaveBeenCalledWith({ startDate: '2026-03-29', endDate: '2026-03-29' });
  });

  it('applies the last 30 days preset as a trailing range ending yesterday', () => {
    const onApply = vi.fn();

    render(
      <DateRangePicker
        label="Date range"
        onApply={onApply}
        value={{ startDate: '2026-04-10', endDate: '2026-04-12' }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Date range: 10 Apr to 12 Apr' }));
    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));

    expect(onApply).toHaveBeenCalledWith({ startDate: '2026-03-17', endDate: '2026-04-15' });
    expect(screen.queryByRole('button', { name: 'Last 30 days' })).not.toBeInTheDocument();
  });

  it('orders manual selections into a valid range before applying', () => {
    vi.setSystemTime(new Date('2026-04-20T12:00:00.000Z'));
    const onApply = vi.fn();

    render(
      <DateRangePicker
        label="Date range"
        onApply={onApply}
        value={{ startDate: '2026-04-10', endDate: '2026-04-12' }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Date range: 10 Apr to 12 Apr' }));

    const applyButton = screen.getByRole('button', { name: 'Apply' });
    expect(applyButton).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Saturday 18 April 2026' }));
    expect(applyButton).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Wednesday 15 April 2026' }));

    expect(screen.getByText('15 Apr 2026 to 18 Apr 2026')).toBeInTheDocument();
    expect(applyButton).toBeEnabled();

    fireEvent.click(applyButton);

    expect(onApply).toHaveBeenCalledWith({ startDate: '2026-04-15', endDate: '2026-04-18' });
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
  });

  it('does not start or end a range on a day that has not come yet', () => {
    render(<DateRangePicker label="Date range" onApply={vi.fn()} value={{ startDate: '2026-04-10', endDate: '2026-04-12' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Date range: 10 Apr to 12 Apr' }));

    const tomorrow = screen.getByRole('button', { name: 'Friday 17 April 2026' });
    expect(tomorrow).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(tomorrow);

    expect(screen.getByText('10 Apr 2026 to 12 Apr 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Thursday 16 April 2026/ })).not.toHaveAttribute('aria-disabled');
  });

  it('closes on outside click and restores the last applied range when reopened', () => {
    const onApply = vi.fn();

    render(
      <>
        <button type="button">Outside target</button>
        <DateRangePicker
          label="Date range"
          onApply={onApply}
          value={{ startDate: '2026-04-10', endDate: '2026-04-12' }}
        />
      </>,
    );

    const trigger = screen.getByRole('button', { name: 'Date range: 10 Apr to 12 Apr' });

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Saturday 18 April 2026' }));
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside target' }));

    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();

    fireEvent.click(trigger);

    expect(screen.getByText('10 Apr 2026 to 12 Apr 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled();
    expect(onApply).not.toHaveBeenCalled();
  });

  describe('keyboard and screen reader use', () => {
    const value = { startDate: '2026-04-10', endDate: '2026-04-12' };

    function openPicker(onApply = vi.fn()) {
      render(<><DateRangePicker label="Date range" onApply={onApply} value={value} /><button type="button">After</button></>);
      const trigger = screen.getByRole('button', { name: 'Date range: 10 Apr to 12 Apr' });
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(trigger);
      return { onApply, trigger };
    }
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    const focusedName = () => document.activeElement?.getAttribute('aria-label');

    it('opens a named dialog on the end date and announces the selected range', () => {
      const { trigger } = openPicker();
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('dialog', { name: 'Date range' })).toHaveAttribute('id', trigger.getAttribute('aria-controls'));
      expect(focusedName()).toBe('Sunday 12 April 2026, end date');
      expect(screen.getAllByRole('button', { pressed: true }).map((day) => day.textContent)).toEqual(['10', '11', '12']);
      expect(screen.getByRole('button', { current: 'date' })).toHaveTextContent('16');
      expect(screen.getByRole('status')).toHaveTextContent('10 Apr 2026 to 12 Apr 2026');
      expect(screen.getAllByRole('button').filter((button) => button.classList.contains('date-range-picker__day') && button.tabIndex === 0)).toHaveLength(1);
    });

    it.each([
      ['ArrowLeft', 'Saturday 11 April 2026'],
      ['ArrowRight', 'Monday 13 April 2026'],
      ['ArrowUp', 'Sunday 5 April 2026'],
      ['ArrowDown', 'Sunday 19 April 2026'],
      ['End', 'Saturday 18 April 2026'],
      ['PageUp', 'Thursday 12 March 2026'],
      ['PageDown', 'Tuesday 12 May 2026'],
    ])('moves focus with %s', (key, expected) => {
      openPicker();
      press(key);
      expect(focusedName()).toBe(expected);
    });

    it('stays inside shorter months and lets the month buttons keep one reachable day', () => {
      openPicker();
      for (let step = 0; step < 19; step += 1) press('ArrowRight');
      press('PageUp');
      press('PageUp');
      expect(focusedName()).toBe('Sunday 1 March 2026');
      press('ArrowLeft');
      expect(focusedName()).toBe('Saturday 28 February 2026');
      fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
      expect(screen.getByRole('button', { name: 'Sunday 1 March 2026' })).toHaveAttribute('tabindex', '0');
    });

    it.each(['Escape', 'Cancel', 'Apply', 'Yesterday'])('returns focus to the trigger after %s', (action) => {
      const { onApply, trigger } = openPicker();
      if (action === 'Escape') press('Escape');
      else fireEvent.click(screen.getByRole('button', { name: action }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
      expect(onApply).toHaveBeenCalledTimes(action === 'Apply' || action === 'Yesterday' ? 1 : 0);
    });

    it('closes without taking focus back when focus leaves the picker', () => {
      openPicker();
      act(() => screen.getByRole('button', { name: 'After' }).focus());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    });
  });
});
