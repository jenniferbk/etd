// Discussion notes (spec §3.6): ordinary analytic notes on the master,
// anchored to a move and tagged 'consensus'. Written through the diagram
// store, so they sync live, show in the Notes panel and the Data view Note
// column, and stay after finalizing.
import { useAuthStore } from '../api/authStore';
import { useDiagramStore } from '../store';
import type { AnalyticNote } from '../types/notes';

/** The move's discussion note, if it has one. */
export function discussionNoteFor(notes: AnalyticNote[], moveId: string): AnalyticNote | undefined {
  return notes.find((n) => n.tag === 'consensus' && n.anchor?.kind === 'element' && n.anchor.id === moveId);
}

/** Set the move's discussion note: updates it, or adds one; empty text removes it. */
export function upsertDiscussionNote(moveId: string, text: string): void {
  const store = useDiagramStore.getState();
  const value = text.trim();
  const existing = discussionNoteFor(store.notes, moveId);
  if (!value) {
    if (existing) store.removeNote(existing.id);
    return;
  }
  if (existing) {
    if (existing.text !== value) store.updateNoteText(existing.id, value);
    return;
  }
  store.addNote({
    text: value,
    anchor: { kind: 'element', id: moveId },
    author: useAuthStore.getState().user?.displayName ?? undefined,
    tag: 'consensus',
  });
}
