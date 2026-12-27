import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { adPulseApi } from '../../lib/api';
import { captureFrontendException } from '../../lib/telemetry';
import type { SaveSmartLinkPageInput, SmartLinkPageDetail, SmartLinkPageListItem } from '../../lib/types';

function toSaveInput(page: SmartLinkPageDetail): SaveSmartLinkPageInput {
  return {
    revision: page.revision,
    name: page.name,
    slug: page.slug,
    status: page.status,
    trackingProfileId: page.trackingProfileId || null,
    trafficMode: page.trafficMode || 'single',
    preserveQueryParams: page.preserveQueryParams !== false,
    appendAdpulseClickId: page.appendAdpulseClickId !== false,
    variants: page.variants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      status: variant.status,
      trafficWeight: variant.trafficWeight,
      content: variant.content,
      ctas: variant.ctas.map((cta) => ({
        id: cta.id,
        label: cta.label,
        type: cta.type,
        destinationUrl: cta.destinationUrl,
        trackingEnabled: cta.trackingEnabled,
        appendUtmParams: cta.appendUtmParams,
        openInNewTab: cta.openInNewTab,
      })),
    })),
  };
}

type PageInRail = Pick<SmartLinkPageListItem, 'id' | 'name' | 'slug' | 'status' | 'visitCount'>;

type EditorEntry = {
  draft: SmartLinkPageDetail;
  saved: SmartLinkPageDetail;
  revision: number;
};

