import { Group, Rect, Ellipse, Text } from 'react-konva';
import type Konva from 'konva';
import type { SupportElement } from '../../../types';
import { useDiagramStore } from '../../../store';
import { resolveSupportStyle, dashArrayForBorderStyle, findSubtype } from '../../../utils/styleResolver';
import { NoteBadge } from './NoteBadge';

interface SupportShapeProps {
  element: SupportElement;
  /** False while the open diagram's layout may not change (default true). */
  draggable?: boolean;
  isSelected: boolean;
  onSelect: (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => void;
  onDoubleClick?: () => void;
  onDragStart?: () => void;
  onDragMove?: (e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => void;
  shapeRef?: (node: Konva.Group | null) => void;
  onTransformEnd?: (node: Konva.Group) => void;
  onContextMenu?: (e: Konva.KonvaEventObject<PointerEvent>) => void;
  /** Number of analytic notes anchored to this element (badge hidden when 0/undefined). */
  noteCount?: number;
  onNoteBadgeClick?: () => void;
}

export function SupportShape({
  draggable = true,
  element,
  isSelected,
  onSelect,
  onDoubleClick,
  onDragStart,
  onDragMove,
  onDragEnd,
  shapeRef,
  onTransformEnd,
  onContextMenu,
  noteCount,
  onNoteBadgeClick,
}: SupportShapeProps) {
  const { position, size, content, supportType, subtype, contributor, attribution } = element;

  const styleConfig = useDiagramStore((s) => s.styleConfig);
  const style = resolveSupportStyle(element, styleConfig);
  const dashArray = dashArrayForBorderStyle(style.borderStyle);
  const isEllipse = style.borderShape === 'ellipse';

  if (typeof window !== 'undefined' && window.localStorage?.getItem('etd-debug-style-render') === '1') {
    console.log('[etd-style] SupportShape', {
      id: element.id, supportType, contributor,
      typeStyle: styleConfig.supportTypes[supportType],
      resolved: { borderShape: style.borderShape, backgroundColor: style.backgroundColor },
    });
  }

  const padding = 8;

  // Format attribution text
  const attributionText = attribution?.speaker || attribution?.timestamp
    ? `${attribution.speaker || ''}${attribution.speaker && attribution.timestamp ? ' @ ' : ''}${attribution.timestamp || ''}`
    : '';

  // Contributor label
  const contributorLabel = contributor === 'teacher' ? 'T' : 'S';

  // Build header label (action has no header). Subtypes are now per-supportType:
  // styleConfig.subtypes[supportType]. Both 'question' and 'other' may have subtypes;
  // a question element with no subtype falls back to the type label ("Question").
  const supportTypeLabel = styleConfig.supportTypes[supportType].label;
  const foundSubtype = findSubtype(styleConfig, supportType, subtype);
  const isOrphan = supportType !== 'action' && subtype !== undefined && !foundSubtype;
  const subtypeLabel = supportType !== 'action' && subtype
    ? (foundSubtype?.label ?? '[deleted kind]')
    : null;
  const headerLabel =
    supportType === 'action' ? '' :
    `[${contributorLabel}] ${subtypeLabel ?? supportTypeLabel}`;

  // Shape node: ellipse for action, rounded/plain rect otherwise
  const shapeNode =
    style.borderShape === 'ellipse' ? (
      <>
        <Ellipse
          x={size.width / 2}
          y={size.height / 2}
          radiusX={size.width / 2}
          radiusY={size.height / 2}
          fill={style.backgroundColor}
          stroke={style.borderColor}
          strokeWidth={style.borderWidth}
          dash={dashArray}
        />
        {isSelected && (
          <Ellipse
            x={size.width / 2}
            y={size.height / 2}
            radiusX={size.width / 2 + 4}
            radiusY={size.height / 2 + 4}
            stroke="#4A90D9"
            strokeWidth={2}
            dash={[5, 3]}
          />
        )}
      </>
    ) : (
      <>
        <Rect
          width={size.width}
          height={size.height}
          fill={style.backgroundColor}
          stroke={style.borderColor}
          strokeWidth={style.borderWidth}
          dash={dashArray}
          cornerRadius={style.borderShape === 'rounded' ? 8 : 0}
        />
        {isSelected && (
          <Rect
            width={size.width + 6}
            height={size.height + 6}
            x={-3}
            y={-3}
            stroke="#4A90D9"
            strokeWidth={2}
            fill="transparent"
            dash={[5, 3]}
            cornerRadius={style.borderShape === 'rounded' ? 10 : 0}
          />
        )}
      </>
    );

  return (
    <Group
      ref={shapeRef}
      x={position.x}
      y={position.y}
      draggable={draggable}
      onClick={onSelect}
      onTap={onSelect}
      onDblClick={onDoubleClick}
      onDblTap={onDoubleClick}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
      onTransformEnd={(e) => onTransformEnd?.(e.target as Konva.Group)}
      onContextMenu={onContextMenu}
    >
      {shapeNode}
      {/* Contributor indicator (ellipses without a header; the header already says [T]/[S]) */}
      {isEllipse && headerLabel === '' && (
        <Text
          x={4}
          y={4}
          text={contributorLabel}
          fontSize={10}
          fontStyle="bold"
          fill={style.borderColor}
        />
      )}
      {/* Header label (empty for action) */}
      {headerLabel !== '' && (
        <Text
          x={isEllipse ? padding * 2 : padding}
          y={isEllipse ? size.height * 0.12 : padding}
          width={isEllipse ? size.width - padding * 4 : size.width - padding * 2}
          text={headerLabel}
          fontSize={10}
          fontStyle="bold"
          fill={style.borderColor}
          align={isEllipse ? 'center' : 'left'}
        />
      )}
      {/* Orphan warning marker */}
      {isOrphan && (
        <Text
          x={size.width - 16}
          y={4}
          text="⚠"
          fontSize={14}
          fill="#CC0000"
        />
      )}
      {/* Content */}
      <Text
        x={style.borderShape === 'ellipse' ? padding * 2 : padding}
        y={isEllipse
          ? size.height * (headerLabel !== '' ? 0.25 : 0.15)
          : headerLabel !== '' ? padding + 14 : padding}
        width={style.borderShape === 'ellipse'
          ? size.width - padding * 4
          : size.width - padding * 2}
        height={isEllipse
          ? size.height * ((attributionText ? 0.55 : 0.7) - (headerLabel !== '' ? 0.1 : 0))
          : size.height - padding * 2 - (headerLabel !== '' ? 14 : 0) - (attributionText ? 12 : 0)}
        text={content}
        fontSize={11}
        fill="#000000"
        align={style.borderShape === 'ellipse' ? 'center' : 'left'}
        verticalAlign={style.borderShape === 'ellipse' ? 'middle' : 'top'}
        wrap="word"
      />
      {/* Attribution */}
      {attributionText && (
        <Text
          x={style.borderShape === 'ellipse' ? padding * 2 : padding}
          y={style.borderShape === 'ellipse' ? size.height * 0.72 : size.height - 14}
          width={style.borderShape === 'ellipse'
            ? size.width - padding * 4
            : size.width - padding * 2}
          text={attributionText}
          fontSize={9}
          fill="#666666"
          fontStyle="italic"
          align={style.borderShape === 'ellipse' ? 'center' : 'right'}
        />
      )}
      {(noteCount ?? 0) > 0 && (
        <NoteBadge x={size.width - 8} y={-6} count={noteCount ?? 0} onClick={onNoteBadgeClick} />
      )}
    </Group>
  );
}
