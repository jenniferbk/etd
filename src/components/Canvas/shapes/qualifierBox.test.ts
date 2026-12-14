import { describe, expect, it } from 'vitest';
import type { Connection, DiagramElement } from '../../../types';
import { markBox } from './qualifierBox';

const el = (id: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
  ({ id, type: 'argument', argumentType: 'claim', contributor: 'student', label: id, content: '',
    position: { x, y }, size: { width: 100, height: 60 }, ...extra }) as unknown as DiagramElement;

describe('markBox', () => {
  it('is the element box for ordinary elements', () => {
    expect(markBox(el('A', 10, 20), [], [])).toEqual({ x: 10, y: 20, width: 100, height: 60 });
  });

  it('is the small box drawn on the arrow for an attached qualifier', () => {
    const D = el('D', 0, 0);
    const C = el('C', 400, 0);
    const conn = { id: 'k', from: 'D', to: 'C', type: 'data' } as unknown as Connection;
    const Q = el('Q', 900, 900, { argumentType: 'qualifier', content: 'probably', attachedTo: { connectionId: 'k', position: 0.5 } });
    const box = markBox(Q, [D, C, Q], [conn])!;
    expect(box.height).toBe(24);
    expect(box.width).toBe(Math.max(40, 'probably'.length * 7 + 16));
    // Centered on the arrow between D and C, nowhere near Q's stored position.
    expect(box.x + box.width / 2).toBeGreaterThan(100);
    expect(box.x + box.width / 2).toBeLessThan(400);
    expect(box.y).toBeLessThan(100);
  });
});
