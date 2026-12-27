import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AudienceGrowthMiniBarChart } from './AudienceGrowthMiniBarChart';

describe('AudienceGrowthMiniBarChart', () => {
  it('renders only the latest 14 bars and clamps tiny and large values', () => {
    const points = Array.from({ length: 16 }, (_, index) => ({
      date: `2026-04-${String(index + 1).padStart(2, '0')}`,
      count: index === 2 ? 0 : index === 15 ? 40 : index,
    }));

    const { container } = render(<AudienceGrowthMiniBarChart points={points} />);

    expect(screen.queryByTitle('2026-04-01: 0')).not.toBeInTheDocument();
    expect(screen.getByTitle('2026-04-03: 0')).toBeInTheDocument();
    expect(screen.getByTitle('2026-04-16: 40')).toBeInTheDocument();
    expect(container.querySelectorAll('.audience-mini-bar')).toHaveLength(14);
    expect(screen.getByTitle('2026-04-03: 0').querySelector('span')).toHaveStyle({ height: '8%' });
    expect(screen.getByTitle('2026-04-16: 40').querySelector('span')).toHaveStyle({ height: '100%' });
  });
});
