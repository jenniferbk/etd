// Where an element is drawn, for overlays (change marks). An attached
// qualifier is drawn as a small auto-sized box centered on its arrow, not at
// its stored position and size (ArgumentShape uses the same geometry).
import type { Connection, DiagramElement } from '../../../types';
import { computePolylineFor } from '../../../utils/connectionPath';
import { getPointOnPolyline } from '../../../utils/orthogonalRouting';

export const QUALIFIER_HEIGHT = 24;

/** Rough auto-size width: 7px per char + 16px padding, min 40px. */
export function qualifierWidth(text: string): number {
  return Math.max(40, text.length * 7 + 16);
}

/** The center of an attached qualifier on its arrow; null if not attached or the arrow is gone. */
export function attachedQualifierCenter(
  element: DiagramElement,
  elements: DiagramElement[],
  connections: Connection[],
): { x: number; y: number } | null {
  if (element.type !== 'argument' || element.argumentType !== 'qualifier' || !element.attachedTo) return null;
  const parent = connections.find((c) => c.id === element.attachedTo!.connectionId);
  if (!parent) return null;
  const polyline = computePolylineFor(parent, elements, connections);
  if (!polyline) return null;
  return getPointOnPolyline(polyline, element.attachedTo.position);
}

/** The box an element occupies on the canvas. */
export function markBox(
  element: DiagramElement,
  elements: DiagramElement[],
  connections: Connection[],
): { x: number; y: number; width: number; height: number } {
  const center = attachedQualifierCenter(element, elements, connections);
  if (center && element.type === 'argument') {
    const width = qualifierWidth(element.content || element.label || 'qualifier');
    return { x: center.x - width / 2, y: center.y - QUALIFIER_HEIGHT / 2, width, height: QUALIFIER_HEIGHT };
  }
  return { x: element.position.x, y: element.position.y, width: element.size.width, height: element.size.height };
}
