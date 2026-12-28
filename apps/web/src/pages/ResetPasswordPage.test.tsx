import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ResetPasswordPage } from './ResetPasswordPage';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });

  return { promise, resolve, reject };
}

const { authApiMock, captureFrontendExceptionMock } = vi.hoisted(() => ({
  authApiMock: {
    confirmPasswordReset: vi.fn(),
  },
  captureFrontendExceptionMock: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  authApi: authApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  captureFrontendException: captureFrontendExceptionMock,
}));

describe('ResetPasswordPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authApiMock.confirmPasswordReset.mockResolvedValue({ message: 'Password updated.' });
  });

  it('rejects mismatched passwords before calling the API', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/auth/reset-password/uid/token']}>
        <Routes>
          <Route element={<ResetPasswordPage />} path="/auth/reset-password/:uidb64/:token" />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('New password')).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByLabelText('Confirm password')).toHaveAttribute('autocomplete', 'new-password');

    await user.type(screen.getByLabelText('New password'), 'password123');
    await user.type(screen.getByLabelText('Confirm password'), 'password456');
    await user.click(screen.getByRole('button', { name: 'Reset password' }));

    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
    expect(authApiMock.confirmPasswordReset).not.toHaveBeenCalled();
  });

  it('submits a valid reset link, shows the pending state, and renders the success message', async () => {
    const user = userEvent.setup();
    const deferredReset = createDeferred<{ message: string }>();

    authApiMock.confirmPasswordReset.mockReturnValueOnce(deferredReset.promise);

    render(
      <MemoryRouter initialEntries={['/auth/reset-password/uid/token']}>
        <Routes>
          <Route element={<ResetPasswordPage />} path="/auth/reset-password/:uidb64/:token" />
        </Routes>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('New password'), 'password123');
    await user.type(screen.getByLabelText('Confirm password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Reset password' }));

    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled();
    expect(authApiMock.confirmPasswordReset).toHaveBeenCalledWith('uid', 'token', 'password123');

    deferredReset.resolve({ message: 'Password updated.' });

    expect(await screen.findByText('Password updated.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reset password' })).toBeEnabled());
  });

  it('rejects reset submissions when the route is missing part of the reset token', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/auth/reset-password/uid-only']}>
        <Routes>
          <Route element={<ResetPasswordPage />} path="/auth/reset-password/:uidb64" />
        </Routes>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('New password'), 'password123');
    await user.type(screen.getByLabelText('Confirm password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Reset password' }));

    expect(await screen.findByText('Invalid reset link')).toBeInTheDocument();
    expect(authApiMock.confirmPasswordReset).not.toHaveBeenCalled();
  });

  it('shows the API error and reports it to telemetry when reset confirmation fails', async () => {
    const user = userEvent.setup();

    authApiMock.confirmPasswordReset.mockRejectedValueOnce(new Error('Reset link expired'));

    render(
      <MemoryRouter initialEntries={['/auth/reset-password/uid/token']}>
        <Routes>
          <Route element={<ResetPasswordPage />} path="/auth/reset-password/:uidb64/:token" />
        </Routes>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('New password'), 'password123');
    await user.type(screen.getByLabelText('Confirm password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Reset password' }));

    expect(await screen.findByText('Reset link expired')).toBeInTheDocument();
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(expect.any(Error), { area: 'auth_reset_password' });
  });
});
