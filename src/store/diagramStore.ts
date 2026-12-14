import { create } from 'zustand';
import { temporal } from 'zundo';
import type {
  DiagramElement, Connection, Position, Size, ContributorType,
  ImageSettings, SupportType, SupportSubtype, ArgumentType,
  SupportContributor, ArgumentElement, SupportElement,
  Transcript, TranscriptLine, EdgeAnchor, ConnectionType,
  AnalyticNote, NoteAnchor,
} from '../types';
import type { EpisodeFields } from '../types/episode';
import type { MoveCode } from '../data/vocabulary';
import type { StyleConfig } from '../types/styleConfig';
import { applySubtypeStyleMigration, createCurrentDefaults, createV1_2_MigrationDefaults, normalizeStyleConfig } from '../utils/styleConfigDefaults';
import { isArgumentElement, isInfoBoxElement, isSupportElement, isTeacherSupportElement } from '../types';
import { calculateElementSize } from '../utils/textMeasure';
import { imageAreaHeight } from '../utils/imageLayout';
import { DEFAULT_DIAGRAM_NAME } from '../utils/saveDiagram';
import { documentWillBeReplaced } from '../live/replaceGuard';
import { straightenRouting } from '../utils/orthogonalRouting';
import {
  duplicateWithMembers, isContainerElement, makeContainer, normalizeContainers,
  retestAroundContainer, retestMembership, unmakeContainer,
} from '../utils/containers';

interface LegendConfig {
  visible: boolean;
  position: Position;
}

// Helper to calculate auto-size for an element
/**
 * Clear attachedTo on qualifier elements whose connectionId doesn't resolve
 * to an existing connection. Pure function — no DOM dependency. Exported so
 * tests can exercise the sweep without invoking loadDiagram's auto-size step
 * (which requires document.createElement('canvas')).
 */
export function sweepOrphanedQualifiers(
  elements: DiagramElement[],
  connections: Connection[],
): DiagramElement[] {
  const connectionIds = new Set(connections.map((c) => c.id));
  return elements.map((el) => {
    if (
      isArgumentElement(el) &&
      el.argumentType === 'qualifier' &&
      el.attachedTo &&
      !connectionIds.has(el.attachedTo.connectionId)
    ) {
      const { attachedTo: _drop, ...rest } = el;
      void _drop;
      return rest as ArgumentElement;
    }
    return el;
  });
}

function calculatedHeight(element: DiagramElement): number {
  const label = isArgumentElement(element) || isInfoBoxElement(element)
    ? element.label
    : element.supportType;

  const hasAttribution = !!(element.attribution?.speaker || element.attribution?.timestamp);
  const hasImage = isArgumentElement(element) && !!element.image;
  const imageScale = hasImage && element.imageSettings?.scale ? element.imageSettings.scale : 1;
  const isImplicit = isArgumentElement(element) && element.contributor === 'implicit';

  const calculated = calculateElementSize({
    label: label || '',
    content: element.content || '',
    hasAttribution,
    hasImage,
    imageScale,
    isImplicit,
    currentWidth: element.size.width,
  });

  return calculated.height;
}

/** Grow an element's height to fit its content (width is kept). */
export function getAutoSize(element: DiagramElement): Size {
  // Force height to be at least the calculated height
  const newHeight = Math.max(element.size.height, calculatedHeight(element));

  return {
    width: element.size.width,
    height: newHeight,
  };
}

interface DiagramState {
  // Diagram metadata
  diagramName: string;

  // Elements and connections
  elements: DiagramElement[];
  connections: Connection[];

  // Canvas state
  zoom: number;
  panX: number;
  panY: number;
  // On-screen size of the canvas container (px). Not diagram data — set by
  // Canvas's ResizeObserver so non-canvas UI (e.g. Palette) can place new
  // elements in the visible area.
  viewportSize: { width: number; height: number };

  // Selection
  selectedIds: string[];

  // Legend
  legendConfig: LegendConfig;

  // Transcript
  transcript: Transcript | null;

  // Style configuration (per-diagram)
  styleConfig: StyleConfig;

  // Analytic notes — researcher memos saved with the diagram, never exported.
  notes: AnalyticNote[];

  // Episode descriptors (status, SG/WC, discipline, clip) saved with the
  // diagram. Not part of undo history.
  episode: EpisodeFields;

  // UI: whether the Notes side panel is open (not persisted, not undoable).
  notesPanelOpen: boolean;

