import { useTranslation } from 'react-i18next';

import { Select } from '@/components/shadcn/controls';

export const OVERVIEW_RANGES = [2, 5, 30, 60, 360, 720] as const;
export type OverviewRange = (typeof OVERVIEW_RANGES)[number];

interface OverviewRangeSelectProps {
  value: OverviewRange;
  onChange: (value: OverviewRange) => void;
}

const OPTIONS = [
  { value: '2', label: '2m' },
  { value: '5', label: '5m' },
  { value: '30', label: '30m' },
  { value: '60', label: '1h' },
  { value: '360', label: '6h' },
  { value: '720', label: '12h' },
];

export default function OverviewRangeSelect({ value, onChange }: OverviewRangeSelectProps) {
  const { t } = useTranslation();

  return (
    <Select
      aria-label={t('pages.index.timeRange')}
      size="sm"
      className="tw:w-16"
      value={String(value)}
      options={OPTIONS}
      onValueChange={(next) => onChange(Number(next) as OverviewRange)}
    />
  );
}
