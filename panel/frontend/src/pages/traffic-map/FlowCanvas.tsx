import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

import { rateSum } from './topology';
import type { Rate } from './topology';

export const HUB_ID = 'hub';

export interface FlowEdge {
  id: string;
  side: 'in' | 'out';
  rate: Rate;
  tunneled: boolean;
}

interface FlowCanvasProps {
  boardRef: RefObject<HTMLDivElement | null>;
  edges: FlowEdge[];
  highlight: string | null;
  paused: boolean;
  colors: { in: string; out: string; idle: string };
}

interface Point {
  x: number;
  y: number;
}

interface Curve {
  from: Point;
  to: Point;
  length: number;
}

interface Phase {
  up: number;
  down: number;
  level: number;
}

const TRAIL_DOTS = 14;

// offset* ignores transforms, so cards still sliding in are measured where they will land.
function boxWithin(el: HTMLElement, board: HTMLElement) {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = el;
  while (node && node !== board) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return { left: x, right: x + el.offsetWidth, middle: y + el.offsetHeight / 2 };
}

function measure(board: HTMLElement, edges: FlowEdge[]): Map<string, Curve> {
  const boxes = new Map<string, ReturnType<typeof boxWithin>>();
  for (const el of board.querySelectorAll<HTMLElement>('[data-flow]')) {
    boxes.set(el.dataset.flow ?? '', boxWithin(el, board));
  }
  const curves = new Map<string, Curve>();
  const hub = boxes.get(HUB_ID);
  if (!hub) return curves;
  for (const edge of edges) {
    const box = boxes.get(edge.id);
    if (!box) continue;
    const incoming = edge.side === 'in';
    const from = incoming ? { x: box.right, y: box.middle } : { x: hub.right, y: hub.middle };
    const to = incoming ? { x: hub.left, y: hub.middle } : { x: box.left, y: box.middle };
    curves.set(edge.id, { from, to, length: Math.hypot(to.x - from.x, to.y - from.y) || 1 });
  }
  return curves;
}

function pointAt({ from, to }: Curve, t: number): Point {
  const mid = (from.x + to.x) / 2;
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return { x: a * from.x + (b + c) * mid + d * to.x, y: (a + b) * from.y + (c + d) * to.y };
}

// Log scale: a 1 KB/s trickle stays visible next to a 100 MB/s tunnel.
const levelOf = (bytesPerSecond: number) => Math.min(6, Math.log10(1 + bytesPerSecond / 1024));

export default function FlowCanvas({
  boardRef,
  edges,
  highlight,
  paused,
  colors,
}: FlowCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Survives each 5s update, so dots glide on instead of jumping back to the start.
  const phasesRef = useRef(new Map<string, Phase>());

  useEffect(() => {
    const board = boardRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!board || !canvas || !ctx) return;

    const phases = phasesRef.current;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const moving = !paused && !reduced;
    const ids = new Set(edges.map((edge) => edge.id));
    for (const id of phases.keys()) if (!ids.has(id)) phases.delete(id);

    let curves = new Map<string, Curve>();
    let frame = 0;
    let last = 0;

    const dot = (p: Point, radius: number, alpha: number) => {
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();
    };

    const drawComet = (
      curve: Curve,
      head: number,
      backwards: boolean,
      level: number,
      alpha: number,
    ) => {
      const step = 4 / curve.length;
      const size = 1.2 + level * 0.32;
      for (let i = TRAIL_DOTS; i >= 0; i--) {
        const at = head - i * step;
        if (at < 0) continue;
        const p = pointAt(curve, backwards ? 1 - at : at);
        const fade = 1 - i / (TRAIL_DOTS + 1);
        if (i === 0) dot(p, size * 3.4, alpha * 0.22);
        dot(p, size * (0.45 + 0.55 * fade), alpha * fade * fade);
      }
    };

    const drawFlow = (
      curve: Curve,
      phase: Phase,
      key: 'up' | 'down',
      rate: number,
      seconds: number,
      alpha: number,
    ) => {
      if (rate <= 0) return;
      const level = levelOf(rate);
      if (moving) {
        phase[key] = (phase[key] + (seconds * (45 + level * 32)) / curve.length) % 1;
      }
      const count = Math.max(1, Math.min(4, Math.round((curve.length / 150) * (0.6 + level / 4))));
      for (let i = 0; i < count; i++) {
        drawComet(curve, (phase[key] + i / count) % 1, key === 'down', level, alpha);
      }
    };

    const drawEdge = (edge: FlowEdge, curve: Curve, seconds: number): boolean => {
      let phase = phases.get(edge.id);
      if (!phase) {
        phase = { up: Math.random(), down: Math.random(), level: 0 };
        phases.set(edge.id, phase);
      }
      const total = edge.tunneled ? rateSum(edge.rate) : 0;
      const target = levelOf(total);
      const ease = moving ? Math.min(1, seconds * 5) : 1;
      phase.level += (target - phase.level) * ease;

      const alpha = highlight != null && highlight !== edge.id ? 0.18 : 1;
      const { from, to } = curve;
      const mid = (from.x + to.x) / 2;
      const path = new Path2D();
      path.moveTo(from.x, from.y);
      path.bezierCurveTo(mid, from.y, mid, to.y, to.x, to.y);

      ctx.setLineDash(edge.tunneled ? [] : [3, 7]);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = colors.idle;
      ctx.lineWidth = 1.25;
      ctx.stroke(path);
      ctx.setLineDash([]);

      const color = colors[edge.side];
      if (phase.level > 0.02) {
        const gradient = ctx.createLinearGradient(from.x, 0, to.x, 0);
        gradient.addColorStop(edge.side === 'in' ? 0 : 1, color);
        gradient.addColorStop(edge.side === 'in' ? 1 : 0, `${color}55`);
        ctx.strokeStyle = gradient;
        ctx.globalAlpha = alpha * 0.14;
        ctx.lineWidth = 5 + phase.level * 2;
        ctx.stroke(path);
        ctx.globalAlpha = alpha * Math.min(1, phase.level) * 0.75;
        ctx.lineWidth = 1 + phase.level * 0.45;
        ctx.stroke(path);
      }
      if (total > 0) {
        ctx.fillStyle = color;
        drawFlow(curve, phase, 'up', edge.rate.up, seconds, alpha);
        drawFlow(curve, phase, 'down', edge.rate.down, seconds, alpha);
      }
      return total > 0 || Math.abs(target - phase.level) > 0.02;
    };

    const draw = (now: number) => {
      const seconds = last ? Math.min(0.1, Math.max(0, now - last) / 1000) : 0;
      last = now;
      let busy = false;
      ctx.clearRect(0, 0, board.clientWidth, board.clientHeight);
      for (const edge of edges) {
        const curve = curves.get(edge.id);
        if (curve && drawEdge(edge, curve, seconds)) busy = true;
      }
      // With nothing flowing the loop stops; the next traffic event starts it again.
      frame = moving && busy ? requestAnimationFrame(draw) : 0;
    };

    const layout = () => {
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(board.clientWidth * ratio);
      canvas.height = Math.round(board.clientHeight * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      curves = measure(board, edges);
      cancelAnimationFrame(frame);
      draw(performance.now());
    };

    const observer = new ResizeObserver(layout);
    observer.observe(board);
    layout();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [boardRef, edges, highlight, paused, colors]);

  return <canvas ref={canvasRef} className="tm-canvas" aria-hidden />;
}
