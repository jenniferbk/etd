// Row → canvas: select an element and bring it to the middle of the canvas.
import { useDiagramStore } from '../store';
import { centerOn } from '../live/viewport';
import { readableZoom } from './jump';

/** Select the element, then (once the canvas has laid out and measured
 *  itself) pan so the element sits in the middle of the canvas. `readable`
 *  first zooms a far-out canvas in to 100% ("Show on diagram"). */
export function focusElement(elementId: string, opts?: { readable?: boolean }): void {
  const { setSelectedIds, zoom, setZoom } = useDiagramStore.getState();
  setSelectedIds([elementId]);
  if (opts?.readable) {
    const next = readableZoom(zoom);
    if (next !== zoom) setZoom(next);
  }
  const center = () => {
    const { elements, zoom, viewportSize, setPan } = useDiagramStore.getState();
    const el = elements.find((e) => e.id === elementId);
    if (!el) return;
    const { panX, panY } = centerOn(
      { x: el.position.x + el.size.width / 2, y: el.position.y + el.size.height / 2 },
      zoom,
      viewportSize,
    );
    setPan(panX, panY);
  };
  // Center once the canvas is showing, then once more a frame later: the
  // Properties panel opening for the new selection shortens the canvas.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      center();
      requestAnimationFrame(center);
    }),
  );
}
