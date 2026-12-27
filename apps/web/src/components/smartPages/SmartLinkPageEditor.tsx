import { useState } from 'react';
import { LuArchive, LuArrowDown, LuArrowUp, LuCopy, LuExternalLink, LuEye, LuPlus, LuSave } from 'react-icons/lu';
import { SmartLinkPageRenderer } from './SmartLinkPageRenderer';
import { createClientUuid, createEmptyBlock, createEmptyCta, createEmptyVariant, duplicateBlock, removeCtaReferences } from '../../lib/smartPages';
import type {
  SmartLinkPageBlock, SmartLinkPageCta, SmartLinkPageCtaType, SmartLinkPageDetail,
  SmartLinkPageTrafficMode, SmartLinkPageVariant, SmartLinkPageVariantStatus, TrackingProfile,
} from '../../lib/types';

type SelectionState = {
  type: 'block' | 'cta';
  id: string;
} | null;

function firstItem(variant?: SmartLinkPageVariant): SelectionState {
  if (variant?.content[0]) return { type: 'block', id: variant.content[0].id };
  if (variant?.ctas[0]) return { type: 'cta', id: variant.ctas[0].id };
  return null;
}

function parseTelegramBotUsername(destinationUrl: string) {
  try {
    const parsed = new URL(destinationUrl);
    if (parsed.hostname !== 't.me' && parsed.hostname !== 'telegram.me') {
      return null;
    }

    return parsed.pathname.split('/').filter(Boolean)[0]?.replace(/^@/, '').toLowerCase() || null;
  } catch {
    return null;
  }
}

