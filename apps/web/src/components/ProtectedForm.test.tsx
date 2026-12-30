import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as webExtensionModule from '../webExtension';
import { StripePaymentsPanel } from './integrations/StripePaymentsPanel';
import { ProtectedForm } from './ProtectedForm';

afterEach(() => { vi.restoreAllMocks(); });

function useReplacement() {
  vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
    ...webExtensionModule.communityExtension, ProtectedForm: ({ form }) => <p>Not here: {form}</p>,
  });
}

it('shows the form itself without an edition that replaces it', () => {
  render(<ProtectedForm form="delete_account"><p>The form</p></ProtectedForm>);
  expect(screen.getByText('The form')).toBeInTheDocument();
});

it('shows only the replacement of an edition', () => {
  useReplacement();
  render(<ProtectedForm form="delete_account"><p>The form</p></ProtectedForm>);
  expect(screen.getByText('Not here: delete_account')).toBeInTheDocument();
  expect(screen.queryByText('The form')).not.toBeInTheDocument();
});

it('leaves no field for a secret in a panel whose form is replaced', () => {
  useReplacement();
  const props = { status: null, isFocused: true, isWorking: false, onConnect: vi.fn(), onDisconnect: vi.fn(), onSync: vi.fn() };
  const { container } = render(<StripePaymentsPanel {...props} />);
  expect(screen.getByText('Not here: stripe')).toBeInTheDocument();
  expect(container.querySelector('input')).toBeNull();
});
