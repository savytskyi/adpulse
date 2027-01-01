import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceDirectory = resolve(process.cwd(), 'src');
const manifest = readFileSync(resolve(sourceDirectory, 'styles.css'), 'utf8');
const sheets = [...manifest.matchAll(/^@import '(.+)';$/gm)]
  .map(([, file]) => readFileSync(resolve(sourceDirectory, file), 'utf8'));
const stylesheet = sheets.join('\n');

function getBlock(selector: string) {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = stylesheet.match(new RegExp(`(?:^|\\n)${escapedSelector}\\s*\\{(?<content>[\\s\\S]*?)\\}`));
  return match?.groups?.content || '';
}

function getRootVariable(name: string) {
  const rootBlock = getBlock(':root');
  const match = rootBlock.match(new RegExp(`${name}:\\s*([^;]+);`));
  return match?.[1].trim() || null;
}

function getDarkRootVariable(name: string) {
  const rootBlock = getBlock(":root[data-theme='dark']");
  const match = rootBlock.match(new RegExp(`${name}:\\s*([^;]+);`));
  return match?.[1].trim() || null;
}

function getOverrideSection() {
  return sheets
    .map((sheet) => sheet.split('/* Light theme */')[1] || '')
    .join('\n');
}

const lightSelectors = new Set(
  [...getOverrideSection().matchAll(/^:root\[data-theme='light'\] (.+?)(?:,| \{)$/gm)]
    .map(([, selector]) => selector),
);

describe('light editorial stylesheet theme', () => {
  it('defines the FT-inspired light theme tokens at the root', () => {
    expect(getRootVariable('--editorial-paper')).toBe('#fff1e5');
    expect(getRootVariable('--editorial-card')).toBe('#fff8ef');
    expect(getRootVariable('--editorial-ink')).toBe('#2f2923');
    expect(getRootVariable('--editorial-muted')).toBe('#6f665d');
    expect(getRootVariable('--editorial-claret')).toBe('#990f3d');
    expect(getRootVariable('--editorial-teal')).toBe('#0d7680');
  });

  it('sets the default app background and palette variables to light editorial colors', () => {
    expect(getBlock(':root')).toContain('color: #2f2923;');
    expect(getBlock(':root')).toContain('background: #fff1e5;');
    expect(getBlock('body')).toContain('color: var(--editorial-ink);');
    expect(getBlock('body')).toContain('background: var(--editorial-paper);');
    expect(getRootVariable('--palette-ad-spend')).toBe('#2f6f9f');
    expect(getRootVariable('--palette-ad-spend-glow-color')).toBe('#1f5a84');
    expect(getRootVariable('--palette-leads')).toBe('#b45f2a');
    expect(getRootVariable('--palette-leads-glow-color')).toBe('#9c4f1d');
    expect(getRootVariable('--palette-audience')).toBe('#76558b');
    expect(getRootVariable('--palette-audience-glow-color')).toBe('#654577');
    expect(getRootVariable('--palette-sales')).toBe('#4f7d45');
    expect(getRootVariable('--palette-sales-glow-color')).toBe('#3f6a38');
  });

  it('keeps the dark report palette identical to the pre-light funnel colors', () => {
    expect(getDarkRootVariable('--palette-ad-spend')).toBe('#3b82f6');
    expect(getDarkRootVariable('--palette-ad-spend-glow')).toBe('rgba(59, 130, 246, 0.34)');
    expect(getDarkRootVariable('--palette-ad-spend-glow-color')).toBe('#1e40af');
    expect(getDarkRootVariable('--palette-leads')).toBe('#f97316');
    expect(getDarkRootVariable('--palette-leads-glow')).toBe('rgba(249, 115, 22, 0.34)');
    expect(getDarkRootVariable('--palette-leads-glow-color')).toBe('#9a3412');
    expect(getDarkRootVariable('--palette-audience')).toBe('#a855f7');
    expect(getDarkRootVariable('--palette-audience-glow')).toBe('rgba(168, 85, 247, 0.34)');
    expect(getDarkRootVariable('--palette-audience-glow-color')).toBe('#581c87');
    expect(getDarkRootVariable('--palette-sales')).toBe('#22c55e');
    expect(getDarkRootVariable('--palette-sales-glow')).toBe('rgba(34, 197, 94, 0.32)');
    expect(getDarkRootVariable('--palette-sales-glow-color')).toBe('#166534');
  });

  it('keeps the editorial override section limited to color and visual treatment declarations', () => {
    const overrideSection = getOverrideSection();

    expect(overrideSection).toContain('.adpulse-flow-canvas');
    expect(overrideSection).toContain('.business-report-page');
    expect(lightSelectors).toContain('body');
    expect(overrideSection).toContain(":root[data-theme='light'] .adpulse-flow-canvas");
    expect(overrideSection).not.toMatch(/\b(?:display|position|grid-template|gap|padding|margin|width|height|top|right|bottom|left|inset|transform|font-size|line-height)\s*:/);
  });

  it('covers shared app pages and the previously dark insight/account surfaces', () => {
    const overrideSection = getOverrideSection();

    expect(lightSelectors).toContain('.app-main');
    expect(lightSelectors).toContain('.insights-sidebar');
    expect(lightSelectors).toContain('.insights-glance');
    expect(lightSelectors).toContain('.settings-page');
    expect(lightSelectors).toContain('.audience-page');
    expect(overrideSection).toContain('.smart-link-pages');
    expect(overrideSection).toContain('.adpulse-user-menu__panel');
    expect(lightSelectors).toContain('.integration-dialog');
    expect(overrideSection).toContain('background: var(--editorial-paper);');
    expect(overrideSection).toContain('background: var(--editorial-card);');
  });

  it('restyles high-contrast insight copy and badges for readability on light paper', () => {
    const overrideSection = getOverrideSection();

    expect(lightSelectors).toContain('.eyebrow');
    expect(lightSelectors).toContain('.global-recommendation__eyebrow');
    expect(lightSelectors).toContain('.primary-recommendation__body p');
    expect(lightSelectors).toContain('.report-decision-card__detail');
    expect(lightSelectors).toContain('.change-outcome-group .insight-card__copy p');
    expect(overrideSection).toContain('.change-outcome-group .insight-card__copy .insight-card__action-text');
    expect(lightSelectors).toContain('.insight-pill--watch');
    expect(lightSelectors).toContain('.trend-pill--watch');
    expect(overrideSection).toContain('color: var(--editorial-muted);');
    expect(overrideSection).toContain('color: var(--editorial-claret);');
    expect(overrideSection).toContain('color: var(--editorial-ink);');
  });

  it('covers settings page surfaces with light readable treatments', () => {
    const overrideSection = getOverrideSection();

    expect(lightSelectors).toContain('.settings-page .panel-card');
    expect(lightSelectors).toContain('.settings-page .telegram-connect-callout');
    expect(overrideSection).toContain('.status-badge--success');
    expect(overrideSection).toContain('.status-badge--warning');
    expect(overrideSection).toContain('.status-badge--neutral');
  });

  it('keeps skeleton shimmer visible on light surfaces', () => {
    const overrideSection = getOverrideSection();

    expect(lightSelectors).toContain('.insights-loading-line');
    expect(lightSelectors).toContain('.insight-card-skeleton__line');
    expect(lightSelectors).toContain('.integration-account-skeleton__line');
    expect(lightSelectors).toContain('.business-skeleton-icon');
    expect(overrideSection).toContain('.audience-skeleton-icon');
    expect(overrideSection).toContain('rgba(47, 41, 35, 0.14)');
    expect(overrideSection).toContain('rgba(153, 15, 61, 0.22)');
    expect(overrideSection).toContain('rgba(13, 118, 128, 0.16)');
  });

  it('keeps report headers, chart panels, tooltips, and top-bar segments readable', () => {
    const overrideSection = getOverrideSection();

    expect(overrideSection).toContain('.adpulse-audience-basis-switch label');
    expect(lightSelectors).toContain('.business-report-page .adpulse-general-report-stack .adpulse-funnel-block .adpulse-section-header h2');
    expect(lightSelectors).toContain('.business-report-page .adpulse-general-panel .adpulse-section-header p');
    expect(lightSelectors).toContain('.business-report-page--business .business-impact-heading p');
    expect(lightSelectors).toContain('.audience-impact-report .funnel-acquisition-churn-chart .section-header p');
    expect(lightSelectors).toContain('.business-report-page--sales .sales-subsection-heading p');
    expect(lightSelectors).toContain('.sales-payment-chart');
    expect(lightSelectors).toContain('.sales-chart-tooltip');
    expect(lightSelectors).toContain('.sales-summary-metric');
    expect(lightSelectors).toContain('.sales-payment-chart__axis-label');
  });

  it('covers remaining high-specificity report chart, label, icon, and control colors', () => {
    const overrideSection = getOverrideSection();

    expect(lightSelectors).toContain('.business-report-page .sales-source-icon');
    expect(overrideSection).toContain('.business-report-page .sales-provider-doughnut__track');
    expect(overrideSection).toContain('.business-report-page .delivery-preview__badge');
    expect(lightSelectors).toContain('.delivery-preview-section > .muted-text');
    expect(overrideSection).toContain('.audience-impact-icon--blue');
    expect(overrideSection).toContain('.business-report-page .report-chart-legend__comparison::before');
    expect(overrideSection).toContain('.business-report-page .report-heatmap__cell');
    expect(overrideSection).toContain('.business-report-page--business .directional-view-section .metric-pill.is-active');
    expect(lightSelectors).toContain('.business-report-page--business .business-metric-card__label');
    expect(lightSelectors).toContain('.business-report-page .business-mini-sparkline__line');
    expect(overrideSection).toContain('.metric-card__trend-line');
    expect(overrideSection).toContain('background: rgba(153, 15, 61, var(--report-intensity));');
  });

  it('keeps Business Impact, General key metrics, AdsFlow metrics, and Sales source charts light', () => {
    const overrideSection = getOverrideSection();

    expect(lightSelectors).toContain('.business-report-page .business-metric-card--hero');
    expect(overrideSection).toContain('.business-report-page .adpulse-metrics-grid .metric-card');
    expect(lightSelectors).toContain('.business-report-page .adpulse-breakdown-card');
    expect(overrideSection).toContain('.adpulse-flow-metric--blue');
    expect(lightSelectors).toContain('.business-report-page .adpulse-flow-metric__value');
    expect(lightSelectors).toContain('.business-report-page .adpulse-flow-metric__trend-line');
    expect(overrideSection).toContain('.audience-impact-report .funnel-acquisition-churn-chart .report-chart-legend__item');
    expect(lightSelectors).toContain('.business-report-page--sales .sales-source-bar-chart');
    expect(lightSelectors).toContain('.business-report-page--sales .sales-provider-doughnut-layout');
    expect(overrideSection).toContain('opacity: 0.24;');
    expect(overrideSection).toContain('linear-gradient(180deg, #fffaf3, var(--editorial-card));');
  });

  it('covers the latest unreadable audience, ads, sales, and recent-runs report labels', () => {
    const overrideSection = getOverrideSection();

    expect(lightSelectors).toContain('.business-report-page .audience-live-metrics-card');
    expect(lightSelectors).toContain('.business-report-page .audience-meaning-card');
    expect(lightSelectors).toContain('.business-report-page .audience-telegram-flags span');
    expect(lightSelectors).toContain('.business-report-page .audience-attribution-card .muted-text');
    expect(lightSelectors).toContain('.business-report-page--business .main-trend-section .report-chart-footer');
    expect(lightSelectors).toContain('.business-report-page--ads .ads-distribution-insight__result');
    expect(overrideSection).toContain('.business-report-page .report-donut-chart__value');
    expect(overrideSection).toContain('.business-report-page .report-ranking-list__track');
    expect(overrideSection).toContain('.business-report-page .report-movers-list__delta--positive');
    expect(overrideSection).toContain('.business-report-page--sales .sales-table-card--history > .muted-text');
    expect(overrideSection).toContain('.business-report-page .saved-runs-table__generated svg');
  });

  it('keeps graph visuals colorful while making the General funnel bright on light paper', () => {
    const overrideSection = getOverrideSection();

    expect(lightSelectors).toContain('.adpulse-flow-links');
    expect(overrideSection).toContain('.adpulse-funnel-hero__shape');
    expect(overrideSection).toContain('.adpulse-funnel-hero__segment-fill');
    expect(overrideSection).toContain('.adpulse-funnel-hero__segment-depth');
    expect(overrideSection).toContain('.adpulse-flow-link__path');
    expect(overrideSection).toContain('.adpulse-flow-link__glow');
    expect(overrideSection).toContain('.adpulse-flow-node__icon');
    expect(overrideSection).toContain('filter: saturate(1.08) brightness(1.01) contrast(1.04);');
    expect(overrideSection).toContain('filter: saturate(1.18) brightness(1.07) contrast(1.01) drop-shadow(0 10px 22px rgba(79, 159, 230, 0.08)) drop-shadow(0 4px 14px rgba(255, 154, 77, 0.07));');
    expect(overrideSection).toContain('--adpulse-funnel-spend-color: #4f9fe6;');
    expect(overrideSection).toContain('--adpulse-funnel-leads-glow: #ffc176;');
    expect(overrideSection).toContain('--adpulse-funnel-audience-color: #a47ad6;');
    expect(overrideSection).toContain('--adpulse-funnel-payments-glow: #a4eba0;');
    expect(overrideSection).toContain('fill: transparent;');
    expect(overrideSection).toContain('opacity: 0.78;');
    expect(overrideSection).toContain('opacity: 0;');
    expect(overrideSection).toContain('opacity: 0.2;');
    expect(overrideSection).toContain('opacity: 0.24;');
    expect(overrideSection).toContain('opacity: 0.28;');
    expect(overrideSection).toContain('opacity: 0.56;');
    expect(overrideSection).toContain('opacity: 0.18;');
    expect(overrideSection).toContain('linear-gradient(180deg, #fffdf8, #fff3e8 64%, #fffaf3);');
    expect(overrideSection).toContain('linear-gradient(180deg, #fffaf3, rgba(255, 248, 239, 0.84));');
  });

  // Audit 27, UI-01: these kept a colour of the dark theme, or lost their own, and measured 1.15 to 2.40 on light paper.
  it('gives the chosen Audience tab, the attribution note, the Integrations subtitles and the Insights labels readable text', () => {
    const luminance = (hex: string) => [1, 3, 5]
      .map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255)
      .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
      .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    const contrast = (text: string, surface: string) => {
      const [high, low] = [luminance(text), luminance(surface)].sort((a, b) => b - a);
      return (high + 0.05) / (low + 0.05);
    };
    const token = (name: string) => getRootVariable(`--editorial-${name}`) as string;
    /** The declarations of the light rule that names this selector, alone or in a list. */
    const lightRule = (selector: string) => {
      const rules = [...getOverrideSection().matchAll(/(?:^|\n)((?::root\[data-theme='light'\] [^{}]+?))\s*\{([^}]*)\}/g)]
        .filter(([, selectors]) => selectors.split(',').map((item) => item.trim()).includes(`:root[data-theme='light'] ${selector}`));
      return rules.map(([, , declarations]) => declarations).join('\n');
    };

    // WCAG asks 4.5 for text of this size. The surfaces are the paper, a card and a raised panel.
    for (const surface of ['paper', 'card', 'raised']) {
      expect(contrast(token('muted'), token(surface))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(token('ink'), token(surface))).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast('#fff8ef', token('claret'))).toBeGreaterThanOrEqual(4.5);
    // What the page showed before: the ink on the claret button, and the text of the dark theme on paper.
    expect(contrast(token('ink'), token('claret'))).toBeLessThan(3);
    expect(contrast('#8ea0bc', token('paper'))).toBeLessThan(3);
    expect(contrast('#d9e4f5', token('paper'))).toBeLessThan(3);

    // The chosen tab keeps the light text of every chosen pill. The rule for the tabs of Audience no longer takes it away.
    expect(lightRule('.metric-pill.is-active')).toContain('color: #fff8ef;');
    expect(lightRule('.metric-pill.is-active')).toContain('background: var(--editorial-claret);');
    expect(lightSelectors).not.toContain('.audience-tab-row .metric-pill');
    expect(lightRule('.audience-tab-row .metric-pill:not(.is-active)')).toContain('color: var(--editorial-ink);');

    for (const selector of ['.funnel-impact-note__headline', '.funnel-impact-card__headline']) {
      expect(lightRule(selector)).toContain('color: var(--editorial-ink);');
    }
    for (const selector of [
      '.collapsible-panel__subtitle',
      '.insights-status-strip__item span',
      '.insight-command-card__type',
      '.insight-command-card__metric span',
      '.funnel-impact-note__close',
      // Found beside them with the same measurement, 1.12 to 2.52: more labels with the colour of the dark theme.
      '.action-queue-row__metric-label',
      '.action-queue-row__metric-trend',
      '.insight-detail-drawer__block > span',
      '.insight-detail-drawer__numbers span',
      '.insight-metric-delta--neutral',
      '.filter-control__label',
      '.audience-mini-bar small',
      '.multi-metric-chart__summary-date em',
    ]) {
      expect(lightRule(selector)).toContain('color: var(--editorial-muted);');
    }

    // The chosen pill of a report chart had the same fault as the chosen tab of Audience.
    expect(lightSelectors).not.toContain('.business-report-page .metric-pill');
    expect(lightRule('.business-report-page .metric-pill:not(.is-active)')).toContain('color: var(--editorial-ink);');

    // The gold of the palette marks things. As text on paper it measures under 3, so words get a darker one.
    expect(contrast(token('gold'), token('paper'))).toBeLessThan(3);
    for (const selector of ['.metric-card__delta--neutral', '.campaign-pill--warning', '.insight-status-badge--watch']) {
      expect(lightRule(selector)).toContain('color: #7d5a1a;');
      expect(lightRule(selector)).not.toContain('color: var(--editorial-gold);');
    }
    for (const surface of ['paper', 'card', 'raised']) expect(contrast('#7d5a1a', token(surface))).toBeGreaterThanOrEqual(4.5);
  });
});