function duplicateVariant(variant: SmartLinkPageVariant): SmartLinkPageVariant {
  const ctaIdMap = new Map(variant.ctas.map((cta) => [cta.id, createClientUuid()]));
  return {
    ...variant,
    id: createClientUuid(),
    name: `${variant.name} copy`,
    status: 'draft',
    ctas: variant.ctas.map((cta) => ({
      ...cta,
      id: ctaIdMap.get(cta.id) || createClientUuid(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })),
    content: variant.content.map((block) => {
      const duplicated = duplicateBlock(block);
      if (duplicated.type === 'hero') {
        return {
          ...duplicated,
          primaryCtaId: duplicated.primaryCtaId ? ctaIdMap.get(duplicated.primaryCtaId) : undefined,
          secondaryCtaId: duplicated.secondaryCtaId ? ctaIdMap.get(duplicated.secondaryCtaId) : undefined,
        };
      }

      if (duplicated.type === 'buttonGroup') {
        return {
          ...duplicated,
          ctaIds: duplicated.ctaIds.map((ctaId) => ctaIdMap.get(ctaId) || ctaId),
        };
      }

      return duplicated;
    }),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

const blockLabels: Record<SmartLinkPageBlock['type'], string> = {
  hero: 'Headline',
  text: 'Text',
  image: 'Image',
  buttonGroup: 'Buttons',
  socialProof: 'Testimonials',
  spacer: 'Space',
};

export function SmartLinkPageEditor({
  pageDetail, trackingProfiles, isWorkspaceReadOnly, actionDisabled, updatePage,
  saveCurrentPage, handleDuplicatePage, handleArchivePage, dirty, publicUrl,
}: {
  pageDetail: SmartLinkPageDetail;
  trackingProfiles: TrackingProfile[];
  dirty: boolean;
  publicUrl: string | null;
  isWorkspaceReadOnly: boolean;
  actionDisabled: boolean;
  updatePage: (edit: (page: SmartLinkPageDetail) => SmartLinkPageDetail) => void;
  saveCurrentPage: (status?: SmartLinkPageDetail['status']) => void;
  handleDuplicatePage: () => void;
  handleArchivePage: () => void;
}) {
  const [variantId, setVariantId] = useState(pageDetail.variants[0]?.id);
  const [selection, setSelection] = useState(() => firstItem(pageDetail.variants[0]));
  const currentVariant = pageDetail.variants.find((variant) => variant.id === variantId) ?? pageDetail.variants[0];

  function selectVariant(variant: SmartLinkPageVariant) {
    setVariantId(variant.id);
    setSelection(firstItem(variant));
  }

  const selectedBlock = currentVariant?.content.find((block) => selection?.type === 'block' && block.id === selection.id) || null;
  const selectedCta = currentVariant?.ctas.find((cta) => selection?.type === 'cta' && cta.id === selection.id) || null;
  const previewCtas = new Map(
    (currentVariant?.ctas || []).map((cta) => [cta.id, {
      id: cta.id,
      label: cta.label,
      href: '#preview',
      openInNewTab: false,
    }]),
  );

  function updateCurrentVariant(mutator: (variant: SmartLinkPageVariant) => SmartLinkPageVariant) {
    if (!currentVariant) {
      return;
    }

    updatePage((current) => ({
      ...current,
      variants: current.variants.map((variant) => (variant.id === currentVariant.id ? mutator(variant) : variant)),
    }));
  }

  function updateSelectedBlock(mutator: (block: SmartLinkPageBlock) => SmartLinkPageBlock) {
    if (!selectedBlock) {
      return;
    }

    updateCurrentVariant((variant) => ({
      ...variant,
      content: variant.content.map((block) => (block.id === selectedBlock.id ? mutator(block) : block)),
      updatedAt: new Date().toISOString(),
    }));
  }

  function updateSelectedCta(mutator: (cta: SmartLinkPageCta) => SmartLinkPageCta) {
    if (!selectedCta) {
      return;
    }

    updateCurrentVariant((variant) => ({
      ...variant,
      ctas: variant.ctas.map((cta) => (cta.id === selectedCta.id ? mutator(cta) : cta)),
      updatedAt: new Date().toISOString(),
    }));
  }

  function addVariant() {
    const variant = createEmptyVariant(`Variant ${pageDetail.variants.length + 1}`);
    updatePage((current) => ({
      ...current,
      variants: [...current.variants, variant],
    }));
    selectVariant(variant);
  }

  function duplicateCurrentVariant() {
    if (!currentVariant) {
      return;
    }

    const variant = duplicateVariant(currentVariant);
    updatePage((current) => ({
      ...current,
      variants: [...current.variants, variant],
    }));
    selectVariant(variant);
  }

  function addBlock(type: SmartLinkPageBlock['type']) {
    const block = createEmptyBlock(type);
    updateCurrentVariant((variant) => ({
      ...variant,
      content: [...variant.content, block],
      updatedAt: new Date().toISOString(),
    }));
    setSelection({ type: 'block', id: block.id });
  }

  function moveSelectedBlock(direction: -1 | 1) {
    if (!currentVariant || !selectedBlock) {
      return;
    }

    const index = currentVariant.content.findIndex((block) => block.id === selectedBlock.id);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= currentVariant.content.length) {
      return;
    }

    updateCurrentVariant((variant) => {
      const nextBlocks = variant.content.slice();
      const [item] = nextBlocks.splice(index, 1);
      nextBlocks.splice(nextIndex, 0, item);
      return { ...variant, content: nextBlocks, updatedAt: new Date().toISOString() };
    });
  }

  function duplicateSelectedBlock() {
    if (!currentVariant || !selectedBlock) {
      return;
    }

    const block = duplicateBlock(selectedBlock);
    const index = currentVariant.content.findIndex((item) => item.id === selectedBlock.id);
    updateCurrentVariant((variant) => {
      const nextBlocks = variant.content.slice();
      nextBlocks.splice(index + 1, 0, block);
      return { ...variant, content: nextBlocks, updatedAt: new Date().toISOString() };
    });
    setSelection({ type: 'block', id: block.id });
  }

  function deleteSelectedBlock() {
    if (!currentVariant || !selectedBlock) {
      return;
    }

    const nextBlocks = currentVariant.content.filter((block) => block.id !== selectedBlock.id);
    updateCurrentVariant((variant) => ({
      ...variant,
      content: nextBlocks,
      updatedAt: new Date().toISOString(),
    }));
    setSelection(nextBlocks[0] ? { type: 'block', id: nextBlocks[0].id } : currentVariant.ctas[0] ? { type: 'cta', id: currentVariant.ctas[0].id } : null);
  }

  function addCta(type: SmartLinkPageCtaType = 'external_url') {
    const cta = createEmptyCta(type);
    updateCurrentVariant((variant) => ({
      ...variant,
      ctas: [...variant.ctas, cta],
      updatedAt: new Date().toISOString(),
    }));
    setSelection({ type: 'cta', id: cta.id });
  }

  function deleteSelectedCta() {
    if (!currentVariant || !selectedCta) {
      return;
    }

    const nextCtas = currentVariant.ctas.filter((cta) => cta.id !== selectedCta.id);
    updateCurrentVariant((variant) => ({
      ...variant,
      ctas: nextCtas,
      content: removeCtaReferences(variant.content, selectedCta.id),
      updatedAt: new Date().toISOString(),
    }));
    setSelection(nextCtas[0] ? { type: 'cta', id: nextCtas[0].id } : currentVariant.content[0] ? { type: 'block', id: currentVariant.content[0].id } : null);
  }

  const telegramTrackingMode = selectedCta?.type === 'telegram_bot'
    ? parseTelegramBotUsername(selectedCta.destinationUrl) === pageDetail?.connectedTelegramBotUsername?.toLowerCase()
      ? 'automatic'
      : 'manual'
    : null;

  return (
    <>
      <section className="panel-card">
        <div className="section-header smart-link-pages__page-toolbar">
          <div>
            <p className="eyebrow">Page settings</p>
            <h3>{pageDetail.name}</h3>
            {dirty ? <p className="muted-text" role="status">Unsaved changes</p> : null}
            {publicUrl ? (
              <p className="muted-text">Public URL <a href={publicUrl} rel="noreferrer" target="_blank">{publicUrl}</a></p>
            ) : <p className="muted-text">Publish to make this page available at a public URL.</p>}
          </div>
          <div className="button-row smart-link-pages__toolbar-actions">
            <button className="secondary-button" disabled={actionDisabled} onClick={handleDuplicatePage} type="button"><LuCopy /> Duplicate</button>
            <button className="secondary-button" disabled={actionDisabled} onClick={handleArchivePage} type="button"><LuArchive /> Archive</button>
            <button className="secondary-button" disabled={actionDisabled} onClick={() => saveCurrentPage()} type="button"><LuSave /> Save</button>
            <button className="primary-button" disabled={actionDisabled} onClick={() => saveCurrentPage('published')} type="button"><LuEye /> Publish</button>
          </div>
        </div>
        {pageDetail.destinationAllowlistRequired && pageDetail.variants.some((variant) => variant.status === 'active'
          && variant.ctas.some((cta) => !['email', 'phone', 'telegram_bot', 'whatsapp'].includes(cta.type))) ? (
          <p className="muted-text">
            Publishing public web destinations requires an allowlist. Add the destination hostnames to
            {' '}<code>AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS</code> in the installation environment
            (.env.self-hosted for Docker Compose), then recreate the app service. You can save the draft now.
          </p>
        ) : null}
        <div className="smart-link-pages__settings-grid">
          <label>
            Page name
            <input disabled={isWorkspaceReadOnly} onChange={(event) => updatePage((current) => ({ ...current, name: event.target.value }))} type="text" value={pageDetail.name} />
          </label>
          <label>
            Slug
            <input disabled={isWorkspaceReadOnly} onChange={(event) => updatePage((current) => ({ ...current, slug: event.target.value }))} type="text" value={pageDetail.slug} />
          </label>
          <label>
            Page status
            <select disabled={isWorkspaceReadOnly} onChange={(event) => updatePage((current) => ({ ...current, status: event.target.value as SmartLinkPageDetail['status'] }))} value={pageDetail.status}>
              <option value="draft">Draft</option>
              <option value="published">Published</option>
              <option value="archived">Archived</option>
            </select>
          </label>
          <label>
            Tracking profile
            <select disabled={isWorkspaceReadOnly} onChange={(event) => updatePage((current) => ({ ...current, trackingProfileId: event.target.value || null }))} value={pageDetail.trackingProfileId || ''}>
              <option value="">No third-party tracking</option>
              {trackingProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
            </select>
          </label>
          <label>
            Traffic mode
            <select disabled={isWorkspaceReadOnly} onChange={(event) => updatePage((current) => ({ ...current, trafficMode: event.target.value as SmartLinkPageTrafficMode }))} value={pageDetail.trafficMode || 'single'}>
              <option value="single">Single best variant</option>
              <option value="ab_test">A/B test</option>
            </select>
          </label>
          <label className="checkbox-row"><input checked={pageDetail.preserveQueryParams !== false} disabled={isWorkspaceReadOnly} onChange={(event) => updatePage((current) => ({ ...current, preserveQueryParams: event.target.checked }))} type="checkbox" />Preserve incoming query and click IDs</label>
          <label className="checkbox-row"><input checked={pageDetail.appendAdpulseClickId !== false} disabled={isWorkspaceReadOnly} onChange={(event) => updatePage((current) => ({ ...current, appendAdpulseClickId: event.target.checked }))} type="checkbox" /><span>Append <code>adpulse_click_id</code> to destinations</span></label>
        </div>
      </section>

      <section className="panel-card">
        <div className="section-header">
          <div>
            <p className="eyebrow">Variants</p>
            <h3>Manual weighted split</h3>
          </div>
          <div className="button-row">
            <button className="secondary-button" disabled={isWorkspaceReadOnly} onClick={duplicateCurrentVariant} type="button"><LuCopy /> Duplicate variant</button>
            <button className="primary-button" disabled={isWorkspaceReadOnly} onClick={addVariant} type="button"><LuPlus /> Add variant</button>
          </div>
        </div>
        <div className="smart-link-pages__variant-grid">
          {pageDetail.variants.map((variant) => (
            <button
              className={`smart-link-pages__variant-card${currentVariant?.id === variant.id ? ' is-active' : ''}`}
              key={variant.id}
              onClick={() => selectVariant(variant)}
              type="button"
            >
              <strong>{variant.name}</strong>
              <span className="muted-text">{variant.status} · weight {variant.trafficWeight}</span>
            </button>
          ))}
        </div>
      </section>

      {currentVariant ? (
        <>
          <section className="panel-card">
            <div className="smart-link-pages__settings-grid">
              <label>
                Variant name
                <input disabled={isWorkspaceReadOnly} onChange={(event) => updateCurrentVariant((variant) => ({ ...variant, name: event.target.value }))} type="text" value={currentVariant.name} />
              </label>
              <label>
                Variant status
                <select disabled={isWorkspaceReadOnly} onChange={(event) => updateCurrentVariant((variant) => ({ ...variant, status: event.target.value as SmartLinkPageVariantStatus }))} value={currentVariant.status}>
                  <option value="draft">Draft</option>
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                </select>
              </label>
              <label>
                Traffic weight
                <input disabled={isWorkspaceReadOnly} onChange={(event) => updateCurrentVariant((variant) => ({ ...variant, trafficWeight: Number(event.target.value) || 100 }))} type="number" value={currentVariant.trafficWeight} />
              </label>
            </div>
          </section>

          <div className="smart-link-pages__editor-grid">
            <section className="panel-card">
              <div className="section-header">
                <div>
                  <p className="eyebrow">Blocks</p>
                  <h3>Structured editor</h3>
                </div>
              </div>
              <div className="smart-link-pages__add-row">
                {(['hero', 'text', 'image', 'buttonGroup', 'socialProof', 'spacer'] as const).map((type) => (
                  <button className="secondary-button" disabled={isWorkspaceReadOnly} key={type} onClick={() => addBlock(type)} type="button">Add {blockLabels[type].toLowerCase()}</button>
                ))}
              </div>
              <div className="smart-link-pages__block-list">
                {currentVariant.content.map((block, index) => (
                  <div className={`smart-link-pages__block-row${selection?.type === 'block' && selection.id === block.id ? ' is-active' : ''}`} key={block.id}>
                    <button className="smart-link-pages__block-select" onClick={() => setSelection({ type: 'block', id: block.id })} type="button">
                      <strong>{index + 1}. {blockLabels[block.type]}</strong>
                      <span className="muted-text">{block.type === 'hero' ? block.title : block.type === 'text' ? block.content : block.type === 'image' ? block.url : block.type === 'buttonGroup' ? `${block.ctaIds.length} CTA buttons` : block.type === 'socialProof' ? `${block.items.length} proof items` : `${block.size} spacer`}</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section className="panel-card">
              <div className="section-header">
                <div>
                  <p className="eyebrow">Selection</p>
                  <h3>{selection?.type === 'cta' ? 'CTA settings' : 'Block settings'}</h3>
                </div>
                {selection?.type === 'block' ? (
                  <div className="button-row">
                    <button aria-label="Move block up" className="secondary-button" disabled={isWorkspaceReadOnly} onClick={() => moveSelectedBlock(-1)} type="button"><LuArrowUp /></button>
                    <button aria-label="Move block down" className="secondary-button" disabled={isWorkspaceReadOnly} onClick={() => moveSelectedBlock(1)} type="button"><LuArrowDown /></button>
                    <button aria-label="Duplicate block" className="secondary-button" disabled={isWorkspaceReadOnly} onClick={duplicateSelectedBlock} type="button"><LuCopy /></button>
                    <button aria-label="Delete block" className="secondary-button" disabled={isWorkspaceReadOnly} onClick={deleteSelectedBlock} type="button"><LuArchive /></button>
                  </div>
                ) : null}
              </div>

              {selectedBlock?.type === 'hero' ? (
                <div className="settings-form">
                  <label>Eyebrow<input disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedBlock((block) => ({ ...block, eyebrow: event.target.value }))} type="text" value={selectedBlock.eyebrow || ''} /></label>
                  <label>Title<input disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedBlock((block) => ({ ...block, title: event.target.value }))} placeholder="Write the headline visitors should see" type="text" value={selectedBlock.title} /></label>
                  <label>Subtitle<textarea className="smart-link-pages__textarea" disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedBlock((block) => ({ ...block, subtitle: event.target.value }))} placeholder="Explain what visitors get and what happens next" value={selectedBlock.subtitle || ''} /></label>
                  <label>Primary CTA<select disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedBlock((block) => ({ ...block, primaryCtaId: event.target.value || undefined }))} value={selectedBlock.primaryCtaId || ''}><option value="">None</option>{currentVariant.ctas.map((cta) => <option key={cta.id} value={cta.id}>{cta.label}</option>)}</select></label>
                  <label>Secondary CTA<select disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedBlock((block) => ({ ...block, secondaryCtaId: event.target.value || undefined }))} value={selectedBlock.secondaryCtaId || ''}><option value="">None</option>{currentVariant.ctas.map((cta) => <option key={cta.id} value={cta.id}>{cta.label}</option>)}</select></label>
                </div>
              ) : null}

              {selectedBlock?.type === 'text' ? (
                <label>Text content<textarea className="smart-link-pages__textarea" disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedBlock((block) => ({ ...block, content: event.target.value }))} placeholder="Add supporting details for visitors" value={selectedBlock.content} /></label>
              ) : null}

              {selectedBlock?.type === 'image' ? (
                <div className="settings-form">
                  <label>Image URL<input disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedBlock((block) => ({ ...block, url: event.target.value }))} type="text" value={selectedBlock.url} /></label>
                  <label>Alt text<input disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedBlock((block) => ({ ...block, alt: event.target.value }))} type="text" value={selectedBlock.alt || ''} /></label>
                </div>
              ) : null}

              {selectedBlock?.type === 'buttonGroup' ? (
                <label>CTA buttons<select multiple onChange={(event) => updateSelectedBlock((block) => ({
                  ...block,
                  ctaIds: Array.from(event.target.selectedOptions).map((option) => option.value),
                }))} disabled={isWorkspaceReadOnly} value={selectedBlock.ctaIds}>{currentVariant.ctas.map((cta) => <option key={cta.id} value={cta.id}>{cta.label}</option>)}</select></label>
              ) : null}

              {selectedBlock?.type === 'socialProof' ? (
                <div className="settings-form">
                  {selectedBlock.items.map((item, index) => (
                    <div className="panel-card nested-panel" key={`${selectedBlock.id}:${index}`}>
                      <label>Proof text<input disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedBlock((block) => ({
                        ...(block.type === 'socialProof'
                          ? {
                              ...block,
                              items: block.items.map((entry, entryIndex) => (entryIndex === index ? { ...entry, text: event.target.value } : entry)),
                            }
                          : block),
                      }))} type="text" value={item.text} /></label>
                      <label>Author<input disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedBlock((block) => ({
                        ...(block.type === 'socialProof'
                          ? {
                              ...block,
                              items: block.items.map((entry, entryIndex) => (entryIndex === index ? { ...entry, author: event.target.value } : entry)),
                            }
                          : block),
                      }))} type="text" value={item.author || ''} /></label>
                    </div>
                  ))}
                </div>
              ) : null}

              {selectedBlock?.type === 'spacer' ? (
                <label>Spacer size<select disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedBlock((block) => ({ ...block, size: event.target.value as 'sm' | 'md' | 'lg' }))} value={selectedBlock.size}><option value="sm">Small</option><option value="md">Medium</option><option value="lg">Large</option></select></label>
              ) : null}

              {!selectedBlock && !selectedCta ? <p className="muted-text">Select a block or CTA to edit it.</p> : null}

              <hr className="smart-link-pages__divider" />

              <div className="section-header">
                <div>
                  <p className="eyebrow">CTAs</p>
                  <h3>Tracked destinations</h3>
                </div>
                <button className="primary-button" disabled={isWorkspaceReadOnly} onClick={() => addCta()} type="button"><LuPlus /> Add CTA</button>
              </div>
              <div className="smart-link-pages__cta-list">
                {currentVariant.ctas.map((cta) => (
                  <button className={`smart-link-pages__cta-row${selection?.type === 'cta' && selection.id === cta.id ? ' is-active' : ''}`} key={cta.id} onClick={() => setSelection({ type: 'cta', id: cta.id })} type="button">
                    <strong>{cta.label}</strong>
                    <span className="muted-text">{cta.type}</span>
                  </button>
                ))}
              </div>

              {selectedCta ? (
                <div className="settings-form">
                  <label>Label<input disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedCta((cta) => ({ ...cta, label: event.target.value }))} type="text" value={selectedCta.label} /></label>
                  <label>CTA type<select disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedCta((cta) => ({ ...cta, type: event.target.value as SmartLinkPageCtaType }))} value={selectedCta.type}><option value="external_url">External URL</option><option value="telegram_bot">Telegram bot</option><option value="discord_invite">Discord invite</option><option value="whatsapp">WhatsApp</option><option value="slack">Slack</option><option value="app_store">App Store</option><option value="google_play">Google Play</option><option value="email">Email</option><option value="phone">Phone</option><option value="custom_redirect">Custom redirect</option></select></label>
                  <label>Destination URL<input disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedCta((cta) => ({ ...cta, destinationUrl: event.target.value }))} type="text" value={selectedCta.destinationUrl} /></label>
                  <label className="checkbox-row"><input checked={selectedCta.trackingEnabled} disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedCta((cta) => ({ ...cta, trackingEnabled: event.target.checked }))} type="checkbox" />Track this CTA</label>
                  <label className="checkbox-row"><input checked={selectedCta.appendUtmParams} disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedCta((cta) => ({ ...cta, appendUtmParams: event.target.checked }))} type="checkbox" />Append UTMs when possible</label>
                  <label className="checkbox-row"><input checked={selectedCta.openInNewTab} disabled={isWorkspaceReadOnly} onChange={(event) => updateSelectedCta((cta) => ({ ...cta, openInNewTab: event.target.checked }))} type="checkbox" />Open in new tab</label>
                  <button className="secondary-button" disabled={isWorkspaceReadOnly} onClick={deleteSelectedCta} type="button">Remove CTA</button>
                  {telegramTrackingMode === 'automatic' ? <p className="muted-text">Telegram bot connected to AdPulse. Automatic tracking is available for this destination.</p> : null}
                  {telegramTrackingMode === 'manual' ? <p className="muted-text">This Telegram bot is not connected to AdPulse. We can pass a short tracking token, but your bot must read <code>/start TOKEN</code> and send it back to AdPulse.</p> : null}
                  {telegramTrackingMode === 'manual' ? <p className="muted-text">Webhook/API endpoint: <code>{pageDetail.trackingWebhookUrl}</code></p> : null}
                  {telegramTrackingMode === 'manual' ? <pre className="smart-link-pages__code-block">{`{
    "token": "aps_xxxxx",
    "eventType": "telegram_bot_start",
    "sourcePlatform": "telegram",
    "externalUserId": "123456789",
    "metadata": { "botUsername": "your_bot" }
  }`}</pre> : null}
                </div>
              ) : null}
            </section>
          </div>

          <section aria-label="Local preview" className="panel-card">
            <div className="section-header">
              <div>
                <p className="eyebrow">Local preview</p>
                <h3>Current variant</h3>
              </div>
              {publicUrl ? <a className="secondary-button" href={publicUrl} rel="noreferrer" target="_blank"><LuExternalLink /> Open public page</a> : null}
            </div>
            <div className="smart-link-pages__preview-shell" onClick={(event) => {
              if (event.target instanceof Element && event.target.closest('a')) event.preventDefault();
            }}>
              <SmartLinkPageRenderer blocks={currentVariant.content} ctasById={previewCtas} onSelectBlock={(blockId) => setSelection({ type: 'block', id: blockId })} selectedBlockId={selection?.type === 'block' ? selection.id : null} />
            </div>
          </section>
        </>
      ) : null}
    </>
  );
}
