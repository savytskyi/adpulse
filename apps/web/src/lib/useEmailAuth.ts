import { useEffect, useState } from 'react';
import { authApi } from './api';

export function useEmailAuth() {
  const enabledInBuild = import.meta.env.VITE_ADPULSE_EMAIL_AUTH_ENABLED === 'true';
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabledInBuild) return;
    let active = true;
    authApi.capabilities().then(
      ({ emailAuth }) => { if (active) setAvailable(emailAuth === true); },
      () => { if (active) setAvailable(false); },
    );
    return () => { active = false; };
  }, [enabledInBuild]);
  return enabledInBuild ? available : false;
}
