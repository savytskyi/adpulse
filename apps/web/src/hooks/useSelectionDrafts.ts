import { useEffect, useMemo, useRef, useState } from 'react';

export type SelectionSaveResult = { saved: boolean; refreshed: boolean };

type SelectionDraft = {
  selectedIds: string[];
  /** The rows that changed since the last save. */
  pendingIds: string[];
  isSaving: boolean;
  /** Rises with each change, so that a save knows if a newer choice arrived meanwhile. */
  version: number;
};
type SelectionDrafts = Partial<Record<string, SelectionDraft>>;

const SAVE_DELAY_MS = 100;

function unique(ids: string[]) {
  return [...new Set(ids)];
}

function changedIds(before: string[], after: string[]) {
  return unique([...before, ...after]).filter((id) => before.includes(id) !== after.includes(id));
}

/**
 * Selections that show at once and save shortly after. Each platform has one save at a time; a change during a save is
 * sent when it ends. A draft hides the loaded selection until the saved one has been loaded, or the save has failed.
 */
export function useSelectionDrafts<Platform extends string>({ workspaceId, getSavedIds, save }: {
  workspaceId: string | null;
  getSavedIds: (platform: Platform) => string[];
  save: (platform: Platform, selectedIds: string[]) => Promise<SelectionSaveResult>;
}) {
  const [drafts, setDrafts] = useState<SelectionDrafts>({});
  // The saves run outside of rendering, so they read the newest drafts here.
  const draftsRef = useRef<SelectionDrafts>({});
  const timersRef = useRef(new Map<string, number>());

  function setDraft(platform: Platform, draft: SelectionDraft | undefined) {
    draftsRef.current = { ...draftsRef.current, [platform]: draft };
    setDrafts(draftsRef.current);
  }

  async function flush(platform: Platform) {
    const draft = draftsRef.current[platform];
    if (!draft || draft.isSaving) return;

    setDraft(platform, { ...draft, isSaving: true });
    const result = await save(platform, draft.selectedIds);

    const latest = draftsRef.current[platform];
    if (!latest) return;
    if (latest.version !== draft.version) {
      setDraft(platform, { ...latest, isSaving: false });
      void flush(platform);
      return;
    }
    setDraft(platform, !result.saved || result.refreshed ? undefined : { ...latest, pendingIds: [], isSaving: false });
  }

  function changeSelection(platform: Platform, nextIds: string[]) {
    const draft = draftsRef.current[platform];
    const selectedIds = unique(nextIds);
    setDraft(platform, {
      selectedIds,
      pendingIds: unique([...(draft?.pendingIds || []), ...changedIds(draft?.selectedIds || getSavedIds(platform), selectedIds)]),
      isSaving: Boolean(draft?.isSaving),
      version: (draft?.version || 0) + 1,
    });

    window.clearTimeout(timersRef.current.get(platform));
    timersRef.current.set(platform, window.setTimeout(() => void flush(platform), SAVE_DELAY_MS));
  }

  useEffect(() => {
    const timers = timersRef.current;
    draftsRef.current = {};
    setDrafts({});
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [workspaceId]);

  const pendingIdsByPlatform = useMemo(
    () => Object.fromEntries(Object.entries(drafts).flatMap(([platform, draft]) => (draft ? [[platform, draft.pendingIds]] : []))),
    [drafts],
  );

  return { changeSelection, drafts, pendingIdsByPlatform };
}
