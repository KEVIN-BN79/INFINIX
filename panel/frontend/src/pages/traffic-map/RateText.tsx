import { useEffect, useRef } from 'react';
import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';

import { SizeFormatter } from '@/utils';

import type { Rate } from './topology';

const TWEEN_MS = 700;

// Writes the text node directly: a React render per frame per card would be wasted work.
function Speed({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const start = shown.current;
    const write = (next: number) => {
      shown.current = next;
      el.textContent = SizeFormatter.speedFormat(next);
    };
    if (start === value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      write(value);
      return;
    }
    const began = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - began) / TWEEN_MS));
      write(t === 1 ? value : start + (value - start) * (1 - (1 - t) ** 3));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    let frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return <span ref={ref} />;
}

export default function RateText({ rate }: { rate: Rate }) {
  return (
    <span className="tm-rate" dir="ltr">
      <span>
        <ArrowUpOutlined aria-hidden /> <Speed value={rate.up} />
      </span>
      <span>
        <ArrowDownOutlined aria-hidden /> <Speed value={rate.down} />
      </span>
    </span>
  );
}
