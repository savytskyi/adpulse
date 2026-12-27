import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MetricCard } from './MetricCard';

describe('MetricCard', () => {
  it('treats lower-is-better deltas as negative when they rise', () => {
    const { container } = render(<MetricCard delta={12} deltaDirection="lower_is_better" label="CPA" value={10} />);

    expect(screen.getByText('Overall +12% vs previous period')).toHaveClass('metric-card__delta--negative');
    expect(container.querySelector('.metric-card__value-arrow--up')).not.toBeNull();
    expect(container.querySelector('.metric-card__value-arrow--negative')).not.toBeNull();
  });

  it('shows down arrows as positive for lower-is-better metric improvements', () => {
    const { container } = render(<MetricCard delta={-12} deltaDirection="lower_is_better" label="CPA" value={10} />);

    expect(screen.getByText('Overall -12% vs previous period')).toHaveClass('metric-card__delta--positive');
    expect(container.querySelector('.metric-card__value-arrow--down')).not.toBeNull();
    expect(container.querySelector('.metric-card__value-arrow--positive')).not.toBeNull();
  });

  it('shows a missing percentage without a percent sign', () => {
    render(<MetricCard kind="percent" label="CTR" value={null} />);

    expect(screen.getByText('n/a')).toBeInTheDocument();
  });

  it('keeps directional deltas neutral while showing movement arrows', () => {
    const { container } = render(<MetricCard delta={12} deltaDirection="directional" label="Spend" value={10} />);

    expect(screen.getByText('Overall +12% vs previous period')).toHaveClass('metric-card__delta--neutral');
    expect(container.querySelector('.metric-card__value-arrow--up')).not.toBeNull();
    expect(container.querySelector('.metric-card__value-arrow--positive')).not.toBeNull();
  });

  it('does not infer comparison arrows from daily trend values alone', () => {
    const { container } = render(<MetricCard deltaDirection="higher_is_better" label="CTR" trendValues={[2.5, 3.1]} value={3.1} />);

    expect(container.querySelector('.metric-card__value-arrow')).toBeNull();
  });

  it('colors comparison deltas using lower-is-better direction', () => {
    const { container } = render(<MetricCard delta={-12} deltaDirection="lower_is_better" label="CPC" trendValues={[1.2, 0.9]} value={0.9} />);

    expect(container.querySelector('.metric-card__value-arrow--down')).not.toBeNull();
    expect(container.querySelector('.metric-card__value-arrow--positive')).not.toBeNull();
  });

  it('shows a neutral right arrow for flat movement', () => {
    const { container } = render(<MetricCard delta={0} deltaDirection="lower_is_better" label="CPC" trendValues={[0.9, 0.9]} value={0.9} />);

    expect(container.querySelector('.metric-card__value-arrow--right')).not.toBeNull();
    expect(container.querySelector('.metric-card__value-arrow--neutral')).not.toBeNull();
  });

  it('uses comparison deltas for arrows when daily trend differs', () => {
    const { container } = render(<MetricCard delta={12} deltaDirection="higher_is_better" label="Clicks" trendValues={[30, 20]} value={50} />);

    expect(screen.getByText('Overall +12% vs previous period')).toHaveClass('metric-card__delta--positive');
    expect(container.querySelector('.metric-card__value-arrow--up')).not.toBeNull();
    expect(container.querySelector('.metric-card__value-arrow--positive')).not.toBeNull();
  });
});
