import { describe, expect, it } from 'vitest';
import { computeHalos } from './halos';
import type { ArgumentElement, DiagramElement, SupportElement } from '../../types';

const arg = (id: string, x: number, y: number): ArgumentElement => ({
  id, type: 'argument', argumentType: 'claim', contributor: 'student', label: 'Claim', content: '',
  position: { x, y }, size: { width: 100, height: 60 },
});
const sup = (id: string, x: number, y: number, associatedWith?: string): SupportElement => ({
  id, type: 'support', contributor: 'teacher', supportType: 'question', content: '',
  position: { x, y }, size: { width: 80, height: 40 }, ...(associatedWith ? { associatedWith } : {}),
});

describe('computeHalos', () => {
  // A at (0,0) with s1 overlapping it; B far away with s2 overlapping it.
  const elements: DiagramElement[] = [arg('A', 0, 0), sup('s1', 90, 10), arg('B', 1000, 0), sup('s2', 1090, 10)];

  it('selecting an argument halos its cluster', () => {
    const halos = computeHalos(elements, ['A'], null, null, false);
    expect([...halos.keys()]).toEqual(['A']);
    expect(halos.get('A')!.cluster.supports.map((s) => s.id)).toEqual(['s1']);
    expect(halos.get('A')!.mode).toBe('select');
  });

  it('selecting a support halos every argument whose cluster holds it', () => {
    expect([...computeHalos(elements, ['s2'], null, null, false).keys()]).toEqual(['B']);
  });

  it('a support linked to an argument halos that argument', () => {
    const linked = [...elements, sup('s3', 500, 500, 'A')];
    expect([...computeHalos(linked, ['s3'], null, null, false).keys()]).toEqual(['A']);
  });

  it('nothing selected, nothing dragged: no halos', () => {
    expect(computeHalos(elements, [], null, null, false).size).toBe(0);
  });

  it('select-all on a 600-element diagram is fast', () => {
    const big: DiagramElement[] = [];
    for (let i = 0; i < 200; i++) {
      big.push(arg(`a${i}`, i * 300, 0), sup(`s${i}a`, i * 300 + 90, 10), sup(`s${i}b`, i * 300 + 160, 30));
    }
    const t0 = performance.now();
    const halos = computeHalos(big, big.map((e) => e.id), null, null, false);
    const ms = performance.now() - t0;
    expect(halos.size).toBe(200);
    // Recomputing every argument's cluster once per selected support took ~1 s here.
    expect(ms).toBeLessThan(250);
  });
});
