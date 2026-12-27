import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AccountMultiSelect } from './AccountMultiSelect';

describe('AccountMultiSelect', () => {
  it('shows loading and empty trigger labels when there are no options', () => {
    const { rerender } = render(
      <AccountMultiSelect
        disabled
        label="Accounts"
        onChange={() => undefined}
        options={[]}
        selectedIds={[]}
      />,
    );

    expect(screen.getByRole('button', { name: 'Accounts: Loading accounts...' })).toBeDisabled();

    rerender(
      <AccountMultiSelect
        label="Accounts"
        onChange={() => undefined}
        options={[]}
        selectedIds={[]}
      />,
    );

    expect(screen.getByRole('button', { name: 'Accounts: No accounts available' })).toBeEnabled();
  });

  it('supports a custom empty-state trigger label', () => {
    render(
      <AccountMultiSelect
        emptyLabel="Full reporting scope"
        label="Accounts"
        onChange={() => undefined}
        options={[{ id: 'account-1', label: 'Growth', platform: 'meta' }]}
        selectedIds={[]}
      />,
    );

    expect(screen.getByRole('button', { name: 'Accounts: Full reporting scope' })).toBeInTheDocument();
  });

  it('can render an empty selection as all selected', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <AccountMultiSelect
        emptyLabel="All accounts"
        emptySelectionMode="all"
        label="Accounts"
        onChange={onChange}
        options={[
          { id: 'account-1', label: 'Prospecting', platform: 'meta' },
          { id: 'account-2', label: 'Search', platform: 'google' },
        ]}
        selectedIds={[]}
      />,
    );

    expect(screen.getByRole('button', { name: 'Accounts: All accounts' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Accounts: All accounts' }));

    expect(screen.getAllByText('1/1 selected')).toHaveLength(2);
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(screen.getByRole('checkbox', { name: /Prospecting/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Search/ })).toBeChecked();

    await user.click(screen.getByRole('checkbox', { name: /Search/ }));

    expect(onChange).toHaveBeenLastCalledWith(['account-1']);

    await user.click(screen.getByRole('button', { name: 'Select all' }));

    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('groups account options and updates selection state', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const options = [
      { id: 'account-2', label: 'Search', platform: 'google' as const, description: '2 campaigns selected' },
      { id: 'account-3', label: 'Brand', platform: 'meta' as const },
      { id: 'account-1', label: 'Prospecting', platform: 'meta' as const, description: 'Primary growth account' },
    ];

    const { rerender } = render(
      <AccountMultiSelect
        label="Accounts"
        onChange={onChange}
        options={options}
        selectedIds={[]}
      />,
    );

    expect(screen.getByRole('button', { name: 'Accounts: No accounts selected' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Accounts: No accounts selected' }));

    const groupLabels = Array.from(document.querySelectorAll('.campaign-multi-select__group-header strong')).map((element) => element.textContent);
    expect(groupLabels).toEqual(['Google', 'Meta']);
    expect(screen.getByText('0/1 selected')).toBeInTheDocument();
    expect(screen.getByText('0/2 selected')).toBeInTheDocument();
    expect(screen.getByText('2 campaigns selected')).toBeInTheDocument();
    expect(screen.getByText('Primary growth account')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Search/ })).not.toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Select all' }));
    expect(onChange).toHaveBeenLastCalledWith(['account-2', 'account-3', 'account-1']);

    rerender(
      <AccountMultiSelect
        label="Accounts"
        onChange={onChange}
        options={options}
        selectedIds={['account-2', 'account-3', 'account-1']}
      />,
    );

    expect(screen.getByRole('button', { name: 'Accounts: All accounts' })).toBeInTheDocument();
    expect(screen.getByText('1/1 selected')).toBeInTheDocument();
    expect(screen.getByText('2/2 selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenLastCalledWith([]);

    rerender(
      <AccountMultiSelect
        label="Accounts"
        onChange={onChange}
        options={options}
        selectedIds={['account-2']}
      />,
    );

    expect(screen.getByRole('button', { name: 'Accounts: 1 account selected' })).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Brand/ }));
    expect(onChange).toHaveBeenLastCalledWith(['account-2', 'account-3']);

    await user.click(screen.getByRole('checkbox', { name: /Search/ }));
    expect(onChange).toHaveBeenLastCalledWith([]);

    const popover = document.querySelector('.account-multi-select__popover');
    expect(popover).not.toBeNull();

    fireEvent.pointerDown(popover!);
    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole('button', { name: 'Select all' })).not.toBeInTheDocument();
  });
});
