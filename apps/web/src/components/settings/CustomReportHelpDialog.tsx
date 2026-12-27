import { useState } from 'react';
import { CUSTOM_REPORT_TEMPLATE_CODES, CUSTOM_REPORT_TEMPLATE_EXAMPLES } from '../../lib/customReportTemplate';
import { captureFrontendException } from '../../lib/telemetry';

export function CustomReportHelpDialog({ onClose }: { onClose: () => void }) {
  const [copyMessage, setCopyMessage] = useState<string | null>(null);

  async function copyExample(template: string) {
    try {
      await navigator.clipboard.writeText(template);
      setCopyMessage('Example copied. Paste it into the editor and adjust the wording.');
    } catch (copyError) {
      captureFrontendException(copyError, { area: 'settings_custom_report_template_copy' });
      setCopyMessage('Unable to copy automatically. Select the example text manually.');
    }
  }

  return (
    <div className="integration-dialog-backdrop" role="presentation">
      <div aria-labelledby="custom-report-help-title" aria-modal="true" className="panel-card integration-dialog custom-report-help-dialog" role="dialog">
        <div className="section-header">
          <div>
            <span className="eyebrow">Template help</span>
            <h3 className="integration-dialog__title" id="custom-report-help-title">Custom report codes</h3>
          </div>
          <button className="secondary-button" onClick={onClose} type="button">
            Close
          </button>
        </div>
        <p>Templates only read approved report data. They do not run JavaScript. Use <code>{'{field.code}'}</code> for one value and <code>{'{for item in list:}'}</code> plus <code>{'{endfor}'}</code> for lists.</p>
        <div className="custom-report-help-dialog__codes">
          {CUSTOM_REPORT_TEMPLATE_CODES.map((code) => (
            <code key={code}>{code}</code>
          ))}
        </div>
        <div className="custom-report-help-dialog__examples">
          {CUSTOM_REPORT_TEMPLATE_EXAMPLES.map((example) => (
            <article className="custom-report-help-dialog__example" key={example.title}>
              <div className="section-header">
                <div>
                  <strong>{example.title}</strong>
                  <p className="muted-text">{example.description}</p>
                </div>
                <button className="secondary-button" onClick={() => void copyExample(example.template)} type="button">
                  Copy
                </button>
              </div>
              <pre>{example.template}</pre>
            </article>
          ))}
        </div>
        {copyMessage ? <p className="muted-text" role="status">{copyMessage}</p> : null}
      </div>
    </div>
  );
}