// The workspace boundary is the key on WorkspaceSmartLinkPages. Drafts are
// kept by page ID while navigating within that workspace or refreshing auth.
export function useSmartLinkPageEditor(token: string, workspaceId: string, readOnly: boolean) {
  const [pages, setPages] = useState<PageInRail[] | null>(null);
  const [selected, setSelected] = useState<{ id: string | null }>({ id: null });
  const selectedPageId = selected.id;
  const [entries, setEntries] = useState<Record<string, EditorEntry>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<{ pageId: string; message: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const mounted = useRef(false);
  const selection = useRef(selected);
  const pending = useRef(false);
  const entry = selectedPageId ? entries[selectedPageId] : undefined;
  const pageDetail = entry?.draft;
  const dirty = Boolean(entry && entry.draft !== entry.saved
    && JSON.stringify(toSaveInput(entry.draft)) !== JSON.stringify(toSaveInput(entry.saved)));
  const publicUrl = entry?.saved.status === 'published' ? entry.saved.publicUrl : null;
  const loading = pages === null && !error;
  const selectedDetailError = detailError?.pageId === selectedPageId ? detailError?.message : null;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function setSelectedPageId(id: string | null) {
    if (selection.current.id === id) return;
    selection.current = { id };
    setActionError(null);
    setDetailError(null);
    setSelected(selection.current);
  }

  useEffect(() => {
    if (pages !== null) return;
    let current = true;
    adPulseApi.listSmartLinkPages(token, workspaceId).then((nextPages) => {
      if (!current) return;
      setPages(nextPages);
      setError(null);
      setSelectedPageId(nextPages[0]?.id ?? null);
    }).catch((failure) => {
      if (!current) return;
      captureFrontendException(failure, { area: 'smart_link_pages_load' });
      setError(failure instanceof Error ? failure.message : 'Unable to load Smart Link Pages');
    });
    return () => { current = false; };
  }, [pages, token, workspaceId]);

  function storeDetail(detail: SmartLinkPageDetail) {
    setEntries((current) => ({
      ...current,
      [detail.id]: {
        draft: detail,
        saved: detail,
        revision: (current[detail.id]?.revision ?? -1) + 1,
      },
    }));
  }

  useEffect(() => {
    if (!selectedPageId || entry) return;
    let current = true;
    const origin = selected;
    adPulseApi.getSmartLinkPage(token, selectedPageId, workspaceId).then((detail) => {
      if (!current || selection.current !== origin) return;
      if (detail.id !== selectedPageId) throw new Error('The server returned a different Smart Page');
      storeDetail(detail);
      setDetailError(null);
    }).catch((failure) => {
      if (!current || selection.current !== origin) return;
      captureFrontendException(failure, { area: 'smart_link_page_detail_load', pageId: selectedPageId });
      setDetailError({
        pageId: selectedPageId,
        message: failure instanceof Error ? failure.message : 'Unable to load selected page',
      });
    });
    return () => { current = false; };
  }, [entry, selected, selectedPageId, token, workspaceId]);

  function updatePage(edit: (current: SmartLinkPageDetail) => SmartLinkPageDetail) {
    if (!pageDetail || selection.current.id !== pageDetail.id || pending.current || readOnly) return;
    const id = pageDetail.id;
    setEntries((current) => ({
      ...current,
      [id]: { ...current[id], draft: edit(current[id].draft) },
    }));
  }

  function discardChanges() {
    if (!entry || !pageDetail || selection.current.id !== pageDetail.id) return;
    const { id } = pageDetail;
    setEntries((current) => ({ ...current, [id]: { ...current[id], draft: current[id].saved } }));
    setActionError(null);
  }

  function updateRail(detail: SmartLinkPageDetail) {
    const { id, name, slug, status } = detail;
    setPages((current) => {
      const row = { id, name, slug, status, visitCount: current?.find((item) => item.id === id)?.visitCount ?? 0 };
      return current?.some((item) => item.id === id)
        ? current.map((item) => item.id === id ? row : item)
        : [row, ...(current ?? [])];
    });
  }

  async function runPageAction(
    action: (selectionUnchanged: () => boolean) => Promise<void>,
    context: { area: string; pageId?: string; templateId?: string },
    fallback: string,
  ) {
    if (!mounted.current || readOnly || pending.current || pages === null) return false;
    if (context.pageId && context.pageId !== selection.current.id) return false;
    const origin = selection.current;
    const selectionUnchanged = () => selection.current === origin;
    pending.current = true;
    setBusy(true);
    setActionError(null);
    try {
      await action(selectionUnchanged);
      return mounted.current;
    } catch (failure) {
      captureFrontendException(failure, context);
      if (mounted.current && selectionUnchanged()) {
        setActionError(failure instanceof Error ? failure.message : fallback);
      }
      return false;
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function handleCreatePage(templateId: string) {
    return runPageAction(async (selectionUnchanged) => {
      const created = await adPulseApi.createSmartLinkPage(token, { templateId }, workspaceId);
      if (!mounted.current) return;
      storeDetail(created);
      updateRail(created);
      if (selectionUnchanged()) setSelectedPageId(created.id);
    }, { area: 'smart_link_page_create', templateId }, 'Unable to create page');
  }

  function confirmStatusChange(entry: EditorEntry, status: SmartLinkPageDetail['status']) {
    const { name } = entry.draft;
    if (entry.saved.status !== status && status === 'archived') return window.confirm(archiveMessage(name));
    if (entry.saved.status === 'published' && status === 'draft') {
      return window.confirm(`Move “${name}” to draft? Its public landing page will go offline until you publish it again.`);
    }
    return true;
  }

  async function persistPage(draft: SmartLinkPageDetail, status = draft.status) {
    const saved = await adPulseApi.saveSmartLinkPage(token, draft.id, { ...toSaveInput(draft), status }, workspaceId);
    if (saved.id !== draft.id) throw new Error('The server returned a different Smart Page');
    if (mounted.current) {
      storeDetail(saved);
      updateRail(saved);
    }
    return saved;
  }

  async function saveCurrentPage(nextStatus = pageDetail?.status) {
    if (!pageDetail || !entry || !nextStatus || readOnly || pending.current || selection.current.id !== pageDetail.id) return false;
    if (!confirmStatusChange(entry, nextStatus)) return false;
    const { id } = pageDetail;
    const origin = selection.current;
    const saved = await runPageAction(async () => {
      await persistPage(pageDetail, nextStatus);
    }, { area: 'smart_link_page_save', pageId: id }, 'Unable to save page');
    return saved && selection.current === origin;
  }

  async function handleDuplicatePage(choice?: 'save' | 'discard') {
    if (!entry || !pageDetail) return false;
    if (choice === 'save' && !confirmStatusChange(entry, pageDetail.status)) return false;
    const { id } = pageDetail;
    return runPageAction(async (selectionUnchanged) => {
      const source = choice === 'save' ? await persistPage(pageDetail) : entry.saved;
      if (!mounted.current || !selectionUnchanged()) return;
      const duplicated = await adPulseApi.duplicateSmartLinkPage(token, id, workspaceId, source.revision);
      if (!mounted.current) return;
      if (choice === 'discard' && selectionUnchanged()) discardChanges();
      storeDetail(duplicated);
      updateRail(duplicated);
      if (selectionUnchanged()) setSelectedPageId(duplicated.id);
    }, { area: 'smart_link_page_duplicate', pageId: id }, 'Unable to duplicate page');
  }

  async function handleArchivePage(choice?: 'save' | 'discard') {
    if (!entry || !pageDetail || readOnly || pending.current || selection.current.id !== pageDetail.id) return false;
    const { id, name } = pageDetail;
    if (!choice && !window.confirm(archiveMessage(name))) return false;

    return runPageAction(async (selectionUnchanged) => {
      // Saving and archiving can be one revision when keeping local edits.
      if (choice === 'save') {
        await persistPage(pageDetail, 'archived');
      } else {
        const { revision } = await adPulseApi.archiveSmartLinkPage(token, id, entry.saved.revision, workspaceId);
        if (!mounted.current) return;
        const archived = { ...entry.saved, revision, status: 'archived' as const, publicUrl: null };
        storeDetail(archived);
        updateRail(archived);
      }
      if (!mounted.current) return;
      const next = pages?.find((page) => page.id !== id && page.status !== 'archived');
      if (next && selectionUnchanged()) setSelectedPageId(next.id);
    }, { area: 'smart_link_page_archive', pageId: id }, 'Unable to archive page');
  }

  return {
    pages: pages ?? [], selectedPageId, setSelectedPageId, pageDetail, loading,
    detailLoading: Boolean(selectedPageId && !pageDetail && !selectedDetailError),
    busy, dirty, publicUrl, discardChanges, error, actionError: selectedDetailError || actionError, revision: entry?.revision ?? 0,
    updatePage, handleCreatePage, saveCurrentPage, handleDuplicatePage, handleArchivePage,
  };
}

function archiveMessage(name: string) {
  return `Archive “${name}”? If it is published, its public landing page will go offline until you publish it again.`;
}
