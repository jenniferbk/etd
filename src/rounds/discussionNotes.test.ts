// Discussion notes (spec §3.6): ordinary analytic notes on the master,
// anchored to the move and tagged 'consensus'.
import { beforeEach, describe, expect, it } from 'vitest';
import { useDiagramStore } from '../store';
import { useAuthStore } from '../api/authStore';
import type { AnalyticNote } from '../types/notes';
import { discussionNoteFor, upsertDiscussionNote } from './discussionNotes';

const notes = () => useDiagramStore.getState().notes;

describe('upsertDiscussionNote', () => {
  beforeEach(() => {
    useDiagramStore.setState({ notes: [] });
    useAuthStore.setState({ user: { id: 1, email: 'a@example.invalid', displayName: 'Tester' } as never });
  });

  it("adds the move's consensus note with its author", () => {
    upsertDiscussionNote('m1', 'Settled on Explanation');
    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toMatchObject({
      text: 'Settled on Explanation', anchor: { kind: 'element', id: 'm1' }, tag: 'consensus', author: 'Tester',
    });
  });

  it("updates the move's consensus note, leaving its other notes alone", () => {
    const plain = useDiagramStore.getState().addNote({ text: 'a memo', anchor: { kind: 'element', id: 'm1' } });
    upsertDiscussionNote('m1', 'first');
    upsertDiscussionNote('m1', 'second');
    expect(notes()).toHaveLength(2);
    expect(notes().find((n) => n.id === plain.id)?.text).toBe('a memo');
    expect(discussionNoteFor(notes(), 'm1')?.text).toBe('second');
  });

  it('removes the consensus note when the text is emptied', () => {
    upsertDiscussionNote('m1', 'first');
    upsertDiscussionNote('m1', '   ');
    expect(notes()).toEqual([]);
  });

  it('adds nothing for empty text', () => {
    upsertDiscussionNote('m1', '');
    expect(notes()).toEqual([]);
  });

  it("doesn't touch another move's note or a note on the same id that isn't tagged", () => {
    upsertDiscussionNote('m2', 'other move');
    upsertDiscussionNote('m1', 'this move');
    const byMove = (id: string) => notes().filter((n: AnalyticNote) => n.anchor?.id === id).map((n) => n.text);
    expect(byMove('m1')).toEqual(['this move']);
    expect(byMove('m2')).toEqual(['other move']);
  });
});
