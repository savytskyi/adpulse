import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createRootMock, renderMock, captureAttributionFromBrowserMock, initTelemetryMock } = vi.hoisted(() => ({
  createRootMock: vi.fn(),
  renderMock: vi.fn(),
  captureAttributionFromBrowserMock: vi.fn(),
  initTelemetryMock: vi.fn(),
}));

vi.mock('react-dom/client', () => ({
  default: {
    createRoot: createRootMock,
  },
  createRoot: createRootMock,
}));

vi.mock('./App', () => ({
  default: () => <div>App shell</div>,
}));

vi.mock('./lib/attribution', () => ({
  captureAttributionFromBrowser: captureAttributionFromBrowserMock,
}));

vi.mock('./lib/telemetry', () => ({
  initTelemetry: initTelemetryMock,
}));

describe('main entrypoint', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
    createRootMock.mockReset();
    renderMock.mockReset();
    captureAttributionFromBrowserMock.mockReset();
    initTelemetryMock.mockReset();
    createRootMock.mockReturnValue({ render: renderMock });
  });

  it('boots the community app without storing how a visitor arrived', async () => {
    vi.resetModules();

    await import('./main');

    expect(captureAttributionFromBrowserMock).not.toHaveBeenCalled();
    expect(initTelemetryMock).toHaveBeenCalledTimes(1);
    expect(createRootMock).toHaveBeenCalledWith(document.getElementById('root'));
    expect(renderMock).toHaveBeenCalledTimes(1);
  });

  it('accepts one extension, which can turn signup attribution on', async () => {
    vi.resetModules();
    const { renderAdPulse } = await import('./renderAdPulse');
    const { communityExtension, installWebExtension, webExtension } = await import('./webExtension');
    const extension = { ...communityExtension, capturesSignupAttribution: true };

    renderAdPulse(extension);

    expect(webExtension()).toBe(extension);
    expect(captureAttributionFromBrowserMock).toHaveBeenCalledTimes(1);
    expect(() => installWebExtension(communityExtension)).toThrow('already chosen');
  });
});
