import { validateReportDateRange } from '../../lib/reportDateRange';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  formatDateRangeLabel,
  formatDateRangeSummary,
  getQuickDateRange,
  getReportingToday,
  getSafeDateRangeAnchor,
  type DateRangeValue,
} from '../../lib/dateRanges';
import { addUtcDays, formatInputDate } from '../../lib/reportsDashboard';

const DAYS_IN_GRID = 42;

const dayNameFormatter = new Intl.DateTimeFormat('en-IE', { weekday: 'short', timeZone: 'UTC' });
const monthFormatter = new Intl.DateTimeFormat('en-IE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const fullDateFormatter = new Intl.DateTimeFormat('en-IE', { dateStyle: 'full', timeZone: 'UTC' });
const weekLabels = Array.from({ length: 7 }, (_, index) => dayNameFormatter.format(new Date(Date.UTC(2026, 3, 12 + index))));

function getMonthStart(date: Date, monthOffset = 0) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + monthOffset, 1));
}

/** The same day in another month, or that month's last day if it is shorter. */
function moveByMonths(date: Date, months: number) {
  const target = getMonthStart(date, months);
  const lastDay = addUtcDays(getMonthStart(target, 1), -1).getUTCDate();
  return addUtcDays(target, Math.min(date.getUTCDate(), lastDay) - 1);
}

function getDayForKey(key: string, day: Date) {
  switch (key) {
    case 'ArrowLeft': return addUtcDays(day, -1);
    case 'ArrowRight': return addUtcDays(day, 1);
    case 'ArrowUp': return addUtcDays(day, -7);
    case 'ArrowDown': return addUtcDays(day, 7);
    case 'Home': return addUtcDays(day, -day.getUTCDay());
    case 'End': return addUtcDays(day, 6 - day.getUTCDay());
    case 'PageUp': return moveByMonths(day, -1);
    case 'PageDown': return moveByMonths(day, 1);
    default: return null;
  }
}

