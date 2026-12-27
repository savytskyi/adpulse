import { useMemo } from 'react';
import {
  CUSTOM_REPORT_TEMPLATE_MAX_LENGTH,
  DEFAULT_CUSTOM_REPORT_TEMPLATE,
  renderCustomReportTemplatePreview,
} from '../../lib/customReportTemplate';

export function CustomReportEditor({ onChange, onOpenHelp, template }: {
  onChange: (template: string) => void;
  onOpenHelp: () => void;
  template: string;
}) {
  const preview = useMemo(() => renderCustomReportTemplatePreview(template || DEFAULT_CUSTOM_REPORT_TEMPLATE), [template]);

  return (
    <div className="custom-report-builder">
      <div className="section-header">
        <div>
          <strong>Custom report template</strong>
          <p className="muted-text">Use placeholders like <code>{'{summary.spend}'}</code> and loops like <code>{'{for ad in ads:}'}</code>. Close every loop with <code>{'{endfor}'}</code>.</p>
        </div>
        <button className="secondary-button" onClick={onOpenHelp} type="button">
          Template help
        </button>
      </div>
      <div className="custom-report-builder__grid">
        <label className="custom-report-builder__editor">
          Editor
          <textarea
            className="custom-report-builder__textarea"
            maxLength={CUSTOM_REPORT_TEMPLATE_MAX_LENGTH}
            onChange={(event) => onChange(event.target.value)}
            spellCheck={false}
            value={template}
          />
        </label>
        <div className="custom-report-builder__preview" aria-live="polite">
          <div>
            <strong>Sample preview</strong>
            <p className="muted-text">Preview uses sample data so you can see the format before saving.</p>
          </div>
          <pre>{preview}</pre>
        </div>
      </div>
    </div>
  );
}
