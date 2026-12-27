import {
  getVisibleAdPulseConnectionStatus,
  isUsableAdPulseConnectionStatus,
} from '../../../modules/adPulse/adAccounts/runtimePolicy';

describe('runtimePolicy', () => {
  it('treats only connected statuses as usable', () => {
    expect(isUsableAdPulseConnectionStatus('CONNECTED')).toBe(true);
    expect(isUsableAdPulseConnectionStatus('RECONNECT_REQUIRED')).toBe(false);
  });

  it('treats disconnected statuses as unusable', () => {
    expect(isUsableAdPulseConnectionStatus('DISCONNECTED')).toBe(false);
  });

  it('returns visible statuses unchanged', () => {
    expect(getVisibleAdPulseConnectionStatus('CONNECTED')).toBe('CONNECTED');
    expect(getVisibleAdPulseConnectionStatus('RECONNECT_REQUIRED')).toBe('RECONNECT_REQUIRED');
    expect(getVisibleAdPulseConnectionStatus('DISCONNECTED')).toBe('DISCONNECTED');
  });
});
