import { useEffect, useRef } from 'react';
import { useDiagramStore } from '../store';
import { useCloudStore } from '../store/cloudStore';
import { isCodingCanvas } from '../rounds/codingSync';
import type { Transcript, StyleConfig, AnalyticNote, EpisodeFields } from '../types';

const AUTO_SAVE_KEY = 'toulmin-diagram-autosave';
const AUTO_SAVE_INTERVAL = 60000; // 60 seconds

interface AutoSaveData {
  elements: ReturnType<typeof useDiagramStore.getState>['elements'];
  connections: ReturnType<typeof useDiagramStore.getState>['connections'];
  transcript: Transcript | null;
  // Optional: pre-1.3 autosave entries written before styleConfig was tracked
  // lack this field. loadDiagram applies createV1_2_MigrationDefaults() when absent.
  styleConfig?: StyleConfig;
  // Optional: autosave entries written before the title was tracked lack this
  // field. Recovery falls back to the store default ("Untitled Diagram").
  diagramName?: string;
  // Optional: autosave entries written before notes existed lack this field.
  notes?: AnalyticNote[];
  // Optional: older autosave entries lack episode fields.
  episode?: EpisodeFields;
  timestamp: number;
}

export function useAutoSave() {
  const intervalRef = useRef<number | null>(null);

  useEffect(() => {
    // Start auto-save interval
    intervalRef.current = window.setInterval(() => {
      // Previewing a read-only past version: the canvas holds historical
      // content, not the live diagram — don't let it clobber the
      // crash-recovery snapshot of what the user was actually editing.
      if (useCloudStore.getState().preview) return;
      // A coding copy is saved to the coder's layer, never as a local recovery copy.
      if (isCodingCanvas()) return;

      const state = useDiagramStore.getState();

      // Save if there's any work in progress: diagram content or a loaded transcript.
      if (state.elements.length > 0 || state.connections.length > 0 || state.transcript !== null || state.notes.length > 0) {
        const data: AutoSaveData = {
          elements: state.elements,
          connections: state.connections,
          transcript: state.transcript,
          styleConfig: state.styleConfig,
          diagramName: state.diagramName,
          notes: state.notes,
          episode: state.episode,
          timestamp: Date.now(),
        };

        try {
          localStorage.setItem(AUTO_SAVE_KEY, JSON.stringify(data));
          console.log('Auto-saved diagram at', new Date().toLocaleTimeString());
        } catch (e) {
          console.error('Failed to auto-save:', e);
        }
      }
    }, AUTO_SAVE_INTERVAL);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, []);
}

export function getAutoSavedData(): AutoSaveData | null {
  try {
    const saved = localStorage.getItem(AUTO_SAVE_KEY);
    if (saved) {
      return JSON.parse(saved);
    }
  } catch (e) {
    console.error('Failed to parse auto-save data:', e);
  }
  return null;
}

export function clearAutoSave(): void {
  try {
    localStorage.removeItem(AUTO_SAVE_KEY);
  } catch (e) {
    console.error('Failed to clear auto-save:', e);
  }
}

export function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleString();
}
