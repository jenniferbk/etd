import { useEffect } from 'react';
import { useAuthStore } from '../api/authStore';
import { useCodingStore } from '../rounds/codingSync';
import { useCloudStore } from '../store/cloudStore';
import { useDiagramMode } from '../store/roundStore';
import { LiveSession } from './liveSession';

/** Run a live-collaboration session while a signed-in user has a library
 *  diagram open on the canvas. Signed-out and not-in-library diagrams keep
 *  the local-only behavior (browser autosave + file save).
 *
 *  Never in coding mode: a coding copy holds the coder's private codes, and a
 *  session would send them to the master. Both the mode and an open coding
 *  copy for this diagram count, so the moments while openLibraryDiagram
 *  switches diagrams (the round context already belongs to the next one)
 *  can't start a session either. */
export function useLiveSync(): void {
  const signedIn = useAuthStore((s) => s.user !== null);
  const diagramId = useCloudStore((s) => s.diagramId);
  const onCanvas = useCloudStore((s) => s.view === 'canvas');
  const mode = useDiagramMode();
  const codingDiagramId = useCodingStore((s) => s.diagramId);
  const coding = mode === 'coding' || (diagramId !== null && codingDiagramId === diagramId);

  useEffect(() => {
    if (!signedIn || diagramId === null || !onCanvas || coding) return;
    const session = new LiveSession(diagramId);
    session.start();
    return () => {
      void session.stop();
    };
  }, [signedIn, diagramId, onCanvas, coding]);
}
