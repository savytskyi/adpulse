import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ForgotPasswordPage } from './ForgotPasswordPage';

const { authApiMock } = vi.hoisted(() => ({
  authApiMock: {
    requestPasswordReset: vi.fn(),
  },
}));

vi.mock('../lib/api', () => ({
  authApi: authApiMock,
}));

describe('ForgotPasswordPage', () => {
  it('requests a password reset and shows the success message', async () => {
    const user = userEvent.setup();
    authApiMock.requestPasswordReset.mockResolvedValue({ message: 'Password reset email has been sent' });

    render(
      <MemoryRouter>
        <ForgotPasswordPage />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'email');

    await user.type(screen.getByLabelText('Email'), 'ops@example.com');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));

    expect(await screen.findByText('Password reset email has been sent')).toBeInTheDocument();
  });
});
