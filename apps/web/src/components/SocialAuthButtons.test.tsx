import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SocialAuthButtons } from './SocialAuthButtons';

const GOOGLE_SCRIPT_ID = 'google-identity-services-sdk';
const APPLE_SCRIPT_ID = 'apple-sign-in-sdk';

function loadScript(scriptId: string) {
  const script = document.getElementById(scriptId);
  expect(script).toBeInTheDocument();
  fireEvent.load(script as HTMLScriptElement);
}

describe('SocialAuthButtons', () => {
  beforeAll(() => {
    document.getElementById(GOOGLE_SCRIPT_ID)?.remove();
    document.getElementById(APPLE_SCRIPT_ID)?.remove();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    delete window.google;
    delete window.AppleID;
  });

  it('does not render provider controls when social auth is not configured', () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    vi.stubEnv('VITE_APPLE_CLIENT_ID', '');

    const { container } = render(
      <SocialAuthButtons action="signin" onAuthenticate={vi.fn()} onError={vi.fn()} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('returns Google credentials from the Google Identity Services callback', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'google-client-id');
    const initialize = vi.fn();
    const renderButton = vi.fn();
    const onAuthenticate = vi.fn();
    const onError = vi.fn();
    window.google = {
      accounts: {
        id: {
          initialize,
          renderButton,
        },
      },
    };

    render(<SocialAuthButtons action="signin" onAuthenticate={onAuthenticate} onError={onError} />);
    loadScript(GOOGLE_SCRIPT_ID);

    await waitFor(() => expect(renderButton).toHaveBeenCalled());

    const callback = initialize.mock.calls[0][0].callback as (response: { credential?: string }) => void;
    callback({ credential: 'google-id-token' });

    expect(onAuthenticate).toHaveBeenCalledWith({ provider: 'google', authToken: 'google-id-token' });
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports a Google provider error when no credential is returned', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'google-client-id');
    const initialize = vi.fn();
    window.google = {
      accounts: {
        id: {
          initialize,
          renderButton: vi.fn(),
        },
      },
    };
    const onError = vi.fn();

    render(<SocialAuthButtons action="signin" onAuthenticate={vi.fn()} onError={onError} />);
    loadScript(GOOGLE_SCRIPT_ID);

    await waitFor(() => expect(initialize).toHaveBeenCalled());

    const callback = initialize.mock.calls[0][0].callback as (response: { credential?: string }) => void;
    callback({});

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Google sign-in did not return a token' }));
  });

  it('returns Apple credentials and first-sign-in name when Apple auth succeeds', async () => {
    vi.stubEnv('VITE_APPLE_CLIENT_ID', 'apple-client-id');
    vi.stubEnv('VITE_APPLE_REDIRECT_URI', 'https://app.example.com/apple/callback');
    const user = userEvent.setup();
    const onAuthenticate = vi.fn();
    const init = vi.fn();
    const signIn = vi.fn().mockResolvedValue({
      authorization: { id_token: 'apple-id-token' },
      user: { name: { firstName: 'Ada', lastName: 'Lovelace' } },
    });
    window.AppleID = {
      auth: {
        init,
        signIn,
      },
    };

    render(<SocialAuthButtons action="signup" onAuthenticate={onAuthenticate} onError={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Sign up with Apple' }));
    loadScript(APPLE_SCRIPT_ID);

    await waitFor(() => expect(onAuthenticate).toHaveBeenCalledWith({
      provider: 'apple',
      authToken: 'apple-id-token',
      name: 'Ada Lovelace',
    }));
    expect(init).toHaveBeenCalledWith({
      clientId: 'apple-client-id',
      scope: 'name email',
      redirectURI: 'https://app.example.com/apple/callback',
      usePopup: true,
    });
  });

  it('reports an Apple provider error when no ID token is returned', async () => {
    vi.stubEnv('VITE_APPLE_CLIENT_ID', 'apple-client-id');
    const user = userEvent.setup();
    const onError = vi.fn();
    window.AppleID = {
      auth: {
        init: vi.fn(),
        signIn: vi.fn().mockResolvedValue({ authorization: {} }),
      },
    };

    render(<SocialAuthButtons action="signin" onAuthenticate={vi.fn()} onError={onError} />);
    await user.click(screen.getByRole('button', { name: 'Sign in with Apple' }));
    loadScript(APPLE_SCRIPT_ID);

    await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Apple sign-in did not return a token',
    })));
  });
});
