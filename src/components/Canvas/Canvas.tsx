import { useRef, useCallback, useEffect, useMemo, useState } from 'react';
import { Stage, Layer, Transformer } from 'react-konva';
import type Konva from 'konva';
import { ArrowLeft } from 'lucide-react';
import { useDiagramStore } from '../../store';
import { theme } from '../../utils/theme';
import { ArgumentShape } from './shapes/ArgumentShape';
import { PresenceOutlines } from './shapes/PresenceOutlines';
import { ReviewRings } from './shapes/ReviewRings';
import { LiveCursors } from './shapes/LiveCursors';
import { getLiveSession } from '../../live/liveSession';
import { TeacherSupportShape } from './shapes/TeacherSupportShape';
import { SupportShape } from './shapes/SupportShape';
import { ConnectionArrow } from './shapes/Arrow';
import { computePolylineFor } from '../../utils/connectionPath';
import { canAttachToConnection } from '../../utils/connectionAttachment';
import { resolveArrowhead } from '../../utils/arrowhead';
import { computeWheelTransform } from '../../utils/canvasWheel';
import {
  hitTestPolyline,
  tForPointOnPolyline,
  getPointOnPolyline,
} from '../../utils/orthogonalRouting';
import { useToastStore } from '../../store/toastStore';
import { useCloudStore } from '../../store/cloudStore';
import { useDiagramMode, usePermissions } from '../../store/roundStore';
import { contextMenuItemsFor } from '../../rounds/gating';
import { isArgumentElement, isSupportElement, isTeacherSupportElement, isInfoBoxElement, type ContributorType, type DiagramElement } from '../../types';
import type {
  ArgumentType, SupportType, SupportSubtype, SupportContributor,
  ArgumentElement, SupportElement,
} from '../../types';
import { InfoBoxShape } from './shapes/InfoBoxShape';
import { ContextMenu } from './ContextMenu';
import { CodeMovePopover } from './CodeMovePopover';
import { Legend } from './shapes/Legend';
import { SelectionRect } from './SelectionRect';
import { useMarqueeSelection } from '../../hooks/useMarqueeSelection';
import { InlineEditor } from './InlineEditor';
import { ClusterHalo } from './shapes/ClusterHalo';
import { computeCluster } from '../../utils/clusters';
import type { Cluster } from '../../utils/clusters';
import { countNotesByAnchor } from '../../utils/noteAnchors';
import {
  containerDragIds, dropLinkCandidates, isContainerElement, splitForRender,
} from '../../utils/containers';

interface ContextMenuState {
  visible: boolean;
  x: number;
  y: number;
  elementId: string;
  elementType: 'argument' | 'support' | 'teacherSupport' | 'infoBox' | 'connection';
}

interface CanvasProps {
  connectMode: boolean;
  onConnectionStart: (id: string) => void;
  connectingFrom: string | null;
}

