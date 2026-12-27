import { describe, expect, it } from 'vitest';
import {
  CUSTOM_REPORT_OUTPUT_MAX_LENGTH,
  renderCustomReportTemplate,
  renderCustomReportTemplatePreview,
} from './customReportTemplate';

describe('customReportTemplate', () => {
  it('renders supported placeholders and loops in the preview data', () => {
    const message = renderCustomReportTemplate(`Spend: {summary.spend}
{for ad in ads:}
- {ad.name}: {ad.spend}
{endfor}`);

    expect(message).toContain('Spend: $720');
    expect(message).toContain('- Prospecting: $500');
    expect(message).toContain('- Retargeting: $220');
  });

  it('surfaces unsupported nested loops as a preview error', () => {
    const message = renderCustomReportTemplatePreview(`{for ad in ads:}
{for a in audience:}
{ad.name}: {a.name}
{endfor}
{endfor}`);

    expect(message).toBe('Template error: Nested custom report loops are not supported');
  });

  it('truncates oversized preview output before it can overwhelm the page', () => {
    const message = renderCustomReportTemplate('x'.repeat(CUSTOM_REPORT_OUTPUT_MAX_LENGTH + 100));

    expect(message).toContain('[Report truncated: custom report output exceeded 30000 characters.]');
    expect(message.length).toBeLessThan(CUSTOM_REPORT_OUTPUT_MAX_LENGTH + 100);
  });
});
