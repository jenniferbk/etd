import { describe, expect, it } from 'vitest';
import type { MasterChange } from '../../api/rounds';
import { visibleMarks } from './useChangeMarks';

const mark: MasterChange = { elementId: 'm1', status: 'new', aspects: [], before: null, after: null };
const loaded = { diagramId: 7, changes: [mark], byId: new Map([['m1', mark]]), loaded: true };

describe('visibleMarks', () => {
  it('shows the marks in the coding copy they were fetched for', () => {
    expect(visibleMarks('coding', loaded, 7)?.byId.get('m1')).toBe(mark);
  });
  it('shows nothing outside coding, for another diagram, or before they load', () => {
    expect(visibleMarks('master', loaded, 7)).toBeNull();
    expect(visibleMarks('review', loaded, 7)).toBeNull();
    expect(visibleMarks('coding', loaded, 8)).toBeNull();
    expect(visibleMarks('coding', { ...loaded, loaded: false }, 7)).toBeNull();
  });
});