export function DateRangePicker({
  disabled,
  label,
  onApply,
  timezone = 'UTC',
  value,
}: {
  disabled?: boolean;
  label?: string;
  timezone?: string;
  onApply: (value: DateRangeValue) => void;
  value: DateRangeValue;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const activeDayRef = useRef<HTMLButtonElement | null>(null);
  const shouldFocusDayRef = useRef(false);
  const popoverId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [draftRange, setDraftRange] = useState<DateRangeValue>(value);
  const [visibleMonth, setVisibleMonth] = useState(() => getMonthStart(getSafeDateRangeAnchor(value)));
  // The one day that Tab reaches. Arrow keys move it.
  const [activeDay, setActiveDay] = useState(() => getSafeDateRangeAnchor(value));

  useEffect(() => {
    if (!isOpen) return;
    setDraftRange({ startDate: value.startDate, endDate: value.endDate });
  }, [isOpen, value.startDate, value.endDate]);

  useEffect(() => {
    if (!isOpen || !shouldFocusDayRef.current) return;
    shouldFocusDayRef.current = false;
    activeDayRef.current?.focus();
  }, [activeDay, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen]);

  const gridStart = addUtcDays(visibleMonth, -visibleMonth.getUTCDay());
  const days = Array.from({ length: DAYS_IN_GRID }, (_, index) => addUtcDays(gridStart, index));
  const draftError = validateReportDateRange(draftRange.startDate, draftRange.endDate);
  const triggerLabel = formatDateRangeLabel(value.startDate, value.endDate);

  const today = isOpen ? formatInputDate(getReportingToday(timezone)) : '';

  function open() {
    const anchor = getSafeDateRangeAnchor(value);
    shouldFocusDayRef.current = true;
    setActiveDay(anchor);
    setVisibleMonth(getMonthStart(anchor));
    setIsOpen(true);
  }

  function closeAndReturnFocus() {
    setIsOpen(false);
    triggerRef.current?.focus();
  }

  function applyAndClose(nextRange: DateRangeValue) {
    onApply(nextRange);
    closeAndReturnFocus();
  }

  function showMonth(monthOffset: number) {
    const month = getMonthStart(visibleMonth, monthOffset);
    setVisibleMonth(month);
    setActiveDay(month);
  }

  function handleDayKeyDown(event: KeyboardEvent, day: Date) {
    const nextDay = getDayForKey(event.key, day);
    if (!nextDay || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    shouldFocusDayRef.current = true;
    setActiveDay(nextDay);
    setVisibleMonth(getMonthStart(nextDay));
  }

  return (
    <div
      className="date-range-picker"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setIsOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !isOpen) return;
        event.stopPropagation();
        closeAndReturnFocus();
      }}
      ref={containerRef}
    >
      <button
        aria-controls={isOpen ? popoverId : undefined}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={label ? `${label}: ${triggerLabel}` : undefined}
        className="date-range-picker__trigger"
        disabled={disabled}
        onClick={() => (isOpen ? setIsOpen(false) : open())}
        ref={triggerRef}
        type="button"
      >
        <span aria-hidden="true" className="date-range-picker__icon">
          <svg fill="none" height="16" viewBox="0 0 16 16" width="16">
            <rect height="11" rx="2" stroke="currentColor" width="12" x="2" y="3" />
            <path d="M5 1.5v3M11 1.5v3M2 6.5h12" stroke="currentColor" strokeLinecap="round" />
          </svg>
        </span>
        <span>{triggerLabel}</span>
      </button>

      {isOpen ? (
        <div aria-label={label || 'Date range'} className="date-range-picker__popover" id={popoverId} role="dialog">
          <div className="date-range-picker__quick-actions">
            <button onClick={() => applyAndClose(getQuickDateRange('last2Weeks', timezone))} type="button">Last 2 weeks</button>
            <button onClick={() => applyAndClose(getQuickDateRange('lastWeek', timezone))} type="button">Last week</button>
            <button onClick={() => applyAndClose(getQuickDateRange('yesterday', timezone))} type="button">Yesterday</button>
            <button onClick={() => applyAndClose(getQuickDateRange('last30Days', timezone))} type="button">Last 30 days</button>
          </div>
          <div className="date-range-picker__header">
            <button aria-label="Previous month" onClick={() => showMonth(-1)} type="button">
              Prev
            </button>
            <strong aria-live="polite">{monthFormatter.format(visibleMonth)}</strong>
            <button aria-label="Next month" onClick={() => showMonth(1)} type="button">
              Next
            </button>
          </div>
          <div aria-hidden="true" className="date-range-picker__weekdays">
            {weekLabels.map((weekdayLabel) => (
              <span key={weekdayLabel}>{weekdayLabel}</span>
            ))}
          </div>
          <div aria-label="Days. Use the arrow keys to move." className="date-range-picker__grid" role="group">
            {days.map((day) => {
              const dayValue = formatInputDate(day);
              const isInCurrentMonth = day.getUTCMonth() === visibleMonth.getUTCMonth();
              const isStart = draftRange.startDate === dayValue;
              const isEnd = draftRange.endDate === dayValue;
              const isInRange = Boolean(
                draftRange.startDate
                && draftRange.endDate
                && dayValue > draftRange.startDate
                && dayValue < draftRange.endDate,
              );

              const isActive = formatInputDate(activeDay) === dayValue;
              const rangePosition = [isStart ? 'start date' : '', isEnd ? 'end date' : ''].filter(Boolean).join(' and ');

              return (
                <button
                  aria-disabled={dayValue > today || undefined}
                  aria-current={dayValue === today ? 'date' : undefined}
                  aria-label={[fullDateFormatter.format(day), rangePosition].filter(Boolean).join(', ')}
                  aria-pressed={isStart || isEnd || isInRange}
                  className={[
                    'date-range-picker__day',
                    !isInCurrentMonth ? 'is-outside-month' : '',
                    isInRange ? 'is-in-range' : '',
                    isStart ? 'is-range-start' : '',
                    isEnd ? 'is-range-end' : '',
                  ].filter(Boolean).join(' ')}
                  key={dayValue}
                  onClick={() => {
                    setActiveDay(day);
                    if (dayValue > today) return;
                    setDraftRange((current) => {
                      if (!current.startDate || current.endDate) {
                        return { startDate: dayValue, endDate: '' };
                      }

                      if (dayValue < current.startDate) {
                        return { startDate: dayValue, endDate: current.startDate };
                      }

                      return { startDate: current.startDate, endDate: dayValue };
                    });
                  }}
                  onKeyDown={(event) => handleDayKeyDown(event, day)}
                  ref={isActive ? activeDayRef : undefined}
                  tabIndex={isActive ? 0 : -1}
                  type="button"
                >
                  {day.getUTCDate()}
                </button>
              );
            })}
          </div>
          <div className="date-range-picker__summary">
            <span role="status">{draftError || formatDateRangeSummary(draftRange.startDate, draftRange.endDate)}</span>
            <div className="date-range-picker__footer-actions">
              <button onClick={closeAndReturnFocus} type="button">Cancel</button>
              <button
                disabled={Boolean(draftError)}
                onClick={() => applyAndClose(draftRange)}
                type="button"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
