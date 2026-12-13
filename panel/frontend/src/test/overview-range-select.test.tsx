import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import OverviewRangeSelect from '@/pages/index/OverviewRangeSelect';
import { renderWithProviders } from './test-utils';

it('shows the supported chart ranges and reports the selected bucket', () => {
  const onChange = vi.fn();
  renderWithProviders(<OverviewRangeSelect value={2} onChange={onChange} />);

  const trigger = screen.getByRole('combobox', { name: 'Time range' });
  expect(trigger.textContent).toBe('2m');
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const options = screen.getAllByRole('option');
  expect(options.map((o) => o.textContent)).toEqual(['2m', '5m', '30m', '1h', '6h', '12h']);
  fireEvent.click(options[5]);

  expect(onChange).toHaveBeenCalledWith(720);
});
