import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SmartLinkPageRenderer } from './SmartLinkPageRenderer';
import type { SmartLinkPageBlock } from '../../lib/types';

describe('SmartLinkPageRenderer', () => {
  it('renders supported blocks, omits missing CTAs, and reports block selection', () => {
    const onSelectBlock = vi.fn();
    const blocks: SmartLinkPageBlock[] = [
      {
        id: 'hero-1',
        type: 'hero',
        eyebrow: 'Launch week',
        title: 'Hero headline',
        subtitle: 'A useful reason to continue.',
        primaryCtaId: 'primary',
        secondaryCtaId: 'secondary',
      },
      { id: 'text-1', type: 'text', content: 'The short supporting story.' },
      { id: 'image-1', type: 'image', url: 'https://example.com/product.png', alt: 'Product screenshot' },
      { id: 'buttons-1', type: 'buttonGroup', ctaIds: ['secondary', 'missing', 'preview'] },
      { id: 'proof-1', type: 'socialProof', items: [{ text: 'Short proof', author: 'A customer' }] },
      { id: 'space-1', type: 'spacer', size: 'lg' },
    ];
    const ctasById = new Map([
      ['primary', { id: 'primary', label: 'Start now', href: 'https://example.com/start', openInNewTab: true }],
      ['secondary', { id: 'secondary', label: 'Read more', href: 'https://example.com/read', openInNewTab: false }],
      ['preview', { id: 'preview', label: 'Preview only', href: '#preview', openInNewTab: false }],
    ]);

    render(
      <SmartLinkPageRenderer
        blocks={blocks}
        ctasById={ctasById}
        onSelectBlock={onSelectBlock}
        selectedBlockId="text-1"
      />,
    );

    expect(screen.getByText('Launch week')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Hero headline' })).toBeInTheDocument();
    expect(screen.getByText('A useful reason to continue.')).toBeInTheDocument();
    expect(screen.getByText('The short supporting story.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Product screenshot' })).toHaveAttribute('src', 'https://example.com/product.png');
    expect(screen.getByText('Short proof')).toBeInTheDocument();
    expect(screen.getByText('A customer')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: 'Start now' })).toHaveAttribute('target', '_blank');
    expect(screen.getAllByRole('link', { name: 'Read more' })).toHaveLength(2);
    expect(screen.queryByRole('link', { name: 'missing' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('heading', { name: 'Hero headline' }));
    fireEvent.click(screen.getByRole('img', { name: 'Product screenshot' }));
    fireEvent.click(screen.getByText('Short proof'));

    expect(onSelectBlock).toHaveBeenCalledWith('hero-1');
    expect(onSelectBlock).toHaveBeenCalledWith('image-1');
    expect(onSelectBlock).toHaveBeenCalledWith('proof-1');
  });

  it('prevents preview-only hash CTAs from changing browser navigation', () => {
    render(
      <SmartLinkPageRenderer
        blocks={[{ id: 'hero-1', type: 'hero', title: 'Preview', primaryCtaId: 'preview' }]}
        ctasById={new Map([
          ['preview', { id: 'preview', label: 'Preview CTA', href: '#preview', openInNewTab: false }],
        ])}
      />,
    );

    expect(fireEvent.click(screen.getByRole('link', { name: 'Preview CTA' }))).toBe(false);
  });
});
