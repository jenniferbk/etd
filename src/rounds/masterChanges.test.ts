// Master change marks: the coder's marks follow the coding copy (spec
// 2026-12-14-master-change-marks-design.md).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getChanges: vi.fn(), checkChange: vi.fn() }));
vi.mock('../api/rounds', async (orig) => ({
  ...(await orig<typeof import('../api/rounds')>()),
  getChanges: api.getChanges,
  checkChange: api.checkChange,
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock('../store/toastStore', () => ({ useToastStore: { getState: () => ({ addToast: toast }) } }));

import { ApiError } from '../api/client';
import type { MasterChange } from '../api/rounds';
import { markChecked, refreshChanges, startChangesPoll, stopChangesPoll, useMasterChanges } from './masterChanges';

vi.stubGlobal('window', new EventTarget());
vi.stubGlobal('document', { visibilityState: 'visible' });
const flush = () => new Promise((r) => setTimeout(r, 0));

const fp = (text: string) => ({ text, label: '', image: false, speaker: '', contributor: 'teacher', time: '', kind: 'support', attached: '' });
const changed: MasterChange = { elementId: 'm1', status: 'changed', aspects: ['text'], before: fp('a'), after: fp('b') };
const added: MasterChange = { elementId: 'm9', status: 'new', aspects: [], before: null, after: fp('n') };

beforeEach(() => {
  api.getChanges.mockReset();
  api.checkChange.mockReset();
  toast.mockReset();
});
afterEach(() => stopChangesPoll());

describe('master change marks', () => {
  it('starting fetches the marks for that diagram', async () => {
    api.getChanges.mockResolvedValue({ changes: [changed, added] });
    startChangesPoll(3, 7);
    expect(useMasterChanges.getState().loaded).toBe(false);
    await flush();
    const s = useMasterChanges.getState();
    expect(api.getChanges).toHaveBeenCalledWith(3, 7);
    expect(s).toMatchObject({ roundId: 3, diagramId: 7, loaded: true });
    expect(s.byId.get('m9')).toEqual(added);
  });

  it('a reply that lands after stopping is ignored', async () => {
    let resolve!: (v: unknown) => void;
    api.getChanges.mockReturnValue(new Promise((r) => { resolve = r; }));
    startChangesPoll(3, 7);
    stopChangesPoll();
    resolve({ changes: [changed] });
    await flush();
    expect(useMasterChanges.getState()).toMatchObject({ diagramId: null, changes: [], loaded: false });
  });

  it('Checked hides the mark at once, sends what the coder saw, then refetches', async () => {
    api.getChanges.mockResolvedValueOnce({ changes: [changed, added] }).mockResolvedValue({ changes: [added] });
    api.checkChange.mockResolvedValue(undefined);
    startChangesPoll(3, 7);
    await flush();
    const done = markChecked(changed);
    expect(useMasterChanges.getState().byId.has('m1')).toBe(false);
    await done;
    expect(api.checkChange).toHaveBeenCalledWith(3, 7, 'm1', changed.after);
    expect(api.getChanges).toHaveBeenCalledTimes(2);
    expect(useMasterChanges.getState().changes).toEqual([added]);
  });

  it('a refused Checked (changed again) tells the coder and brings the mark back', async () => {
    const again = { ...changed, after: fp('c') };
    api.getChanges.mockResolvedValueOnce({ changes: [changed] }).mockResolvedValue({ changes: [again] });
    api.checkChange.mockRejectedValue(new ApiError(409, 'changed again'));
    startChangesPoll(3, 7);
    await flush();
    await markChecked(changed);
    expect(toast).toHaveBeenCalledWith('error', expect.stringContaining('changed again'));
    expect(useMasterChanges.getState().byId.get('m1')).toEqual(again);
  });

  it('Checked on a mark that no longer exists (404) is quietly done', async () => {
    api.getChanges.mockResolvedValueOnce({ changes: [changed] }).mockResolvedValue({ changes: [] });
    api.checkChange.mockRejectedValue(new ApiError(404, 'no change to check'));
    startChangesPoll(3, 7);
    await flush();
    await markChecked(changed);
    expect(toast).not.toHaveBeenCalled();
    expect(useMasterChanges.getState().changes).toEqual([]);
  });

  it('an older reply that lands after a newer one is dropped', async () => {
    const replies: ((v: unknown) => void)[] = [];
    api.getChanges.mockImplementation(() => new Promise((r) => replies.push(r)));
    startChangesPoll(3, 7);
    void refreshChanges();
    replies[1]({ changes: [] });
    await flush();
    replies[0]({ changes: [changed] });
    await flush();
    expect(useMasterChanges.getState().changes).toEqual([]);
  });

  it('refreshChanges refetches for the followed diagram, and does nothing when none is followed', async () => {
    api.getChanges.mockResolvedValue({ changes: [added] });
    await refreshChanges();
    expect(api.getChanges).not.toHaveBeenCalled();
    startChangesPoll(3, 7);
    await flush();
    await refreshChanges();
    expect(api.getChanges).toHaveBeenCalledTimes(2);
  });
});
