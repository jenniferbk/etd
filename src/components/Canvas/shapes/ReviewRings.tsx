import { Group, Rect } from 'react-konva';
import type { DiagramElement } from '../../../types';
import { RING_COLOR } from '../../Rounds/reviewRows';
import { useCanvasReview } from '../../Rounds/useCanvasReview';
import { usePracticeMoves } from '../../Rounds/usePracticeMoves';
import { REVIEW_RING_NAME } from '../../../utils/exportHideNodes';

const RING_STROKE = 3;
// Clear of the move's own border and the selection box drawn on its bounds.
const RING_PAD = 5;

interface ReviewRingsProps {
  elements: DiagramElement[];
}

/** In review mode, and while coding a practice round, a green, orange or
 *  gray ring just outside each responsive move. Canvas-only: never hit by
 *  clicks, hidden from every export. */
export function ReviewRings({ elements }: ReviewRingsProps) {
  const review = useCanvasReview();
  const practice = usePracticeMoves();
  const moves = review?.moves ?? practice?.moves;
  if (!moves) return null;
  const byId = new Map(elements.map((e) => [e.id, e]));
  return (
    <>
      {moves.map((m) => {
        const el = byId.get(m.moveId);
        if (!el) return null;
        return (
          <Group key={m.moveId} name={REVIEW_RING_NAME} listening={false}>
            <Rect
              x={el.position.x - RING_PAD}
              y={el.position.y - RING_PAD}
              width={el.size.width + RING_PAD * 2}
              height={el.size.height + RING_PAD * 2}
              stroke={RING_COLOR[m.agreement.status]}
              strokeWidth={RING_STROKE}
              cornerRadius={8}
            />
          </Group>
        );
      })}
    </>
  );
}
