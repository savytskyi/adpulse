import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FlowGraph, type FlowGraphNode } from './FlowGraph';
import { appDataTypePalette } from '../../../lib/dataTypePalette';

function getNodeY(name: string) {
  // jsdom versions differ on the case of SVG names in selectors, so compare the name directly.
  let foreignObject: Element | null = screen.getByRole('button', { name });
  while (foreignObject && foreignObject.localName !== 'foreignObject') foreignObject = foreignObject.parentElement;

  if (!foreignObject) {
    throw new Error(`Expected ${name} to be rendered inside a foreignObject`);
  }

  return Number(foreignObject.getAttribute('y'));
}

describe('FlowGraph', () => {
  it('renders thin SVG links and shows link tooltips', () => {
    const { container } = render(
      <FlowGraph
        flows={[
          { source: 'Meta Campaign', target: 'Instagram', value: 500 },
          { source: 'Google Campaign', target: 'Instagram', value: 100 },
          { source: 'Instagram', target: 'Stripe', value: 120 },
          { source: 'Instagram', target: 'Paddle', value: 20 },
        ]}
      />,
    );

    expect(screen.getByRole('img', { name: 'Campaign to channel to payment flow graph' })).toBeInTheDocument();

    const paths = Array.from(container.querySelectorAll('.adpulse-flow-link__path'));
    expect(paths).toHaveLength(4);
    paths.forEach((path) => {
      expect(path.getAttribute('fill')).toBe('none');
      expect(Number(path.getAttribute('stroke-width'))).toBeLessThanOrEqual(2.2);
    });

    const firstLink = container.querySelector('.adpulse-flow-link-ribbons .adpulse-flow-link');
    expect(firstLink).toBeTruthy();

    fireEvent.pointerEnter(firstLink as Element, { clientX: 140, clientY: 160 });

    expect(screen.getByText('Meta Campaign -> Instagram')).toBeInTheDocument();
    expect(screen.getByText('500 value')).toBeInTheDocument();
    expect(screen.getByText('83.33% of this leg')).toBeInTheDocument();
    expect(container.querySelectorAll('.adpulse-flow-link.is-faded').length).toBeGreaterThan(0);
  });

  it('uses one shared flow gradient for connected line segments', () => {
    const { container } = render(
      <FlowGraph
        flows={[
          { source: 'Meta Campaign', target: 'Instagram', value: 500 },
          { source: 'Instagram', target: 'Stripe', value: 120 },
        ]}
      />,
    );

    const flowGradient = container.querySelector('linearGradient[id$="-link-flow"]');
    expect(flowGradient).toBeTruthy();

    const flowGradientRef = `url(#${flowGradient?.id})`;
    const linkStrokes = Array.from(container.querySelectorAll('.adpulse-flow-link__path')).map((path) => path.getAttribute('stroke'));

    expect([...new Set(linkStrokes)]).toEqual([flowGradientRef]);
    expect(Array.from(flowGradient?.querySelectorAll('stop') || []).map((stop) => stop.getAttribute('stop-color'))).toEqual([
      `var(--palette-ad-spend, ${appDataTypePalette.adSpend.base})`,
      `var(--palette-leads, ${appDataTypePalette.leads.base})`,
      `var(--palette-sales, ${appDataTypePalette.sales.base})`,
    ]);
    expect(Array.from(flowGradient?.querySelectorAll('stop') || []).map((stop) => stop.getAttribute('stop-opacity'))).toEqual(['0.78', '0.84', '0.8']);
  });

  it('scales card and line glow intensity by visible values', () => {
    const { container } = render(
      <FlowGraph
        flows={[
          { source: 'High Campaign', target: 'Instagram', value: 500 },
          { source: 'Low Campaign', target: 'Instagram', value: 50 },
          { source: 'Instagram', target: 'Stripe', value: 450 },
          { source: 'Instagram', target: 'Paddle', value: 40 },
        ]}
      />,
    );

    const highCampaign = screen.getByRole('button', { name: 'High Campaign: 500' });
    const lowCampaign = screen.getByRole('button', { name: 'Low Campaign: 50' });
    const highLink = container.querySelectorAll('.adpulse-flow-link')[0];
    const lowLink = container.querySelectorAll('.adpulse-flow-link')[1];
    const highPath = highLink.querySelector('.adpulse-flow-link__path');
    const lowPath = lowLink.querySelector('.adpulse-flow-link__path');

    expect(Number(highCampaign.getAttribute('data-intensity'))).toBeGreaterThan(Number(lowCampaign.getAttribute('data-intensity')));
    expect(Number(highLink.getAttribute('data-intensity'))).toBeGreaterThan(Number(lowLink.getAttribute('data-intensity')));
    expect(Number(highPath?.getAttribute('stroke-width'))).toBeGreaterThan(Number(lowPath?.getAttribute('stroke-width')));
  });

  it('sorts campaigns and leads by value while pinning Other campaigns last', () => {
    const nodes: FlowGraphNode[] = [
      { id: 'campaign:high', label: 'High Campaign', column: 'campaign', value: 100, valueLabel: '100' },
      { id: 'campaign:low', label: 'Low Campaign', column: 'campaign', value: 90, valueLabel: '90' },
      { id: 'campaign:other', label: 'Other campaigns', column: 'campaign', value: 300, valueLabel: '300' },
      { id: 'channel:facebook', label: 'Facebook', column: 'channel', value: 200, valueLabel: '200' },
      { id: 'channel:not_attributed', label: 'Not Attributed', column: 'channel', value: 500, valueLabel: '500' },
      { id: 'channel:instagram', label: 'Instagram', column: 'channel', value: 10, valueLabel: '10' },
      { id: 'payment:stripe', label: 'Stripe', column: 'payment', value: 210, valueLabel: '210' },
    ];

    render(
      <FlowGraph
        flows={[
          { source: 'campaign:high', target: 'channel:instagram', value: 100 },
          { source: 'campaign:low', target: 'channel:facebook', value: 90 },
          { source: 'campaign:other', target: 'channel:facebook', value: 300 },
          { source: 'channel:not_attributed', target: 'payment:stripe', value: 500 },
          { source: 'channel:facebook', target: 'payment:stripe', value: 200 },
          { source: 'channel:instagram', target: 'payment:stripe', value: 10 },
        ]}
        nodes={nodes}
      />,
    );

    expect(getNodeY('High Campaign: 100')).toBeLessThan(getNodeY('Low Campaign: 90'));
    expect(getNodeY('Low Campaign: 90')).toBeLessThan(getNodeY('Other campaigns: 300'));
    expect(getNodeY('Facebook: 200')).toBeLessThan(getNodeY('Instagram: 10'));
    expect(getNodeY('Instagram: 10')).toBeLessThan(getNodeY('Not Attributed: 500'));
  });

  it('traces upstream and downstream links when hovering a node', () => {
    const { container } = render(
      <FlowGraph
        flows={[
          { source: 'Meta Campaign', target: 'Instagram', value: 500 },
          { source: 'Google Campaign', target: 'Facebook', value: 300 },
          { source: 'Instagram', target: 'Stripe', value: 120 },
          { source: 'Facebook', target: 'Stripe', value: 70 },
          { source: 'TikTok Campaign', target: 'Paddle', value: 40 },
        ]}
      />,
    );

    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Stripe: 190' }));

    expect(container.querySelectorAll('.adpulse-flow-link.is-active')).toHaveLength(4);
    expect(container.querySelectorAll('.adpulse-flow-link.is-faded')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Paddle: 40' })).toHaveClass('is-faded');
  });

  it('draws provided nodes even when a node has no direct flow link', () => {
    const nodes: FlowGraphNode[] = [
      { id: 'campaign:meta', label: 'Meta Campaign', column: 'campaign', value: 500, valueLabel: '$500' },
      { id: 'channel:instagram', label: 'Instagram', column: 'channel', value: 120, valueLabel: '120' },
      { id: 'channel:facebook', label: 'Facebook', column: 'channel', value: 80, valueLabel: '80' },
      { id: 'payment:stripe', label: 'Stripe', column: 'payment', value: 120, valueLabel: '$120' },
    ];

    render(
      <FlowGraph
        flows={[
          { source: 'campaign:meta', target: 'channel:instagram', value: 500 },
          { source: 'channel:instagram', target: 'payment:stripe', value: 120 },
        ]}
        nodes={nodes}
      />,
    );

    expect(screen.getByRole('button', { name: 'Facebook: 80' })).toBeInTheDocument();
  });

  it('filters unusable flow rows instead of rendering broken paths', () => {
    render(
      <FlowGraph
        flows={[
          { source: 'Meta Campaign', target: 'Meta Campaign', value: 500 },
          { source: 'Instagram', target: 'Stripe', value: 0 },
          { source: 'Google', target: 'Stripe', value: -1 },
        ]}
      />,
    );

    expect(screen.getByText('Flow data is not available for the selected date range.')).toBeInTheDocument();
  });
});
