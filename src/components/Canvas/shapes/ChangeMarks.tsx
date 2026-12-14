import { Group, Rect, Text } from 'react-konva';
import type { Connection, DiagramElement } from '../../../types';
import { markBox } from './qualifierBox';
import { changeTag } from '../../Rounds/roundLabels';
import { useChangeMarks } from '../../Rounds/useChangeMarks';
import { REVIEW_RING_NAME } from '../../../utils/exportHideNodes';
import { theme } from '../../../utils/theme';

const PAD = 9;
const TAG_HEIGHT = 16;

/** In a coder's coding copy, an amber dashed outline and a "New" or
 *  "Changed" tag on each master element changed since the coder last
 *  checked it. Canvas-only: never hit by clicks, hidden from every export. */
export function ChangeMarks({ elements, connections }: { elements: DiagramElement[]; connections: Connection[] }) {
  const marks = useChangeMarks();
  if (!marks || marks.changes.length === 0) return null;
  const byId = new Map(elements.map((e) => [e.id, e]));
  return (
    <>
      {marks.changes.map((c) => {
        const el = byId.get(c.elementId);
        if (!el || c.status === 'removed') return null;
        const label = changeTag(c.status);
        const tagWidth = label.length * 7 + 12;
        const box = markBox(el, elements, connections);
        const x = box.x - PAD;
        const y = box.y - PAD;
        return (
          <Group key={c.elementId} name={REVIEW_RING_NAME} listening={false}>
            <Rect
              x={x}
              y={y}
              width={box.width + PAD * 2}
              height={box.height + PAD * 2}
              stroke={theme.colors.warning}
              strokeWidth={2}
              dash={[6, 4]}
              cornerRadius={10}
            />
            <Rect x={x} y={y - TAG_HEIGHT - 2} width={tagWidth} height={TAG_HEIGHT} fill={theme.colors.warning} cornerRadius={4} />
            <Text
              x={x}
              y={y - TAG_HEIGHT - 2}
              width={tagWidth}
              height={TAG_HEIGHT}
              text={label}
              fontSize={11}
              fontStyle="bold"
              fill="#FFFFFF"
              align="center"
              verticalAlign="middle"
            />
          </Group>
        );
      })}
    </>
  );
}
