import { useTranslation } from 'react-i18next';
import { Columns3 } from 'lucide-react';

import { Button } from '@/components/shadcn/button';
import { Checkbox } from '@/components/shadcn/controls';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/shadcn/overlay';
import type { ClientColumnOption, HideableClientColumn } from './columnVisibility';

interface ClientColumnPickerProps {
  options: ClientColumnOption[];
  hidden: HideableClientColumn[];
  onChange: (hidden: HideableClientColumn[]) => void;
}

export default function ClientColumnPicker({ options, hidden, onChange }: ClientColumnPickerProps) {
  const { t } = useTranslation();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">
          <Columns3 aria-hidden />
          {t('pages.clients.columns')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {options.map((o) => {
          const shown = !hidden.includes(o.key);
          return (
            <DropdownMenuCheckboxItem
              key={o.key}
              checked={shown}
              // Ticking a column must not close the menu; only the trigger or an outside click does.
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(on) =>
                onChange(on ? hidden.filter((k) => k !== o.key) : [...hidden, o.key])
              }
            >
              <Checkbox
                aria-hidden
                tabIndex={-1}
                checked={shown}
                className="tw:pointer-events-none"
              />
              {o.label}
            </DropdownMenuCheckboxItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