export function Canvas({ connectMode: connectModeProp, onConnectionStart, connectingFrom }: CanvasProps) {
  // The open diagram's edit permissions (a diagram in a coding round):
  // without `content` nothing can be added, removed, connected or retyped;
  // without `layout` nothing moves; with layout only, a move is a plain
  // position change, never a re-link or container change, so the server
  // accepts it.
  const perms = usePermissions();
  const layoutOnly = perms.layout && !perms.content;
  const menuItems = contextMenuItemsFor(perms);
  const connectMode = connectModeProp && perms.content;
  const stageRef = useRef<Konva.Stage>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const transformerRef = useRef<Konva.Transformer>(null);
  const shapeRefs = useRef<Map<string, Konva.Group>>(new Map());
  // Sticky drag: the dragged argument's start position plus every node it
  // carries (cluster supports, or a container's members and supports).
  const stickyDragRef = useRef<{
    startPositions: Map<string, { x: number; y: number }>;
    carriedNodes: Map<string, Konva.Node>;
  } | null>(null);
  const [stageSize, setStageSize] = useState({ width: 800, height: 600 });
  const [hoveredArrowId, setHoveredArrowId] = useState<string | null>(null);
  const [isPanMode, setIsPanMode] = useState(false);
  const [draggingSupportId, setDraggingSupportId] = useState<string | null>(null);
  // Live position of the dragged support during drag (Konva node position,
  // not yet committed to the store). Drives drag-halo recompute on each frame.
  const [draggingSupportPos, setDraggingSupportPos] = useState<{ x: number; y: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    visible: false,
    x: 0,
    y: 0,
    elementId: '',
    elementType: 'argument',
  });

  // "Code move…" popover, opened from the context menu at the menu's position.
  const [codeMove, setCodeMove] = useState<{ elementId: string; x: number; y: number } | null>(null);
  const closeCodeMove = useCallback(() => setCodeMove(null), []);

  // Inline editing state
  const [editingElement, setEditingElement] = useState<DiagramElement | null>(null);

  // Marquee selection
  const { marqueeState, startMarquee, updateMarquee, endMarquee, cancelMarquee } = useMarqueeSelection();

  // Handle Space key for pan mode
  useEffect(() => {
    const isInputFocused = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      return (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target.isContentEditable
      );
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isInputFocused(e)) return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setIsPanMode(true);
        cancelMarquee();
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsPanMode(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [cancelMarquee]);

  const {
    elements,
    connections,
    zoom,
    panX,
    panY,
    selectedIds,
    legendConfig,
    setZoom,
    setPan,
    setSelectedIds,
    clearSelection,
    moveElement,
    moveAndLink,
    moveCluster,
    resizeElement,
    updateElement,
    addConnection,
    removeElement,
    removeConnection,
    setConnectionType,
    setConnectionArrowhead,
    setContainer,
    straightenConnection,
    duplicateElements,
    bringToFront,
    sendToBack,
    changeContributor,
    convertToArgument,
    convertToSupport,
    moveLegend,
    addElement,
  } = useDiagramStore();

  const notes = useDiagramStore((s) => s.notes);
  const setNotesPanelOpen = useDiagramStore((s) => s.setNotesPanelOpen);
  // No note badges in a coding copy: shared notes are hidden there (spec §3.5).
  const coding = useDiagramMode() === 'coding';
  const noteCounts = useMemo(() => (coding ? new Map<string, number>() : countNotesByAnchor(notes)), [coding, notes]);
  const handleNoteBadgeClick = useCallback(
    (id: string) => {
      setSelectedIds([id]);
      setNotesPanelOpen(true);
    },
    [setSelectedIds, setNotesPanelOpen],
  );

  // Track the container's actual size via ResizeObserver. Fires on any layout
  // change — window resize, sibling panel collapse, full-screen toggle —
  // not just window-level events.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      setStageSize({ width: el.offsetWidth, height: el.offsetHeight });
      useDiagramStore.getState().setViewportSize(el.offsetWidth, el.offsetHeight);
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Attach transformer to selected elements
  useEffect(() => {
    if (!transformerRef.current) return;

    // Get all selected element shapes (not connections)
    const selectedNodes: Konva.Node[] = [];
    selectedIds.forEach((id) => {
      const node = shapeRefs.current.get(id);
      if (node) {
        selectedNodes.push(node);
      }
    });

    transformerRef.current.nodes(selectedNodes);
    // Re-measure: setting the same nodes doesn't refresh the box when a
    // selected element's size changed from outside a drag (e.g. image scale).
    transformerRef.current.forceUpdate();
    transformerRef.current.getLayer()?.batchDraw();
  }, [selectedIds, elements]);

  // Register shape ref callback
  const registerShapeRef = useCallback((id: string, node: Konva.Group | null) => {
    if (node) {
      shapeRefs.current.set(id, node);
    } else {
      shapeRefs.current.delete(id);
    }
  }, []);

  // Handle transform end (resize)
  const handleTransformEnd = useCallback(
    (id: string, node: Konva.Group) => {
      const scaleX = node.scaleX();
      const scaleY = node.scaleY();

      // Get the element to find its current size
      const element = elements.find((el) => el.id === id);
      if (!element) return;

      // Calculate new size based on scale
      const newWidth = Math.max(80, element.size.width * scaleX);
      const newHeight = Math.max(60, element.size.height * scaleY);

      // Reset scale, then commit size and position in one step so a resize
      // never carries container members along.
      node.scaleX(1);
      node.scaleY(1);
      resizeElement(id, { width: newWidth, height: newHeight }, { x: node.x(), y: node.y() }, { layoutOnly });
    },
    [elements, resizeElement, layoutOnly]
  );

  // Handle wheel: two-finger swipe (ctrlKey false) pans, pinch/Ctrl+scroll zooms.
  const handleWheel = useCallback(
    (e: Konva.KonvaEventObject<WheelEvent>) => {
      e.evt.preventDefault();

      const stage = stageRef.current;
      if (!stage) return;
      const pointer = stage.getPointerPosition();
      if (!pointer) return;

      const next = computeWheelTransform({
        ctrlKey: e.evt.ctrlKey,
        deltaX: e.evt.deltaX,
        deltaY: e.evt.deltaY,
        pointer,
        zoom,
        panX,
        panY,
      });

      if (next.zoom !== zoom) setZoom(next.zoom);
      setPan(next.panX, next.panY);
    },
    [zoom, panX, panY, setZoom, setPan]
  );

  // Handle stage click for deselection
  const handleStageClick = useCallback(
    (e: Konva.KonvaEventObject<MouseEvent>) => {
      if (e.target === e.target.getStage()) {
        clearSelection();
        if (connectMode) {
          onConnectionStart('');
        }
      }
    },
    [clearSelection, connectMode, onConnectionStart]
  );

  // Handle mouse down on stage for marquee selection
  const handleStageMouseDown = useCallback(
    (e: Konva.KonvaEventObject<MouseEvent>) => {
      // Only start marquee if clicking on empty stage (not on an element)
      // Don't start marquee if in pan mode or using middle mouse button
      if (e.target === e.target.getStage() && !connectMode && !isPanMode && e.evt.button !== 1) {
        const stage = stageRef.current;
        if (!stage) return;

        const pos = stage.getPointerPosition();
        if (pos) {
          startMarquee(pos.x, pos.y);
        }
      }
    },
    [connectMode, isPanMode, startMarquee]
  );

  // Handle mouse move for marquee selection
  const handleStageMouseMove = useCallback(
    (_e: Konva.KonvaEventObject<MouseEvent>) => {
      if (!marqueeState.isSelecting) return;

      const stage = stageRef.current;
      if (!stage) return;

      const pos = stage.getPointerPosition();
      if (pos) {
        updateMarquee(pos.x, pos.y);
      }
    },
    [marqueeState.isSelecting, updateMarquee]
  );

  // Handle mouse up for marquee selection
  const handleStageMouseUp = useCallback(() => {
    if (!marqueeState.isSelecting) return;

    const selectedIds = endMarquee(elements, zoom, panX, panY);
    if (selectedIds.length > 0) {
      setSelectedIds(selectedIds);
    }
  }, [marqueeState.isSelecting, endMarquee, elements, zoom, panX, panY, setSelectedIds]);

  // Handle element selection (or connection)
  const handleElementSelect = useCallback(
    (id: string, e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
      e.cancelBubble = true;

      // If in connect mode and we have a source, create the connection
      if (connectMode && connectingFrom && connectingFrom !== id) {
        addConnection({
          id: `conn-${Date.now()}`,
          from: connectingFrom,
          to: id,
          type: 'support',
        });
        onConnectionStart(''); // Clear connecting state
        return;
      }

      // If in connect mode, start a connection
      if (connectMode) {
        onConnectionStart(id);
        return;
      }

      // Normal selection
      if (e.evt.shiftKey) {
        if (selectedIds.includes(id)) {
          setSelectedIds(selectedIds.filter((sid) => sid !== id));
        } else {
          setSelectedIds([...selectedIds, id]);
        }
      } else {
        setSelectedIds([id]);
      }
    },
    [connectMode, connectingFrom, selectedIds, setSelectedIds, addConnection, onConnectionStart]
  );

  // Handle arrow click - for attaching warrants/backings/implicit/rebuttals
  // to arrows. When a qualifier sits on the clicked connection near the click
  // point (within 20px on its center.x), retarget to the qualifier instead —
  // Anna's framework treats the qualifier as the structural attachment when
  // one's present.
  const handleArrowClick = useCallback(
    (connectionId: string, position: number, point: { x: number; y: number }) => {
      if (connectMode && connectingFrom) {
        const NEAR_QUALIFIER_PX = 20;
        const nearbyQualifier = elements.find((el) => {
          if (!isArgumentElement(el)) return false;
          if (el.argumentType !== 'qualifier') return false;
          if (!el.attachedTo || el.attachedTo.connectionId !== connectionId) return false;
          // The qualifier's stored top-left + width/2 is its center.x.
          const qCenterX = el.position.x + el.size.width / 2;
          return Math.abs(qCenterX - point.x) <= NEAR_QUALIFIER_PX;
        });

        addConnection({
          id: `conn-${Date.now()}`,
          from: connectingFrom,
          to: nearbyQualifier ? nearbyQualifier.id : { connectionId, position },
          type: 'support',
        });
        onConnectionStart(''); // Clear connecting state
      }
    },
    [connectMode, connectingFrom, addConnection, onConnectionStart, elements]
  );

  // Handle arrow hover
  const handleArrowHover = useCallback((arrowId: string | null) => {
    setHoveredArrowId(arrowId);
  }, []);

  // Handle connection selection
  const handleConnectionSelect = useCallback(
    (id: string, e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
      e.cancelBubble = true;
      if (!connectMode) {
        setSelectedIds([id]);
      }
    },
    [setSelectedIds, connectMode]
  );

  // Handle element drag end
  const handleElementDragEnd = useCallback(
    (id: string, e: Konva.KonvaEventObject<DragEvent>) => {
      const x = e.target.x();
      const y = e.target.y();
      moveElement(id, { x, y }, { excludeMemberIds: selectedIds, layoutOnly });
    },
    [moveElement, selectedIds, layoutOnly]
  );

  const handleArgumentDragStart = useCallback(
    (id: string) => {
      // Suppress sticky-group when this argument is part of a multi-selection.
      if (selectedIds.length > 1 && selectedIds.includes(id)) {
        stickyDragRef.current = null;
        return;
      }
      const dragged = elements.find((el) => el.id === id);
      let carriedIds: string[];
      if (dragged && isContainerElement(dragged)) {
        carriedIds = containerDragIds(elements, id).filter((cid) => cid !== id);
      } else {
        const cluster = computeCluster(elements, id);
        if (!cluster) {
          stickyDragRef.current = null;
          return;
        }
        carriedIds = cluster.supports.map((s) => s.id);
      }
      const byId = new Map(elements.map((el) => [el.id, el]));
      const startPositions = new Map<string, { x: number; y: number }>();
      const carriedNodes = new Map<string, Konva.Node>();
      for (const cid of [id, ...carriedIds]) {
        const el = byId.get(cid);
        if (el) startPositions.set(cid, { ...el.position });
      }
      for (const cid of carriedIds) {
        const node = shapeRefs.current.get(cid);
        if (node) carriedNodes.set(cid, node);
      }
      stickyDragRef.current = { startPositions, carriedNodes };
    },
    [elements, selectedIds]
  );

  const handleArgumentDragMove = useCallback(
    (id: string, e: Konva.KonvaEventObject<DragEvent>) => {
      // Attached qualifier: slide along the parent polyline; if cursor leaves
      // the 40px band, snap back to the polyline so the element stays on the
      // line during drag.
      const el = elements.find((x) => x.id === id);
      if (
        el && isArgumentElement(el) &&
        el.argumentType === 'qualifier' &&
        el.attachedTo
      ) {
        const parentConn = connections.find((c) => c.id === el.attachedTo!.connectionId);
        const polyline = parentConn ? computePolylineFor(parentConn, elements, connections) : null;
        if (!polyline) return;
        const node = e.target;
        // node.x/y is the top-left of the Group (size 60x24 for default attached qualifier).
        const cursor = { x: node.x() + el.size.width / 2, y: node.y() + el.size.height / 2 };
        if (!hitTestPolyline(cursor, polyline, 40)) {
          // Snap back to current attachedTo position.
          const snapCenter = getPointOnPolyline(polyline, el.attachedTo.position);
          node.position({ x: snapCenter.x - el.size.width / 2, y: snapCenter.y - el.size.height / 2 });
          e.target.getLayer()?.batchDraw();
          return;
        }
        const newT = tForPointOnPolyline(cursor, polyline);
        const newCenter = getPointOnPolyline(polyline, newT);
        node.position({ x: newCenter.x - el.size.width / 2, y: newCenter.y - el.size.height / 2 });
        e.target.getLayer()?.batchDraw();
        return;
      }

      const cache = stickyDragRef.current;
      if (!cache) return;
      const argStart = cache.startPositions.get(id);
      if (!argStart) return;
      const delta = { x: e.target.x() - argStart.x, y: e.target.y() - argStart.y };
      for (const [carriedId, node] of cache.carriedNodes) {
        const start = cache.startPositions.get(carriedId);
        if (!start) continue;
        node.position({ x: start.x + delta.x, y: start.y + delta.y });
      }
      e.target.getLayer()?.batchDraw();
    },
    [elements, connections]
  );

  const handleArgumentDragEnd = useCallback(
    (id: string, e: Konva.KonvaEventObject<DragEvent>) => {
      const el = elements.find((x) => x.id === id);
      const finalArg = { x: e.target.x(), y: e.target.y() };

      // Attached qualifier: commit new attachedTo.position based on final cursor.
      // (Not draggable while layout-only: its place on the line is content.)
      if (
        !layoutOnly &&
        el && isArgumentElement(el) &&
        el.argumentType === 'qualifier' &&
        el.attachedTo
      ) {
        const parentConn = connections.find((c) => c.id === el.attachedTo!.connectionId);
        const polyline = parentConn ? computePolylineFor(parentConn, elements, connections) : null;
        if (!polyline) {
          stickyDragRef.current = null;
          return;
        }
        const cursor = { x: finalArg.x + el.size.width / 2, y: finalArg.y + el.size.height / 2 };
        const newT = hitTestPolyline(cursor, polyline, 40)
          ? tForPointOnPolyline(cursor, polyline)
          : el.attachedTo.position;
        const newCenter = getPointOnPolyline(polyline, newT);
        updateElement(id, {
          attachedTo: { connectionId: el.attachedTo.connectionId, position: newT },
          position: { x: newCenter.x - el.size.width / 2, y: newCenter.y - el.size.height / 2 },
        } as Partial<DiagramElement>);
        stickyDragRef.current = null;
        return;
      }

      // Orphan qualifier: try to attach by hit-testing against all connections.
      if (
        !layoutOnly &&
        el && isArgumentElement(el) &&
        el.argumentType === 'qualifier' &&
        !el.attachedTo
      ) {
        const cursor = { x: finalArg.x + el.size.width / 2, y: finalArg.y + el.size.height / 2 };
        for (const conn of connections) {
          const polyline = computePolylineFor(conn, elements, connections);
          if (!polyline) continue;
          if (hitTestPolyline(cursor, polyline, 12)) {
            const t = tForPointOnPolyline(cursor, polyline);
            const center = getPointOnPolyline(polyline, t);
            updateElement(id, {
              attachedTo: { connectionId: conn.id, position: t },
              position: { x: center.x - el.size.width / 2, y: center.y - el.size.height / 2 },
            } as Partial<DiagramElement>);
            stickyDragRef.current = null;
            return;
          }
        }
        // No hit — free reposition (existing orphan behavior).
        moveElement(id, finalArg);
        stickyDragRef.current = null;
        return;
      }

      const cache = stickyDragRef.current;
      if (!cache) {
        // Fallback to single-element move (multi-select case or no cluster).
        // Konva already moved the other selected nodes; a container must not
        // shift those members again.
        moveElement(id, finalArg, { excludeMemberIds: selectedIds, layoutOnly });
        return;
      }
      const argStart = cache.startPositions.get(id)!;
      const delta = { x: finalArg.x - argStart.x, y: finalArg.y - argStart.y };
      moveCluster(cache.startPositions, delta, { layoutOnly });
      stickyDragRef.current = null;
    },
    [elements, connections, selectedIds, moveElement, moveCluster, updateElement, layoutOnly]
  );

  const handleSupportDragStart = useCallback((id: string) => {
    const sup = elements.find((e) => e.id === id);
    if (!sup) return;
    setDraggingSupportId(id);
    setDraggingSupportPos({ ...sup.position });
  }, [elements]);

  const handleSupportDragMove = useCallback((_id: string, e: Konva.KonvaEventObject<DragEvent>) => {
    setDraggingSupportPos({ x: e.target.x(), y: e.target.y() });
  }, []);

  const handleSupportDragEnd = useCallback((id: string, e: Konva.KonvaEventObject<DragEvent>) => {
    const finalPos = { x: e.target.x(), y: e.target.y() };
    setDraggingSupportId(null);
    setDraggingSupportPos(null);

    const support = elements.find((el) => el.id === id);
    // Layout only: a plain move; linking to an argument is a content change.
    if (!support || support.type !== 'support' || layoutOnly) {
      moveElement(id, finalPos, { layoutOnly });
      return;
    }

    // Sticky link: do not auto-suggest if already linked.
    if ((support as SupportElement).associatedWith) {
      moveElement(id, finalPos);
      return;
    }

    // Single BFS from the dropped support's would-be position (walls at
    // arguments). A support dropped inside a container links to what it
    // touches inside, not to the container that merely surrounds it.
    const candidates = dropLinkCandidates(elements, id, finalPos);
    if (candidates.size === 1) {
      const argId = candidates.values().next().value as string;
      moveAndLink(id, finalPos, argId);
    } else {
      moveElement(id, finalPos);
    }
  }, [elements, moveElement, moveAndLink, layoutOnly]);

  // Handle context menu (right-click)
  const handleContextMenu = useCallback(
    (id: string, elementType: ContextMenuState['elementType'], e: Konva.KonvaEventObject<PointerEvent>) => {
      e.evt.preventDefault();
      e.cancelBubble = true;

      // Get position relative to the container
      const containerRect = containerRef.current?.getBoundingClientRect();
      if (!containerRect) return;

      // Nothing to offer (e.g. a connection while coding): no empty menu.
      if (!menuItems.edit && !menuItems.layout && (elementType === 'connection' || elementType === 'infoBox')) {
        if (!selectedIds.includes(id)) setSelectedIds([id]);
        return;
      }

      setContextMenu({
        visible: true,
        x: e.evt.clientX,
        y: e.evt.clientY,
        elementId: id,
        elementType,
      });

      // Select the element if not already selected
      if (!selectedIds.includes(id)) {
        setSelectedIds([id]);
      }
    },
    [selectedIds, setSelectedIds, menuItems.edit, menuItems.layout]
  );

  // Close context menu
  const closeContextMenu = useCallback(() => {
    setContextMenu((prev) => ({ ...prev, visible: false }));
  }, []);

  // Context menu actions
  const handleContextMenuDuplicate = useCallback(() => {
    if (contextMenu.elementId) {
      duplicateElements([contextMenu.elementId]);
    }
  }, [contextMenu.elementId, duplicateElements]);

  const handleContextMenuDelete = useCallback(() => {
    if (contextMenu.elementId) {
      if (contextMenu.elementType === 'connection') {
        removeConnection(contextMenu.elementId);
      } else {
        removeElement(contextMenu.elementId);
      }
    }
  }, [contextMenu.elementId, contextMenu.elementType, removeElement, removeConnection]);

  const contextConnection =
    contextMenu.elementType === 'connection'
      ? connections.find((c) => c.id === contextMenu.elementId)
      : undefined;

  const handleContextMenuToggleCounterclaim = useCallback(() => {
    const conn = connections.find((c) => c.id === contextMenu.elementId);
    if (!conn) return;
    setConnectionType(conn.id, conn.type === 'counterclaim' ? 'support' : 'counterclaim');
  }, [contextMenu.elementId, connections, setConnectionType]);

  const contextArrowheadVisible = useMemo(
    () =>
      contextConnection
        ? resolveArrowhead(contextConnection, new Map(elements.map((el) => [el.id, el])))
        : false,
    [contextConnection, elements],
  );

  const handleContextMenuToggleArrowhead = useCallback(() => {
    if (!contextConnection) return;
    setConnectionArrowhead(contextConnection.id, !contextArrowheadVisible);
  }, [contextConnection, contextArrowheadVisible, setConnectionArrowhead]);

  const handleContextMenuResetArrowhead = useCallback(() => {
    if (!contextConnection) return;
    setConnectionArrowhead(contextConnection.id, undefined);
  }, [contextConnection, setConnectionArrowhead]);

  const contextContainerTarget = useMemo(() => {
    if (contextMenu.elementType !== 'argument') return undefined;
    const el = elements.find((e) => e.id === contextMenu.elementId);
    // Qualifiers never contain, attached or not.
    if (!el || !isArgumentElement(el) || el.argumentType === 'qualifier') return undefined;
    return el;
  }, [contextMenu.elementType, contextMenu.elementId, elements]);

  const handleContextMenuToggleContainer = useCallback(() => {
    if (!contextContainerTarget) return;
    setContainer(contextContainerTarget.id, !contextContainerTarget.isContainer);
  }, [contextContainerTarget, setContainer]);

  const handleContextMenuStraighten = useCallback(() => {
    if (!contextMenu.elementId) return;
    if (!straightenConnection(contextMenu.elementId)) {
      useToastStore.getState().addToast('info', 'This line has no small jogs to straighten.');
    }
  }, [contextMenu.elementId, straightenConnection]);

  const handleContextMenuBringToFront = useCallback(() => {
    if (contextMenu.elementId) {
      bringToFront(contextMenu.elementId);
    }
  }, [contextMenu.elementId, bringToFront]);

  const handleContextMenuSendToBack = useCallback(() => {
    if (contextMenu.elementId) {
      sendToBack(contextMenu.elementId);
    }
  }, [contextMenu.elementId, sendToBack]);

  const handleContextMenuChangeContributor = useCallback(
    (contributor: ContributorType) => {
      if (contextMenu.elementId) {
        changeContributor(contextMenu.elementId, contributor);
      }
    },
    [contextMenu.elementId, changeContributor]
  );

  const handleContextMenuChangeSupportContributor = useCallback(
    (contributor: SupportContributor) => {
      if (contextMenu.elementId) {
        updateElement(contextMenu.elementId, { contributor } as Partial<DiagramElement>);
      }
    },
    [contextMenu.elementId, updateElement]
  );

  const handleContextMenuConvertToArgument = useCallback(
    (argumentType: ArgumentType) => {
      if (!contextMenu.elementId) return;
      const el = elements.find((e) => e.id === contextMenu.elementId);
      if (!el) return;
      if (el.type === 'argument') {
        updateElement(contextMenu.elementId, { argumentType } as Partial<DiagramElement>);
      } else {
        convertToArgument(contextMenu.elementId, argumentType);
      }
    },
    [contextMenu.elementId, elements, updateElement, convertToArgument]
  );

  // Cross-group only: argument → responsive move. A move's own type is set
  // with "Code move…".
  const handleContextMenuConvertToSupport = useCallback(
    (supportType: SupportType) => {
      if (contextMenu.elementId) convertToSupport(contextMenu.elementId, supportType);
    },
    [contextMenu.elementId, convertToSupport]
  );

  const handleContextMenuShowInData = useCallback(() => {
    if (contextMenu.elementId) useCloudStore.getState().showInData(contextMenu.elementId);
  }, [contextMenu.elementId]);

  const handleContextMenuCodeMove = useCallback(() => {
    setCodeMove({ elementId: contextMenu.elementId, x: contextMenu.x, y: contextMenu.y });
  }, [contextMenu.elementId, contextMenu.x, contextMenu.y]);

  // Handle double-click for inline editing
  const handleElementDoubleClick = useCallback(
    (element: DiagramElement) => {
      if (perms.content) setEditingElement(element);
    },
    [perms.content]
  );

  // Handle inline edit save
  const handleInlineEditSave = useCallback(
    (id: string, content: string) => {
      updateElement(id, { content });
      setEditingElement(null);
    },
    [updateElement]
  );

  // Handle inline edit cancel
  const handleInlineEditCancel = useCallback(() => {
    setEditingElement(null);
  }, []);

  // Convert a browser-pixel drop location to Konva canvas coordinates.
  const clientPointToCanvas = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      if (!containerRef.current) return { x: 0, y: 0 };
      const rect = containerRef.current.getBoundingClientRect();
      const stageX = clientX - rect.left;
      const stageY = clientY - rect.top;
      return {
        x: (stageX - panX) / zoom,
        y: (stageY - panY) / zoom,
      };
    },
    [panX, panY, zoom],
  );

  const generateId = () =>
    `elem-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    // Without content permission nothing can be added, so nothing may drop.
    if (!perms.content) return;
    if (
      e.dataTransfer.types.includes('application/x-etd-transcript-line') ||
      e.dataTransfer.types.includes('application/x-etd-qualifier')
    ) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  }, [perms.content]);

  const addToast = useToastStore((s) => s.addToast);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!perms.content) return;
      // Qualifier-on-connection drop. Must land on a connection line; off-line
      // drops are rejected with a toast (no orphan creation via this path).
      const qualifierFlag = e.dataTransfer.getData('application/x-etd-qualifier');
      if (qualifierFlag === '1') {
        e.preventDefault();
        const pos = clientPointToCanvas(e.clientX, e.clientY);

        let hit: { connectionId: string; t: number; polyline: number[] } | null = null;
        for (const conn of connections) {
          const polyline = computePolylineFor(conn, elements, connections);
          if (!polyline) continue;
          if (hitTestPolyline(pos, polyline, 12)) {
            hit = {
              connectionId: conn.id,
              t: tForPointOnPolyline(pos, polyline),
              polyline,
            };
            break;
          }
        }

        if (!hit) {
          addToast('warning', 'Qualifiers must be dropped onto a connection line.');
          return;
        }

        const center = getPointOnPolyline(hit.polyline, hit.t);
        const existingCount = elements.filter(
          (el) =>
            el.type === 'argument' &&
            (el as ArgumentElement).argumentType === 'qualifier',
        ).length;

        const newQualifier: ArgumentElement = {
          id: generateId(),
          type: 'argument',
          argumentType: 'qualifier',
          contributor: 'student',
          label: `Qualifier ${existingCount + 1}`,
          content: '',
          position: { x: center.x - 30, y: center.y - 12 },
          size: { width: 60, height: 24 },
          attachedTo: { connectionId: hit.connectionId, position: hit.t },
        };
        addElement(newQualifier);
        return;
      }

      const raw = e.dataTransfer.getData('application/x-etd-transcript-line');
      if (!raw) return;
      e.preventDefault();

      let payload: {
        kind: string;
        transcriptId: string;
        lineIndex: number;
        speaker: string;
        timestamp: string;
        text: string;
        contributor: string;
        objectType: string;
        subtype?: string;
      };
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
      if (payload.kind !== 'transcript-line') return;

      const pos = clientPointToCanvas(e.clientX, e.clientY);
      const attribution = { speaker: payload.speaker, timestamp: payload.timestamp };
      const sourceTranscript = {
        transcriptId: payload.transcriptId,
        lineIndex: payload.lineIndex,
      };

      const isSupport =
        payload.objectType === 'action' ||
        payload.objectType === 'question' ||
        payload.objectType === 'other';

      if (isSupport) {
        // Spec: drag is blocked for support+given/joint/implicit at panel level;
        // defense-in-depth here rejects any stray case.
        if (payload.contributor !== 'teacher' && payload.contributor !== 'student') {
          return;
        }
        const supportType = payload.objectType as SupportType;
        const contributor = payload.contributor as SupportContributor;
        const newElement: SupportElement = {
          id: generateId(),
          type: 'support',
          contributor,
          supportType,
          subtype: supportType === 'other' ? ((payload.subtype as SupportSubtype | undefined) ?? 'displays') : undefined,
          content: payload.text,
          attribution,
          position: pos,
          size: supportType === 'action' ? { width: 140, height: 60 } : { width: 160, height: 50 },
          sourceTranscript,
        };
        addElement(newElement);
        return;
      }

      // Argument path
      const argumentType = payload.objectType as ArgumentType;
      // Count existing elements of this type for the auto-label, matching Palette's pattern.
      const existingCount = elements.filter(
        (el) => el.type === 'argument' && (el as ArgumentElement).argumentType === argumentType,
      ).length;
      const label = `${argumentType.charAt(0).toUpperCase() + argumentType.slice(1)} ${existingCount + 1}`;

      const newElement: ArgumentElement = {
        id: generateId(),
        type: 'argument',
        argumentType,
        contributor: payload.contributor as ArgumentElement['contributor'],
        label,
        content: payload.text,
        attribution,
        position: pos,
        size:
          payload.contributor === 'implicit'
            ? { width: 140, height: 60 }
            : { width: 180, height: 80 },
        sourceTranscript,
      };
      addElement(newElement);
    },
    [clientPointToCanvas, addElement, elements, connections, addToast, perms.content],
  );

  // Cluster halos. Map keyed by argument id so each argument's halo renders at
  // most once. Drag mode wins on tie with select mode.
  const halosToRender = (() => {
    const map = new Map<string, { cluster: Cluster; mode: 'drag' | 'select' }>();

    // 1. Selection halos.
    for (const selId of selectedIds) {
      const sel = elements.find((e) => e.id === selId);
      if (!sel) continue;
      if (isArgumentElement(sel)) {
        const c = computeCluster(elements, sel.id);
        if (c) map.set(sel.id, { cluster: c, mode: 'select' });
      } else if (isSupportElement(sel)) {
        if (sel.associatedWith) {
          const c = computeCluster(elements, sel.associatedWith);
          if (c && !map.has(sel.associatedWith)) {
            map.set(sel.associatedWith, { cluster: c, mode: 'select' });
          }
        }
        for (const el of elements) {
          if (!isArgumentElement(el)) continue;
          if (map.has(el.id)) continue;
          const c = computeCluster(elements, el.id);
          if (!c) continue;
          if (c.supports.some((s) => s.id === sel.id)) {
            map.set(el.id, { cluster: c, mode: 'select' });
          }
        }
      }
    }

    // 2. Sticky-link halo: linked support being dragged.
    if (draggingSupportId) {
      const dragSup = elements.find((e) => e.id === draggingSupportId);
      if (dragSup && isSupportElement(dragSup) && dragSup.associatedWith) {
        const c = computeCluster(elements, dragSup.associatedWith);
        if (c && !map.has(dragSup.associatedWith)) {
          map.set(dragSup.associatedWith, { cluster: c, mode: 'select' });
        }
      }
    }

    // 3. Drag halos: unlinked support being dragged → preview every argument
    //    whose cluster the support's current position would join (single BFS).
    if (draggingSupportId && draggingSupportPos && !layoutOnly) {
      const dragSup = elements.find((e) => e.id === draggingSupportId);
      if (dragSup && isSupportElement(dragSup) && !dragSup.associatedWith) {
        // Same candidates as handleSupportDragEnd, so the preview never
        // promises a link to a container the drop would not make.
        const dragArgIds = dropLinkCandidates(elements, draggingSupportId, draggingSupportPos);
        for (const argId of dragArgIds) {
          // Drag mode wins over select mode on tie.
          const c = computeCluster(elements, argId);
          if (c) map.set(argId, { cluster: c, mode: 'drag' });
        }
      }
    }

    return map;
  })();

  // Determine if we're connecting from an element that may attach to an arrow
  // (warrant / backing / rebuttal / implicit) rather than only to an element.
  const connectingFromElement = connectingFrom
    ? elements.find((el) => el.id === connectingFrom)
    : null;
  const isConnectionAttachment = canAttachToConnection(connectingFromElement);

  // One renderer for every element; containers and others share it so the
  // draw order (containers -> connections -> others) is the only difference.
  const renderElement = (element: DiagramElement) => {
    if (isArgumentElement(element)) {
      return (
        <ArgumentShape
          key={element.id}
          element={element}
          // An attached qualifier's place on its line (attachedTo) is content.
          draggable={perms.layout && !(layoutOnly && element.argumentType === 'qualifier' && element.attachedTo)}
          isSelected={selectedIds.includes(element.id) || connectingFrom === element.id}
          onSelect={(e) => handleElementSelect(element.id, e)}
          onDoubleClick={() => handleElementDoubleClick(element)}
          onDragStart={() => handleArgumentDragStart(element.id)}
          onDragMove={(e) => handleArgumentDragMove(element.id, e)}
          onDragEnd={(e) => handleArgumentDragEnd(element.id, e)}
          shapeRef={(node) => registerShapeRef(element.id, node)}
          onTransformEnd={(node) => handleTransformEnd(element.id, node)}
          onContextMenu={(e) => handleContextMenu(element.id, 'argument', e)}
          noteCount={noteCounts.get(element.id)}
          onNoteBadgeClick={() => handleNoteBadgeClick(element.id)}
        />
      );
    }
    if (isSupportElement(element)) {
      return (
        <SupportShape
          key={element.id}
          element={element}
          draggable={perms.layout}
          isSelected={selectedIds.includes(element.id) || connectingFrom === element.id}
          onSelect={(e) => handleElementSelect(element.id, e)}
          onDoubleClick={() => handleElementDoubleClick(element)}
          onDragStart={() => handleSupportDragStart(element.id)}
          onDragMove={(e) => handleSupportDragMove(element.id, e)}
          onDragEnd={(e) => handleSupportDragEnd(element.id, e)}
          shapeRef={(node) => registerShapeRef(element.id, node)}
          onTransformEnd={(node) => handleTransformEnd(element.id, node)}
          onContextMenu={(e) => handleContextMenu(element.id, 'support', e)}
          noteCount={noteCounts.get(element.id)}
          onNoteBadgeClick={() => handleNoteBadgeClick(element.id)}
        />
      );
    }
    // Deprecated: TeacherSupportElement (for backwards compatibility)
    if (isTeacherSupportElement(element)) {
      return (
        <TeacherSupportShape
          key={element.id}
          element={element}
          draggable={perms.layout}
          isSelected={selectedIds.includes(element.id) || connectingFrom === element.id}
          onSelect={(e) => handleElementSelect(element.id, e)}
          onDoubleClick={() => handleElementDoubleClick(element)}
          onDragEnd={(e) => handleElementDragEnd(element.id, e)}
          shapeRef={(node) => registerShapeRef(element.id, node)}
          onTransformEnd={(node) => handleTransformEnd(element.id, node)}
          onContextMenu={(e) => handleContextMenu(element.id, 'teacherSupport', e)}
          noteCount={noteCounts.get(element.id)}
          onNoteBadgeClick={() => handleNoteBadgeClick(element.id)}
        />
      );
    }
    if (isInfoBoxElement(element)) {
      return (
        <InfoBoxShape
          key={element.id}
          element={element}
          draggable={perms.layout}
          isSelected={selectedIds.includes(element.id)}
          onSelect={(e) => handleElementSelect(element.id, e)}
          onDoubleClick={() => handleElementDoubleClick(element)}
          onDragEnd={(e) => handleElementDragEnd(element.id, e)}
          shapeRef={(node) => registerShapeRef(element.id, node)}
          onTransformEnd={(node) => handleTransformEnd(element.id, node)}
          onContextMenu={(e) => handleContextMenu(element.id, 'infoBox', e)}
          noteCount={noteCounts.get(element.id)}
          onNoteBadgeClick={() => handleNoteBadgeClick(element.id)}
        />
      );
    }
    return null;
  };
  const { containers, others } = splitForRender(elements);

  return (
    <div
      ref={containerRef}
      className={`flex-1 overflow-hidden relative ${connectMode ? 'cursor-crosshair' : isPanMode ? 'cursor-grab' : ''}`}
      style={{ backgroundColor: '#f8f9fa' }}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      onPointerMove={(e) => {
        const session = getLiveSession();
        const stage = stageRef.current;
        const box = containerRef.current?.getBoundingClientRect();
        if (!session || !stage || !box) return;
        // Read the stage itself: during a drag-pan the store's pan lags.
        const scale = stage.scaleX();
        session.sendCursor({
          x: (e.clientX - box.left - stage.x()) / scale,
          y: (e.clientY - box.top - stage.y()) / scale,
        });
      }}
      onPointerLeave={() => getLiveSession()?.sendCursor(null)}
    >
      {/* Status bar for connect mode */}
      {connectMode && (
        <div className="absolute top-16 left-64 z-10 bg-blue-500 text-white px-3 py-1 rounded-b text-sm">
          {connectingFrom
            ? isConnectionAttachment
              ? 'Click an element OR an arrow to attach'
              : 'Click target element'
            : 'Click source element'}
        </div>
      )}

      {/* Pan mode indicator */}
      {isPanMode && (
        <div className="absolute top-16 left-64 z-10 bg-gray-700 text-white px-3 py-1 rounded-b text-sm flex items-center gap-2">
          <span>Pan Mode</span>
          <span className="text-gray-400 text-xs">Release Space to exit</span>
        </div>
      )}

      {/* Empty-state hint — sibling of <Stage>, NEVER a child.
          pointer-events:none so canvas drag/drop is unaffected. */}
      {elements.length === 0 && (
        <div
          className="absolute inset-0 flex items-center justify-center pointer-events-none select-none"
          style={{ zIndex: theme.z.canvasOverlay }}
          aria-hidden="true"
        >
          <div
            className="flex items-center gap-2 text-xs"
            style={{ color: '#aaa' }}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Drag an element from the palette to start. Or import from an image.</span>
          </div>
        </div>
      )}

      <Stage
        ref={stageRef}
        width={stageSize.width}
        height={stageSize.height}
        scaleX={zoom}
        scaleY={zoom}
        x={panX}
        y={panY}
        draggable={!connectMode && isPanMode}
        onWheel={handleWheel}
        onClick={handleStageClick}
        onMouseDown={handleStageMouseDown}
        onMouseMove={handleStageMouseMove}
        onMouseUp={handleStageMouseUp}
        onDragEnd={(e) => {
          if (e.target === e.target.getStage()) {
            setPan(e.target.x(), e.target.y());
          }
        }}
      >
        <Layer>
          {/* Cluster halos render first so they sit behind connections and elements */}
          {Array.from(halosToRender.entries()).map(([argId, { cluster, mode }]) => (
            <ClusterHalo key={`halo-${argId}-${mode}`} cluster={cluster} mode={mode} />
          ))}

          {/* Containers draw first so their fill never hides inner connectors */}
          {containers.map(renderElement)}

          {/* Connections draw behind ordinary elements */}
          {connections.map((connection) => (
            <ConnectionArrow
              key={connection.id}
              connection={connection}
              elements={elements}
              connections={connections}
              isSelected={selectedIds.includes(connection.id)}
              isHovered={hoveredArrowId === connection.id}
              connectModeActive={connectMode && !!connectingFrom && isConnectionAttachment}
              onSelect={(e) => handleConnectionSelect(connection.id, e)}
              onArrowClick={handleArrowClick}
              onHover={handleArrowHover}
              onContextMenu={(e) => handleContextMenu(connection.id, 'connection', e)}
              noteCount={noteCounts.get(connection.id)}
              onNoteBadgeClick={() => handleNoteBadgeClick(connection.id)}
            />
          ))}

          {/* Elements other than containers draw above connections */}
          {others.map(renderElement)}

          {/* Agreement rings around each move (review mode only) */}
          <ReviewRings elements={elements} />

          {/* Teammates' selections (live collaboration) */}
          <PresenceOutlines elements={elements} />
          <LiveCursors zoom={zoom} />

          {/* Transformer for resizing selected elements */}
          <Transformer
            ref={transformerRef}
            boundBoxFunc={(oldBox, newBox) => {
              // Minimum size constraint
              if (newBox.width < 80 || newBox.height < 60) {
                return oldBox;
              }
              return newBox;
            }}
            rotateEnabled={false}
            resizeEnabled={perms.layout}
            keepRatio={false}
            borderStroke="#4A90D9"
            borderStrokeWidth={2}
            anchorStroke="#4A90D9"
            anchorFill="#FFFFFF"
            anchorSize={10}
            anchorCornerRadius={2}
          />

          {/* Legend */}
          {legendConfig.visible && (
            <Legend
              elements={elements}
              connections={connections}
              position={legendConfig.position}
              onDragEnd={moveLegend}
            />
          )}

          {/* Marquee Selection Rectangle */}
          <SelectionRect
            x={marqueeState.startX}
            y={marqueeState.startY}
            width={marqueeState.currentX - marqueeState.startX}
            height={marqueeState.currentY - marqueeState.startY}
            visible={marqueeState.isSelecting}
          />
        </Layer>
      </Stage>

      {/* Context Menu */}
      {contextMenu.visible && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          elementId={contextMenu.elementId}
          elementType={contextMenu.elementType}
          onClose={closeContextMenu}
          onDuplicate={menuItems.edit ? handleContextMenuDuplicate : undefined}
          onDelete={menuItems.edit ? handleContextMenuDelete : undefined}
          onBringToFront={menuItems.layout ? handleContextMenuBringToFront : undefined}
          onSendToBack={menuItems.layout ? handleContextMenuSendToBack : undefined}
          connectionType={contextConnection?.type}
          onToggleCounterclaim={contextConnection && menuItems.edit ? handleContextMenuToggleCounterclaim : undefined}
          arrowheadVisible={contextArrowheadVisible}
          hasArrowheadOverride={contextConnection?.arrowhead !== undefined}
          onToggleArrowhead={contextConnection && menuItems.edit ? handleContextMenuToggleArrowhead : undefined}
          onResetArrowhead={contextConnection && menuItems.edit ? handleContextMenuResetArrowhead : undefined}
          isContainer={contextContainerTarget?.isContainer === true}
          onToggleContainer={contextContainerTarget && menuItems.edit ? handleContextMenuToggleContainer : undefined}
          onStraighten={contextConnection && typeof contextConnection.to === 'string' && menuItems.layout ? handleContextMenuStraighten : undefined}
          onChangeContributor={contextMenu.elementType === 'argument' && menuItems.edit ? handleContextMenuChangeContributor : undefined}
          onChangeSupportContributor={contextMenu.elementType === 'support' && menuItems.edit ? handleContextMenuChangeSupportContributor : undefined}
          onConvertToArgument={
            menuItems.edit &&
            (contextMenu.elementType === 'argument' ||
             contextMenu.elementType === 'support' ||
             contextMenu.elementType === 'teacherSupport')
              ? handleContextMenuConvertToArgument
              : undefined
          }
          onConvertToSupport={contextMenu.elementType === 'argument' && menuItems.edit ? handleContextMenuConvertToSupport : undefined}
          onCodeMove={
            menuItems.codeMove &&
            (contextMenu.elementType === 'support' || contextMenu.elementType === 'teacherSupport')
              ? handleContextMenuCodeMove
              : undefined
          }
          onShowInData={
            // Same condition as the header's Diagram | Data toggle (a library
            // diagram, not a past version).
            (contextMenu.elementType === 'argument' ||
             contextMenu.elementType === 'support' ||
             contextMenu.elementType === 'teacherSupport') &&
            useCloudStore.getState().diagramId !== null &&
            useCloudStore.getState().preview === null
              ? handleContextMenuShowInData
              : undefined
          }
        />
      )}

      {codeMove && (
        <CodeMovePopover
          elementId={codeMove.elementId}
          x={codeMove.x}
          y={codeMove.y}
          onClose={closeCodeMove}
        />
      )}

      {/* Inline Editor */}
      {editingElement && (
        <InlineEditor
          elementId={editingElement.id}
          content={editingElement.content}
          position={editingElement.position}
          size={editingElement.size}
          zoom={zoom}
          panX={panX}
          panY={panY}
          onSave={handleInlineEditSave}
          onCancel={handleInlineEditCancel}
        />
      )}
    </div>
  );
}
