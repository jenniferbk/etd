import { describe, it, expect, vi } from 'vitest';
import type { Codebook, CodebookCategory, CodebookKind } from './types';
import type { StyleConfig, Subtype } from '../types/styleConfig';
import { createMirrorSync, type MirrorSyncDeps } from './mirrorSync';

const kind = (o: Partial<CodebookKind> & { id: string }): CodebookKind => ({
  label: o.id, category: 'cat', categoryId: 'cat-id', type: 'question', status: 'active', position: 0, ...o,
});
const CATEGORIES: CodebookCategory[] = [{ id: 'cat-id', label: 'cat', type: 'question', status: 'active', position: 0 }];
const cb = (kinds: CodebookKind[]): Codebook => ({ groupId: 1, kinds, categories: CATEGORIES });
// styleConfig as already mirrored from CATEGORIES. Kinds listed with category
// 'cat' are mirrored ones, so they are the category's kind ids.
const sc = (question: Subtype[] = [], other: Subtype[] = []): StyleConfig => {
  const kindIds = question.filter((s) => s.category === 'cat').map((s) => s.id);
  return {
    argumentTypes: {}, supportTypes: {}, subtypes: { question, other, action: [] },
    categories: [{ id: 'cat-id', label: 'cat', type: 'question', ...(kindIds.length ? { kindIds } : {}) }],
  } as unknown as StyleConfig;
};
const flush = () => new Promise((r) => setTimeout(r, 0));

/** One simulated client: its own codebook copy and styleConfig. */
function client(initial: Codebook, styleConfig: StyleConfig, over: Partial<MirrorSyncDeps> = {}) {
  const state = { cb: initial as Codebook | undefined, sc: styleConfig, writes: 0, active: true };
  const deps: MirrorSyncDeps = {
    isActive: () => state.active,
    getCodebook: () => state.cb,
    getStyleConfig: () => state.sc,
    write: (next) => { state.sc = next; state.writes += 1; },
    refresh: vi.fn(async () => {}),
    ensure: vi.fn(async () => {}),
    ...over,
  };
  return { state, deps, sync: createMirrorSync(deps) };
}

