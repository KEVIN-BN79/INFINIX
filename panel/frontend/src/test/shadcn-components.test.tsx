import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DataTable, Pager } from '@/components/shadcn/data-table';
import { Confirm } from '@/components/shadcn/overlay';

const COLUMNS = [{ key: 'name', title: 'Name', render: (row: { name: string }) => row.name }];

describe('DataTable selection', () => {
  const rows = [{ name: 'a' }, { name: 'b' }];

  it('selects the page without dropping rows chosen on other pages', () => {
    const onChange = vi.fn();
    render(
      <DataTable
        columns={COLUMNS}
        rows={rows}
        rowKey={(r) => r.name}
        selected={['z', 'a']}
        onSelectedChange={onChange}
      />,
    );
    const all = screen.getByRole('checkbox', { name: 'Select all' });
    expect(all.getAttribute('data-state')).toBe('indeterminate');
    fireEvent.click(all);
    expect(onChange).toHaveBeenLastCalledWith(['z', 'a', 'b']);
    fireEvent.click(screen.getByRole('checkbox', { name: 'a' }));
    expect(onChange).toHaveBeenLastCalledWith(['z']);
  });
});

describe('Pager', () => {
  const setup = (page: number, total: number) => {
    const onChange = vi.fn();
    render(<Pager page={page} pageSize={20} total={total} sizes={[20]} onChange={onChange} />);
    return onChange;
  };

  it('is hidden while everything fits on one page', () => {
    setup(1, 20);
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('stops at the last page', () => {
    const onChange = setup(2, 21);
    expect(screen.getByRole('button', { name: 'Next page' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(onChange).toHaveBeenCalledWith(1, 20);
  });
});

describe('Confirm', () => {
  const setup = () => {
    const onConfirm = vi.fn();
    render(
      <Confirm title="Delete?" confirmText="Yes" onConfirm={onConfirm}>
        {(ask) => <button onClick={ask}>open</button>}
      </Confirm>,
    );
    fireEvent.click(screen.getByText('open'));
    return onConfirm;
  };

  it('does nothing on cancel', () => {
    const onConfirm = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('runs once and closes on confirm', async () => {
    const onConfirm = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });
});
