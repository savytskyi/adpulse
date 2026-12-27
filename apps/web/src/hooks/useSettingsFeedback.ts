import { useCallback, useEffect, useRef, useState } from 'react';
import { captureFrontendException } from '../lib/telemetry';

type SettingsAction = {
  /** Names the action in the error reports. */
  area: string;
  fallbackMessage: string;
  setBusy?: (isBusy: boolean) => void;
  action: () => Promise<void>;
};

/** The one message that all settings forms share, and the sequence in which each of them sends its request. */
export function useSettingsFeedback(initialMessage: string | null = null) {
  const [message, setMessage] = useState(initialMessage);
  const [error, setError] = useState<string | null>(null);
  const isMountedRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  /** False once the page shows another workspace, because each workspace has its own copy of the forms. */
  const isActive = useCallback(() => isMountedRef.current, []);

  const showMessage = useCallback((nextMessage: string) => {
    setError(null);
    setMessage(nextMessage);
  }, []);

  const showError = useCallback((nextError: string) => {
    setError(nextError);
    setMessage(null);
  }, []);

  const clear = useCallback(() => {
    setError(null);
    setMessage(null);
  }, []);

  async function run({ area, fallbackMessage, setBusy, action }: SettingsAction) {
    setBusy?.(true);
    clear();
    try {
      await action();
    } catch (actionError) {
      captureFrontendException(actionError, { area });
      setError(actionError instanceof Error ? actionError.message : fallbackMessage);
    } finally {
      setBusy?.(false);
    }
  }

  return { clear, error, isActive, message, run, showError, showMessage };
}

export type SettingsFeedback = ReturnType<typeof useSettingsFeedback>;