  // Actions - Elements
  addElement: (element: DiagramElement) => void;
  updateElement: (id: string, updates: Partial<DiagramElement>) => void;
  removeElement: (id: string) => void;
  /** `layoutOnly`: change positions only, never container membership (a
   *  diagram locked for coding accepts layout changes only). */
  moveElement: (id: string, position: Position, opts?: { excludeMemberIds?: readonly string[]; layoutOnly?: boolean }) => void;
  setContainer: (id: string, on: boolean) => void;
  moveCluster: (startPositions: Map<string, Position>, delta: Position, opts?: { layoutOnly?: boolean }) => void;
  moveAndLink: (id: string, position: Position, associatedArgumentId: string | null) => void;
  resizeElement: (id: string, size: Size, position?: Position, opts?: { layoutOnly?: boolean }) => void;
  setElementImage: (id: string, imageData: string | null) => void;
  setElementImageSettings: (id: string, settings: Partial<ImageSettings>) => void;
  duplicateElements: (ids: string[]) => void;
  bringToFront: (id: string) => void;
  sendToBack: (id: string) => void;
  changeContributor: (id: string, contributor: ContributorType) => void;
  changeSupportType: (id: string, supportType: SupportType, subtype?: SupportSubtype) => void;
  /** Writes a move's whole code (type, category, kind); absent fields are removed. */
  setMoveCode: (id: string, code: MoveCode) => void;
  convertToArgument: (id: string, argumentType: ArgumentType) => void;
  convertToSupport: (id: string, supportType: SupportType, subtype?: SupportSubtype) => void;

  // Actions - Connections
  addConnection: (connection: Connection) => void;
  removeConnection: (id: string) => void;
  updateConnectionWaypoints: (id: string, waypoints: Position[] | undefined) => void;
  updateConnectionAnchor: (id: string, end: 'from' | 'to', anchor: EdgeAnchor | undefined) => void;
  resetConnectionRouting: (id: string) => void;
  /** Remove jogs from a connection's route. Returns false when there was nothing to change. */
  straightenConnection: (id: string) => boolean;
  setConnectionType: (id: string, type: ConnectionType) => void;
  /** undefined removes the override (automatic rule). */
  setConnectionArrowhead: (id: string, value: boolean | undefined) => void;

  // Actions - Selection
  setSelectedIds: (ids: string[]) => void;
  clearSelection: () => void;
  selectAll: () => void;

  // Actions - Canvas
  setZoom: (zoom: number) => void;
  setPan: (x: number, y: number) => void;
  setViewportSize: (width: number, height: number) => void;
  fitToView: () => void;

  // Actions - Legend
  toggleLegend: () => void;
  moveLegend: (position: Position) => void;

  // Actions - Metadata
  setDiagramName: (name: string) => void;

  // Actions - Transcript
  setTranscript: (transcript: Transcript | null) => void;
  updateTranscriptLine: (lineIndex: number, patch: Partial<TranscriptLine>) => void;

  // Actions - Style config
  replaceStyleConfig: (config: StyleConfig) => void;

  // Actions - Notes
  addNote: (input: { text: string; anchor?: NoteAnchor; author?: string; tag?: AnalyticNote['tag'] }) => AnalyticNote;
  updateNoteText: (id: string, text: string) => void;
  removeNote: (id: string) => void;
  setNotesPanelOpen: (open: boolean) => void;

  // Actions - File operations
  loadDiagram: (
    elements: DiagramElement[],
    connections: Connection[],
    name?: string,
    transcript?: Transcript | null,
    styleConfig?: StyleConfig,
    notes?: AnalyticNote[],
    episode?: EpisodeFields,
  ) => void;
  /** A diagram an importer just made (DiagramMix .drawing, image import): new
   *  work, so it gets the current element styles, not the v1.2 file defaults. */
  loadImportedDiagram: (elements: DiagramElement[], connections: Connection[], name?: string) => void;
  clearDiagram: () => void;
}

