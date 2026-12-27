import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SourceNotice } from './SourceNotice';

describe('SourceNotice', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('names the license and links to the source and the third-party notices', () => {
    render(<SourceNotice />);
    expect(screen.getByRole('link', { name: 'GNU AGPL, version 3' })).toHaveAttribute('href', 'https://www.gnu.org/licenses/agpl-3.0.html');
    expect(screen.getByRole('link', { name: 'Source code' })).toHaveAttribute('href', 'https://github.com/savytskyi/adpulse');
    expect(screen.getByRole('link', { name: 'Third-party software' })).toHaveAttribute('href', '/THIRD-PARTY-NOTICES.txt');
  });

  it('links to the operator\'s own source when they run a modified version', () => {
    vi.stubEnv('VITE_ADPULSE_SOURCE_URL', 'https://git.example.com/our-adpulse');
    render(<SourceNotice />);
    expect(screen.getByRole('link', { name: 'Source code' })).toHaveAttribute('href', 'https://git.example.com/our-adpulse');
  });
});