describe('createMirrorSync', () => {
  it('mirrors on a local change and on a codebook change', () => {
    const c = client(cb([kind({ id: 'q1', label: 'Q1' })]), sc([{ id: 'q1', label: 'old' }]));
    c.sync.styleConfigChanged(false);
    expect(c.state.sc.subtypes.question[0].label).toBe('Q1');
    c.state.cb = cb([kind({ id: 'q1', label: 'Q one' })]);
    c.sync.codebookChanged();
    expect(c.state.sc.subtypes.question[0].label).toBe('Q one');
  });

  it('never writes once the canvas left the library diagram (local file, no group)', () => {
    const c = client(cb([kind({ id: 'q1', label: 'Q1' })]), sc([{ id: 'q1', label: 'local' }]));
    c.state.active = false;
    c.sync.styleConfigChanged(false);
    c.sync.codebookChanged();
    c.sync.styleConfigChanged(true);
    expect(c.state.writes).toBe(0);
    expect(c.deps.ensure).not.toHaveBeenCalled();
    expect(c.deps.refresh).not.toHaveBeenCalled();
  });

  it('does not re-mirror a remote styleConfig; refreshes the codebook instead', () => {
    const c = client(cb([kind({ id: 'q1', label: 'Stale' })]), sc([{ id: 'q1', label: 'Fresh', category: 'cat' }]));
    c.sync.styleConfigChanged(true);
    expect(c.state.writes).toBe(0);
    expect(c.deps.refresh).toHaveBeenCalledTimes(1);
  });

  it('a remote styleConfig that already matches the mirror triggers nothing', () => {
    const c = client(cb([kind({ id: 'q1', label: 'Q1' })]), sc([{ id: 'q1', label: 'Q1', category: 'cat' }]));
    c.sync.styleConfigChanged(true);
    expect(c.deps.refresh).not.toHaveBeenCalled();
    expect(c.state.writes).toBe(0);
  });

  it('a remote styleConfig with a stale category list refreshes the codebook', () => {
    const stale = sc([{ id: 'q1', label: 'Q1', category: 'cat' }]);
    stale.categories = [{ id: 'cat-id', label: 'old name', type: 'question', kindIds: ['q1'] }];
    const c = client(cb([kind({ id: 'q1', label: 'Q1' })]), stale);
    c.sync.styleConfigChanged(true);
    expect(c.deps.refresh).toHaveBeenCalledTimes(1);
    expect(c.state.writes).toBe(0);
  });

  it('asks ensure once per set of unknown ids', async () => {
    const c = client(cb([kind({ id: 'q1' })]), sc([{ id: 'q1', label: 'q1', category: 'cat' }, { id: 'custom', label: 'C' }]));
    c.sync.styleConfigChanged(false);
    c.sync.styleConfigChanged(true);
    await flush();
    expect(c.deps.ensure).toHaveBeenCalledTimes(1);
    expect(c.state.sc.subtypes.question.map((s) => s.id)).toEqual(['q1', 'custom']);
  });

  it('two clients with different codebooks converge in a bounded number of writes', async () => {
    let server = cb([kind({ id: 'q1', label: 'New label' }), kind({ id: 'q2', label: 'Q2' })]);
    const stale = cb([kind({ id: 'q1', label: 'Old label' })]);
    const start = sc([{ id: 'q1', label: 'Old label', category: 'cat' }]);
    const clients: ReturnType<typeof client>[] = [];
    let deliveries = 0;
    const deliver = (from: number) => {
      // Cap the simulated network so a ping-pong regression fails instead of hanging.
      if ((deliveries += 1) > 10) return;
      const to = clients[1 - from];
      to.state.sc = clients[from].state.sc;
      to.sync.styleConfigChanged(true);
    };
    for (const [i, initial] of [server, stale].entries()) {
      const c = client(initial, start, {
        write: (next) => { c.state.sc = next; c.state.writes += 1; queueMicrotask(() => deliver(i)); },
        refresh: async () => { c.state.cb = server; c.sync.codebookChanged(); },
      });
      clients.push(c);
    }
    // Client 0 (fresh codebook) mirrors after its load; client 1 is stale.
    clients[0].sync.styleConfigChanged(false);
    for (let i = 0; i < 20; i += 1) await flush();
    const total = clients[0].state.writes + clients[1].state.writes;
    expect(total).toBeLessThanOrEqual(2);
    expect(clients[1].state.sc).toEqual(clients[0].state.sc);
    expect(clients[1].state.sc.subtypes.question.map((s) => s.label)).toEqual(['New label', 'Q2']);
    // A codebook edit after convergence still settles.
    server = cb([kind({ id: 'q1', label: 'Newest' }), kind({ id: 'q2', label: 'Q2' })]);
    clients[0].state.cb = server;
    clients[0].sync.codebookChanged();
    for (let i = 0; i < 20; i += 1) await flush();
    expect(clients[0].state.writes + clients[1].state.writes).toBeLessThanOrEqual(total + 2);
    expect(clients[1].state.sc).toEqual(clients[0].state.sc);
  });

  // A tab still on the pre-1.11 bundle. Its mirror (main before categories)
  // rebuilds question/other subtypes as { id, label, category, style?, retired? },
  // spreads everything else through untouched, and compares only those two lists.
  function oldMirror(styleConfig: StyleConfig, codebook: Codebook): StyleConfig {
    const list = (existing: Subtype[], type: 'question' | 'other') => {
      const styles = new Map(existing.map((s) => [s.id, s.style]));
      const known = (id: string) => codebook.kinds.some((k) => k.id === id);
      const unknown = existing.filter((s) => !known(s.id));
      const mirrored = codebook.kinds
        .filter((k) => k.type === type)
        .sort((a, b) => a.position - b.position)
        .map((k) => {
          let cur = k;
          const seen = new Set<string>();
          while (cur.mergedInto !== undefined && !seen.has(cur.id)) {
            seen.add(cur.id);
            const next = codebook.kinds.find((x) => x.id === cur.mergedInto);
            if (!next) break;
            cur = next;
          }
          const out: Subtype = { id: k.id, label: cur.label, category: cur.category };
          const style = styles.get(k.id);
          if (style !== undefined) out.style = style;
          if (k.status === 'retired' || k.mergedInto !== undefined) out.retired = true;
          return out;
        });
      return [...mirrored, ...unknown];
    };
    const question = list(styleConfig.subtypes.question ?? [], 'question');
    const other = list(styleConfig.subtypes.other ?? [], 'other');
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    if (same(question, styleConfig.subtypes.question) && same(other, styleConfig.subtypes.other)) return styleConfig;
    return { ...styleConfig, subtypes: { ...styleConfig.subtypes, question, other } };
  }

  /** Same rules as createMirrorSync, with the old mirror. */
  function oldClient(codebook: Codebook, styleConfig: StyleConfig, send: () => void) {
    const state = { cb: codebook, sc: styleConfig, writes: 0 };
    let refreshing = false;
    const mirror = () => {
      const next = oldMirror(state.sc, state.cb);
      if (next !== state.sc) { state.sc = next; state.writes += 1; queueMicrotask(send); }
    };
    return {
      state,
      styleConfigChanged(remote: boolean) {
        if (!remote) { mirror(); return; }
        if (refreshing || oldMirror(state.sc, state.cb) === state.sc) return;
        refreshing = true;
        void Promise.resolve().then(() => { mirror(); refreshing = false; });
      },
    };
  }

  it('an old-bundle tab and a new-bundle tab on one diagram converge (no endless rewrite)', async () => {
    const server = cb([kind({ id: 'q1', label: 'Q1' }), kind({ id: 'q2', label: 'Q2', position: 1 })]);
    // Saved before this branch: subtypes only, no categories.
    const start = {
      argumentTypes: {}, supportTypes: {}, subtypes: { question: [{ id: 'q1', label: 'Q1', category: 'cat' }], other: [], action: [] },
    } as unknown as StyleConfig;
    let deliveries = 0;
    const cap = 50; // so a ping-pong regression fails instead of hanging
    const old = oldClient(server, start, () => {
      if ((deliveries += 1) > cap) return;
      fresh.state.sc = old.state.sc;
      fresh.sync.styleConfigChanged(true);
    });
    const fresh: ReturnType<typeof client> = client(server, start, {
      write: (next) => {
        fresh.state.sc = next;
        fresh.state.writes += 1;
        queueMicrotask(() => {
          if ((deliveries += 1) > cap) return;
          old.state.sc = fresh.state.sc;
          old.styleConfigChanged(true);
        });
      },
      refresh: async () => { fresh.sync.codebookChanged(); },
    });
    // Both load the diagram; the new tab mirrors first, then the old one.
    fresh.sync.styleConfigChanged(false);
    old.styleConfigChanged(false);
    for (let i = 0; i < 40; i += 1) await flush();
    expect(deliveries).toBeLessThanOrEqual(4);
    expect(fresh.state.writes + old.state.writes).toBeLessThanOrEqual(2);
    expect(old.state.sc).toEqual(fresh.state.sc);
    // The new tab still sees the kind → category link after the old tab's write.
    expect(fresh.state.sc.categories).toEqual([{ id: 'cat-id', label: 'cat', type: 'question', kindIds: ['q1', 'q2'] }]);
    // A later remote echo on either side changes nothing.
    const writes = fresh.state.writes + old.state.writes;
    fresh.sync.styleConfigChanged(true);
    old.styleConfigChanged(true);
    for (let i = 0; i < 10; i += 1) await flush();
    expect(fresh.state.writes + old.state.writes).toBe(writes);
  });
});