export const useDiagramStore = create<DiagramState>()(
  temporal(
    (set, get) => ({
      diagramName: DEFAULT_DIAGRAM_NAME,
      elements: [],
      connections: [],
      zoom: 1,
      panX: 0,
      panY: 0,
      viewportSize: { width: 800, height: 600 },
      selectedIds: [],
      legendConfig: {
        visible: false,
        position: { x: 50, y: 50 },
      },
      transcript: null,
      styleConfig: createCurrentDefaults(),
      notes: [],
      episode: {},
      notesPanelOpen: false,

      addElement: (element) =>
        set((state) => {
          // Auto-size the new element based on its content
          const autoSize = getAutoSize(element);
          const sizedElement = { ...element, size: autoSize };
          return { elements: [...state.elements, sizedElement] };
        }),

      updateElement: (id, updates) =>
        set((state) => {
          const existing = state.elements.find((el) => el.id === id);
          const kindChanged = !!existing && (
            ('argumentType' in updates && (updates as { argumentType?: unknown }).argumentType !== (existing as { argumentType?: unknown }).argumentType) ||
            ('type' in updates && updates.type !== existing.type)
          );
          const mapped = state.elements.map((el) => {
            if (el.id !== id) return el;

            // Apply updates first
            let updated = { ...el, ...updates } as DiagramElement;

            // Clear attachedTo when argumentType changes — subtype ids don't
            // transfer across argument types, and the drag-onto-line gesture
            // is the only legitimate way to set attachedTo on a qualifier.
            if (
              'argumentType' in updates &&
              isArgumentElement(updated) &&
              isArgumentElement(el) &&
              updates.argumentType !== el.argumentType
            ) {
              const { attachedTo: _drop, ...rest } = updated;
              void _drop;
              updated = rest as DiagramElement;
            }

            // Check if content-affecting fields changed
            const contentChanged = 'content' in updates ||
              'label' in updates ||
              'attribution' in updates;

            // If content changed, auto-expand to fit
            if (contentChanged) {
              const autoSize = getAutoSize(updated);
              return { ...updated, size: autoSize };
            }

            return updated;
          });
          // An attached qualifier is never a member; re-normalize when attachedTo changes.
          return { elements: kindChanged || 'attachedTo' in updates ? normalizeContainers(mapped) : mapped };
        }),

      removeElement: (id) =>
        set((state) => {
          const removed = state.elements.find((el) => el.id === id);
          const isArg = removed?.type === 'argument';
          const wasContainer = !!removed && isContainerElement(removed);
          return {
            elements: state.elements
              .filter((el) => el.id !== id)
              .map((el) => {
                if (wasContainer && el.containerId === id) {
                  const { containerId: _drop, ...rest } = el;
                  void _drop;
                  return rest as DiagramElement;
                }
                if (!isArg) return el;
                if (el.type !== 'support') return el;
                const supEl = el as SupportElement;
                if (supEl.associatedWith !== id) return el;
                const { associatedWith: _omit, ...rest } = supEl;
                void _omit;
                return rest as SupportElement;
              }),
            connections: state.connections.filter(
              (conn) => conn.from !== id && conn.to !== id
            ),
            selectedIds: state.selectedIds.filter((sid) => sid !== id),
          };
        }),

      moveElement: (id, position, opts) =>
        set((state) => {
          const target = state.elements.find((el) => el.id === id);
          if (!target) return state;
          if (isContainerElement(target)) {
            const dx = position.x - target.position.x;
            const dy = position.y - target.position.y;
            const skip = new Set(opts?.excludeMemberIds ?? []);
            const moved = state.elements.map((el) => {
              if (el.id === id) return { ...el, position };
              if (el.containerId === id && !skip.has(el.id)) {
                return { ...el, position: { x: el.position.x + dx, y: el.position.y + dy } };
              }
              return el;
            });
            // Excluded ids were moved separately (multi-select drag) and may
            // have been tested against the old bounds; re-test them now.
            return { elements: skip.size > 0 && !opts?.layoutOnly ? retestMembership(moved, skip) : moved };
          }
          const moved = state.elements.map((el) => (el.id === id ? { ...el, position } : el));
          return { elements: opts?.layoutOnly ? moved : retestMembership(moved, new Set([id])) };
        }),

      moveCluster: (startPositions, delta, opts) =>
        set((state) => {
          const moved = state.elements.map((el) => {
            const start = startPositions.get(el.id);
            if (!start) return el;
            return { ...el, position: { x: start.x + delta.x, y: start.y + delta.y } };
          });
          return { elements: opts?.layoutOnly ? moved : retestMembership(moved, new Set(startPositions.keys())) };
        }),

      moveAndLink: (id, position, associatedArgumentId) =>
        set((state) => {
          const moved = state.elements.map((el) => {
            if (el.id !== id) return el;
            if (el.type !== 'support') return el;  // no-op for non-supports
            const supEl = el as SupportElement;
            if (associatedArgumentId === null) {
              const { associatedWith: _omit, ...rest } = supEl;
              void _omit;
              return { ...rest, position };
            }
            return { ...supEl, position, associatedWith: associatedArgumentId };
          });
          return { elements: retestMembership(moved, new Set([id])) };
        }),

      resizeElement: (id, size, position, opts) =>
        set((state) => {
          const resized = state.elements.map((el) =>
            el.id === id ? { ...el, size, ...(position ? { position } : {}) } : el
          );
          const target = resized.find((el) => el.id === id);
          if (!target || opts?.layoutOnly) return { elements: resized };
          return {
            elements: isContainerElement(target)
              ? retestAroundContainer(resized, id)
              : retestMembership(resized, new Set([id])),
          };
        }),

      setContainer: (id, on) =>
        set((state) => {
          if (on) return { elements: makeContainer(state.elements, id) };
          const released = unmakeContainer(state.elements, id);
          return { elements: retestMembership(released, new Set([id])) };
        }),

      setElementImage: (id, imageData) =>
        set((state) => ({
          elements: state.elements.map((el) => {
            if (el.id !== id) return el;
            const updated = { ...el, image: imageData } as typeof el;
            // Auto-resize when image is added/removed
            const autoSize = getAutoSize(updated as DiagramElement);
            return { ...updated, size: autoSize };
          }),
        })),

      setElementImageSettings: (id, settings) =>
        set((state) => {
          const elements = state.elements.map((el) => {
            if (el.id !== id) return el;
            const updated = {
              ...el,
              imageSettings: {
                ...el.imageSettings,
                ...settings,
              },
            } as typeof el;
            // Auto-resize when scale changes. Growing uses the normal
            // grow-only auto size; shrinking gives back exactly the image
            // height the old scale reserved, so any extra space the user
            // added by hand is kept.
            if ('scale' in settings) {
              const autoSize = getAutoSize(updated as DiagramElement);
              const oldScale = el.imageSettings?.scale ?? 1;
              const newScale = settings.scale ?? 1;
              if (el.image && newScale < oldScale && oldScale > 1) {
                // Only the height added above 100% is released; ≤100% keeps
                // the legacy fixed 100px image box.
                const released = imageAreaHeight(oldScale) - imageAreaHeight(newScale);
                const minHeight = calculatedHeight(updated as DiagramElement);
                autoSize.height = Math.max(minHeight, el.size.height - released);
              }
              return { ...updated, size: autoSize };
            }
            return updated;
          });
          // A container whose size changed may gain or lose members.
          const target = elements.find((el) => el.id === id);
          return { elements: target && isContainerElement(target) ? retestAroundContainer(elements, id) : elements };
        }),

      duplicateElements: (ids) => {
        const state = get();
        const makeId = () => `elem-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        const hasContainer = ids.some((id) => {
          const el = state.elements.find((e) => e.id === id);
          return !!el && isContainerElement(el);
        });
        if (!hasContainer) {
          // Pre-container behavior: copy the elements only, offset by 20.
          const duplicates = ids.flatMap((id) => {
            const original = state.elements.find((el) => el.id === id);
            if (!original) return [];
            return [{
              ...original,
              id: makeId(),
              position: { x: original.position.x + 20, y: original.position.y + 20 },
            } as DiagramElement];
          });
          const combined = [...state.elements, ...duplicates];
          set({
            elements: retestMembership(combined, new Set(duplicates.map((d) => d.id))),
            selectedIds: duplicates.map((d) => d.id),
          });
          return;
        }
        const dup = duplicateWithMembers(
          state.elements, state.connections, ids, makeId, { x: 20, y: 20 },
        );
        // Connections elsewhere use `conn-...` ids; re-prefix the copies to match.
        const connIdMap = new Map(dup.connections.map((c) => [c.id, `conn-${c.id.slice(5)}`]));
        const connections = dup.connections.map((c) => ({
          ...c,
          id: connIdMap.get(c.id)!,
          to: typeof c.to === 'string' ? c.to : { ...c.to, connectionId: connIdMap.get(c.to.connectionId) ?? c.to.connectionId },
        }));
        const elements = dup.elements.map((el) =>
          isArgumentElement(el) && el.attachedTo && connIdMap.has(el.attachedTo.connectionId)
            ? { ...el, attachedTo: { ...el.attachedTo, connectionId: connIdMap.get(el.attachedTo.connectionId)! } }
            : el,
        );
        set({
          elements: [...state.elements, ...elements],
          connections: [...state.connections, ...connections],
          selectedIds: dup.newIds,
        });
      },

      bringToFront: (id) =>
        set((state) => {
          const element = state.elements.find((el) => el.id === id);
          if (!element) return state;
          return {
            elements: [
              ...state.elements.filter((el) => el.id !== id),
              element,
            ],
          };
        }),

      sendToBack: (id) =>
        set((state) => {
          const element = state.elements.find((el) => el.id === id);
          if (!element) return state;
          return {
            elements: [
              element,
              ...state.elements.filter((el) => el.id !== id),
            ],
          };
        }),

      changeContributor: (id, contributor) =>
        set((state) => ({
          elements: state.elements.map((el) =>
            el.id === id && el.type === 'argument'
              ? { ...el, contributor } as typeof el
              : el
          ),
        })),

      changeSupportType: (id, supportType, subtype) =>
        set((state) => ({
          elements: state.elements.map((el) => {
            if (el.id !== id) return el;
            if (!isSupportElement(el) && !isTeacherSupportElement(el)) return el;

            // 'action' never has a subtype. 'question' and 'other' may have one;
            // pass it through if provided. Caller is responsible for clearing or
            // re-picking when changing supportType (subtype ids aren't shared across
            // supportTypes).
            const newSubtype = supportType === 'action' ? undefined : subtype;

            return {
              ...el,
              supportType,
              subtype: newSubtype,
            } as typeof el;
          }),
        })),

      setMoveCode: (id, code) =>
        set((state) => ({
          elements: state.elements.map((el) => {
            if (el.id !== id) return el;
            if (!isSupportElement(el) && !isTeacherSupportElement(el)) return el;
            const { category: _c, subtype: _s, ...rest } = el as SupportElement;
            void _c; void _s;
            const next: Record<string, unknown> = { ...rest, supportType: code.supportType };
            // 'action' never carries a category or kind.
            if (code.supportType !== 'action') {
              if (code.category !== undefined) next.category = code.category;
              if (code.subtype !== undefined) next.subtype = code.subtype;
            }
            return next as unknown as typeof el;
          }),
        })),

      convertToArgument: (id, argumentType) =>
        set((state) => {
          // Count existing elements of this argument type to generate label
          const existingCount = state.elements.filter(
            (el) => isArgumentElement(el) && el.argumentType === argumentType
          ).length;
          const label = `${argumentType.charAt(0).toUpperCase() + argumentType.slice(1)} ${existingCount + 1}`;

          const converted = state.elements.map((el) => {
              if (el.id !== id) return el;
              if (!isSupportElement(el) && !isTeacherSupportElement(el)) return el;

              // Map support contributor to argument contributor
              const supportContributor = isSupportElement(el) ? el.contributor : 'teacher';
              const contributor: ContributorType = supportContributor === 'teacher' ? 'teacher' : 'student';

              const newElement: ArgumentElement = {
                id: el.id,
                type: 'argument',
                argumentType,
                contributor,
                label,
                position: el.position,
                size: el.size,
                content: el.content,
                attribution: el.attribution,
              };

              return newElement;
            });
          // The rebuilt element drops containerId; re-derive it from position.
          return { elements: retestMembership(converted, new Set([id])) };
        }),

      convertToSupport: (id, supportType, subtype) =>
        set((state) => {
          const converted = state.elements.map((el) => {
            if (el.id !== id) return el;
            if (!isArgumentElement(el)) return el;

            // Map argument contributor to support contributor
            // teacher, given -> teacher; student, joint, implicit -> student
            const contributor: SupportContributor =
              (el.contributor === 'teacher' || el.contributor === 'given') ? 'teacher' : 'student';

            const newElement: SupportElement = {
              id: el.id,
              type: 'support',
              supportType,
              contributor,
              subtype: supportType === 'other' ? (subtype || 'displays') : undefined,
              position: el.position,
              size: el.size,
              content: el.content,
              attribution: el.attribution,
            };

            return newElement;
          });
          // A converted container releases its members (normalize); a converted
          // member is re-tested so it stays in its container.
          return { elements: retestMembership(normalizeContainers(converted), new Set([id])) };
        }),

      addConnection: (connection) =>
        set((state) => ({ connections: [...state.connections, connection] })),

      removeConnection: (id) =>
        set((state) => ({
          connections: state.connections.filter((conn) => conn.id !== id),
          // Cascade-delete qualifier elements attached to this connection.
          // Orphan qualifiers (attachedTo === undefined) are untouched.
          elements: state.elements.filter(
            (el) => !(
              isArgumentElement(el) &&
              el.argumentType === 'qualifier' &&
              el.attachedTo?.connectionId === id
            ),
          ),
        })),

      updateConnectionWaypoints: (id, waypoints) =>
        set((state) => ({
          connections: state.connections.map((conn) => {
            if (conn.id !== id) return conn;
            if (waypoints === undefined) {
              // Strip the waypoints key entirely so undo can restore the
              // virtual-Z (no-waypoints) state. Spread + delete on a clone
              // keeps the result `Connection`-typed without an unused-var.
              const next = { ...conn };
              delete next.waypoints;
              return next;
            }
            return { ...conn, waypoints };
          }),
        })),

      updateConnectionAnchor: (id, end, anchor) =>
        set((state) => ({
          connections: state.connections.map((conn) => {
            if (conn.id !== id) return conn;
            const key = end === 'from' ? 'fromAnchor' : 'toAnchor';
            const next = { ...conn };
            if (anchor === undefined) {
              delete next[key];
            } else {
              next[key] = anchor;
            }
            return next;
          }),
        })),

      resetConnectionRouting: (id) =>
        set((state) => ({
          connections: state.connections.map((conn) => {
            if (conn.id !== id) return conn;
            const next = { ...conn };
            delete next.waypoints;
            delete next.fromAnchor;
            delete next.toAnchor;
            return next;
          }),
        })),

      straightenConnection: (id) => {
        const { connections, elements } = get();
        const conn = connections.find((c) => c.id === id);
        if (!conn || typeof conn.to !== 'string') return false;
        const fromEl = elements.find((e) => e.id === conn.from);
        const toEl = elements.find((e) => e.id === conn.to);
        if (!fromEl || !toEl) return false;
        const result = straightenRouting(conn, fromEl, toEl);
        if (result === null) return false;
        if (result === 'auto') {
          get().resetConnectionRouting(id);
        } else {
          get().updateConnectionWaypoints(id, result);
        }
        return true;
      },

      setConnectionType: (id, type) =>
        set((state) => ({
          connections: state.connections.map((conn) =>
            conn.id === id ? { ...conn, type } : conn,
          ),
        })),

      setConnectionArrowhead: (id, value) =>
        set((state) => ({
          connections: state.connections.map((conn) => {
            if (conn.id !== id) return conn;
            if (value === undefined) {
              const next = { ...conn };
              delete next.arrowhead;
              return next;
            }
            return { ...conn, arrowhead: value };
          }),
        })),

      setSelectedIds: (ids) => set({ selectedIds: ids }),

      clearSelection: () => set({ selectedIds: [] }),

      selectAll: () =>
        set((state) => ({
          selectedIds: state.elements.map((el) => el.id),
        })),

      setZoom: (zoom) => set({ zoom: Math.max(0.25, Math.min(4, zoom)) }),

      setPan: (panX, panY) => set({ panX, panY }),

      setViewportSize: (width, height) => set({ viewportSize: { width, height } }),

      fitToView: () => {
        const state = get();
        if (state.elements.length === 0) {
          set({ zoom: 1, panX: 0, panY: 0 });
          return;
        }

        // Calculate bounding box of all elements
        let minX = Infinity, minY = Infinity;
        let maxX = -Infinity, maxY = -Infinity;

        state.elements.forEach((el) => {
          minX = Math.min(minX, el.position.x);
          minY = Math.min(minY, el.position.y);
          maxX = Math.max(maxX, el.position.x + el.size.width);
          maxY = Math.max(maxY, el.position.y + el.size.height);
        });

        const contentWidth = maxX - minX + 100; // Add padding
        const contentHeight = maxY - minY + 100;

        // Assume canvas size of 800x600 (will be adjusted by actual canvas)
        const canvasWidth = 800;
        const canvasHeight = 600;

        const scaleX = canvasWidth / contentWidth;
        const scaleY = canvasHeight / contentHeight;
        const newZoom = Math.min(scaleX, scaleY, 1); // Don't zoom in beyond 100%

        const centerX = (minX + maxX) / 2;
        const centerY = (minY + maxY) / 2;

        set({
          zoom: Math.max(0.25, newZoom),
          panX: canvasWidth / 2 - centerX * newZoom,
          panY: canvasHeight / 2 - centerY * newZoom,
        });
      },

      toggleLegend: () =>
        set((state) => ({
          legendConfig: {
            ...state.legendConfig,
            visible: !state.legendConfig.visible,
          },
        })),

      moveLegend: (position) =>
        set((state) => ({
          legendConfig: {
            ...state.legendConfig,
            position,
          },
        })),

      setTranscript: (transcript) => set({ transcript }),

      replaceStyleConfig: (config) => set({ styleConfig: config }),

      addNote: ({ text, anchor, author, tag }) => {
        const note: AnalyticNote = {
          id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          text,
          createdAt: new Date().toISOString(),
          ...(author ? { author } : {}),
          ...(anchor ? { anchor } : {}),
          ...(tag ? { tag } : {}),
        };
        set((state) => ({ notes: [...state.notes, note] }));
        return note;
      },

      updateNoteText: (id, text) =>
        set((state) => ({
          notes: state.notes.map((n) =>
            n.id === id ? { ...n, text, updatedAt: new Date().toISOString() } : n,
          ),
        })),

      removeNote: (id) =>
        set((state) => ({ notes: state.notes.filter((n) => n.id !== id) })),

      setNotesPanelOpen: (notesPanelOpen) => set({ notesPanelOpen }),

      updateTranscriptLine: (lineIndex, patch) =>
        set((state) => {
          if (!state.transcript) return state;
          return {
            transcript: {
              ...state.transcript,
              lines: state.transcript.lines.map((line) =>
                line.index === lineIndex ? { ...line, ...patch } : line,
              ),
            },
          };
        }),

      setDiagramName: (name) => set({ diagramName: name }),

      loadDiagram: (elements, connections, name, transcript, styleConfig, notes, episode) => {
        documentWillBeReplaced();
        // Orphan sweep: clear attachedTo on qualifiers whose connectionId is
        // no longer valid. Pure helper so it's testable without DOM.
        const sweptElements = normalizeContainers(sweepOrphanedQualifiers(elements, connections));

        // Auto-size all elements on load to ensure content fits
        const sizedElements = sweptElements.map((el) => {
          const autoSize = getAutoSize(el);
          return { ...el, size: autoSize };
        });
        set({
          elements: sizedElements,
          connections,
          selectedIds: [],
          diagramName: name || DEFAULT_DIAGRAM_NAME,
          transcript: transcript ?? null,
          notes: Array.isArray(notes) ? notes : [],
          episode: episode ?? {},
          // v1.2 files have no styleConfig — apply the FROZEN migration defaults.
          // v1.3/v1.4 files have the old `otherSubtypes` shape; normalize moves it
          // into `subtypes.other` and seeds empty action/question buckets.
          // v1.5+ files pass through unchanged.
          // Every file then gets the v1.8 subtype-style migration (Displays →
          // white ellipse) unless it already carries a subtype style.
          styleConfig: applySubtypeStyleMigration(
            styleConfig ? normalizeStyleConfig(styleConfig) : createV1_2_MigrationDefaults(),
          ),
        });
      },

      loadImportedDiagram: (elements, connections, name) => {
        get().loadDiagram(elements, connections, name, null, createCurrentDefaults());
      },

      clearDiagram: () => {
        documentWillBeReplaced();
        set((state) => ({
          diagramName: DEFAULT_DIAGRAM_NAME,
          elements: [],
          connections: [],
          selectedIds: [],
          zoom: 1,
          panX: 0,
          panY: 0,
          legendConfig: { visible: false, position: { x: 50, y: 50 } },
          transcript: state.transcript, // preserved intentionally
          styleConfig: createCurrentDefaults(),
          notes: [],
          episode: {},
        }));
      },
    }),
    {
      // Track elements, connections, and styleConfig for undo/redo
      partialize: (state) => ({
        elements: state.elements,
        connections: state.connections,
        styleConfig: state.styleConfig,
      }),
      limit: 50,
    }
  )
);

// Export temporal store for undo/redo access
export const useTemporalStore = () => useDiagramStore.temporal.getState();
