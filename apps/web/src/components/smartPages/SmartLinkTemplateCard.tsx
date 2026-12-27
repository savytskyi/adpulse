import type { SmartLinkPageTemplate } from '../../lib/types';

export function SmartLinkTemplateCard({
  disabled,
  onUseTemplate,
  template,
}: {
  disabled: boolean;
  onUseTemplate: (templateId: string) => void;
  template: SmartLinkPageTemplate;
}) {
  return (
    <article className="panel-card smart-link-pages__template-card">
      <h3>{template.name}</h3>
      <p className="muted-text">{template.description}</p>
      <p className="muted-text">{template.ctaHint}</p>
      <button className="primary-button" disabled={disabled} onClick={() => onUseTemplate(template.id)} type="button">Use template</button>
    </article>
  );
}
