import type { ReactNode } from 'react';
import { Direction } from 'radix-ui';

// Not in AntdRootConfig: the public subscription page shares that root and must not load Radix.
export function DirectionRoot({ children }: { children: ReactNode }) {
  const dir = document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr';
  return <Direction.Provider dir={dir}>{children}</Direction.Provider>;
}
