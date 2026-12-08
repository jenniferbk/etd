import { useMemo } from 'react';
import { Group, Rect, Ellipse, Text, Path } from 'react-konva';
import { generateCloudPath } from '../../../utils/cloudPath';
import Konva from 'konva';
import type { ArgumentElement } from '../../../types';
import { EmbeddedImage } from './EmbeddedImage';
import { imageAreaHeight } from '../../../utils/imageLayout';
import { NoteBadge } from './NoteBadge';
import { useDiagramStore } from '../../../store';
import { resolveArgumentStyle, dashArrayForBorderStyle } from '../../../utils/styleResolver';
import { getClaimRole, deriveClaimLabel } from '../../../utils/claimRoleDerivation';
import { computePolylineFor } from '../../../utils/connectionPath';
import { getPointOnPolyline } from '../../../utils/orthogonalRouting';

const CONTAINER_PADDING = 10;
const CONTAINER_TEXT_MAX_WIDTH = 260;

interface ArgumentShapeProps {
  element: ArgumentElement;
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

export function ArgumentShape({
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
}: ArgumentShapeProps) {
  const { position, size, label, content, attribution, image, imageSettings } = element;
  const styleConfig = useDiagramStore((s) => s.styleConfig);
  const connections = useDiagramStore((s) => s.connections);
  const elements = useDiagramStore((s) => s.elements);
  const style = resolveArgumentStyle(element, styleConfig);

  // Live-derived label: a claim wired as data for another claim (or attached
  // as a warrant on another connection) displays "Dataclaim"/"Warrantclaim"
  // instead of "Claim". User-renamed labels are preserved — see
  // deriveClaimLabel for the pattern. Recomputes when connections change.
  const displayLabel = useMemo(() => {
    if (element.argumentType !== 'claim') return label;
    const elementsById = new Map(elements.map((el) => [el.id, el]));
    const role = getClaimRole(element, connections, elementsById);
    return deriveClaimLabel(label, role);
  }, [element, label, connections, elements]);

  // Qualifier-on-connection: when attachedTo is set, snap the rendered position
  // to the parent connection's polyline at attachedTo.position.
  const isAttachedQualifier =
    element.argumentType === 'qualifier' && element.attachedTo !== undefined;
  const isOrphanQualifier =
    element.argumentType === 'qualifier' && element.attachedTo === undefined;

  const attachedCenter = useMemo(() => {
    if (!isAttachedQualifier || !element.attachedTo) return null;
    const parentConn = connections.find((c) => c.id === element.attachedTo!.connectionId);
    if (!parentConn) return null;
    const polyline = computePolylineFor(parentConn, elements, connections);
    if (!polyline) return null;
    return getPointOnPolyline(polyline, element.attachedTo.position);
  }, [isAttachedQualifier, element.attachedTo, connections, elements]);

  // Containers keep their text as a normal-element-sized block at top-left.
  const isContainer = element.isContainer === true && !isAttachedQualifier;
  const containerTextWidth = Math.max(0, Math.min(size.width - 2 * CONTAINER_PADDING, CONTAINER_TEXT_MAX_WIDTH));
  const containerContentHeight = useMemo(() => {
    if (!isContainer || !content) return 0;
    const probe = new Konva.Text({ text: content, width: containerTextWidth, fontSize: 12, wrap: 'word' });
    const h = probe.height();
    probe.destroy();
    return h;
  }, [isContainer, content, containerTextWidth]);

  if (typeof window !== 'undefined' && window.localStorage?.getItem('etd-debug-style-render') === '1') {
    console.log('[etd-style] ArgumentShape', {
      id: element.id, argumentType: element.argumentType, contributor: element.contributor,
      typeStyle: styleConfig.argumentTypes[element.argumentType],
      resolved: { borderShape: style.borderShape, backgroundColor: style.backgroundColor },
    });
  }

  // Format attribution text
  const attributionText = attribution?.speaker || attribution?.timestamp
    ? `${attribution.speaker || ''}${attribution.speaker && attribution.timestamp ? ' @ ' : ''}${attribution.timestamp || ''}`
    : '';

  // Determine border style from resolver
  const borderColor = style.borderColor;
  const isCloud = style.borderShape === 'cloud';
  const strokeWidth = style.borderWidth;
  const dashArray = dashArrayForBorderStyle(style.borderStyle);

  // Calculate text positioning
  // Cloud shapes inset their interior by the bump radius, so add a bit more padding
  // to keep text off the bumps.
  const padding = isCloud ? 12 : 10;
  const labelHeight = 20;
  const imageArea = imageAreaHeight(imageSettings?.scale ?? 1);

  // Attached qualifier: small auto-sized box centered on the parent polyline.
  // Display text is content (the actual qualifier text like "probably") falling
  // back to label, falling back to "qualifier".
  if (isAttachedQualifier && attachedCenter) {
    const text = content || label || 'qualifier';
    // Rough auto-size width: 7px per char + 16px padding, min 40px.
    const qWidth = Math.max(40, text.length * 7 + 16);
    const qHeight = 24;
    return (
      <Group
        ref={shapeRef}
        x={attachedCenter.x - qWidth / 2}
        y={attachedCenter.y - qHeight / 2}
        draggable={draggable}
        onClick={onSelect}
        onTap={onSelect}
        onDblClick={onDoubleClick}
        onDblTap={onDoubleClick}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragEnd={onDragEnd}
        onContextMenu={onContextMenu}
      >
        <Rect
          width={qWidth}
          height={qHeight}
          fill={style.backgroundColor}
          stroke={borderColor}
          strokeWidth={2}
          dash={dashArray}
        />
        <Text
          x={8}
          y={6}
          width={qWidth - 16}
          text={text}
          fontSize={11}
          fontStyle="italic"
          fill="#000000"
          align="center"
        />
        {isSelected && (
          <Rect
            width={qWidth + 6}
            height={qHeight + 6}
            x={-3}
            y={-3}
            stroke="#4A90D9"
            strokeWidth={2}
            fill="transparent"
            dash={[5, 3]}
          />
        )}
        {(noteCount ?? 0) > 0 && (
          <NoteBadge x={qWidth - 8} y={-6} count={noteCount ?? 0} onClick={onNoteBadgeClick} />
        )}
      </Group>
    );
  }

  if (isContainer) {
    // Implicit containers draw as a dashed rectangle, never a cloud (approved
    // exception to the cloud rule, containers only).
    const containerDash = isCloud ? dashArrayForBorderStyle('dashed') : dashArray;
    const cornerRadius = style.borderShape === 'rounded' ? 8 : 0;
    const contentY = CONTAINER_PADDING + labelHeight;
    const attributionY = contentY + containerContentHeight + 4;
    const imageY = attributionY + (attributionText ? 16 : 0);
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
        <Rect
          width={size.width}
          height={size.height}
          fill={style.backgroundColor}
          stroke={borderColor}
          strokeWidth={strokeWidth}
          dash={containerDash}
          cornerRadius={cornerRadius}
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
            cornerRadius={cornerRadius ? 10 : 0}
          />
        )}
        <Text
          x={CONTAINER_PADDING}
          y={CONTAINER_PADDING}
          width={containerTextWidth}
          text={displayLabel}
          fontSize={14}
          fontStyle="bold"
          textDecoration="underline"
          fill={borderColor}
        />
        {content && (
          <Text
            x={CONTAINER_PADDING}
            y={contentY}
            width={containerTextWidth}
            text={content}
            fontSize={12}
            fill="#000000"
            wrap="word"
          />
        )}
        {attributionText && (
          <Text
            x={CONTAINER_PADDING}
            y={attributionY}
            width={containerTextWidth}
            text={attributionText}
            fontSize={10}
            fill="#666666"
            fontStyle="italic"
            align="right"
          />
        )}
        {image && (
          <EmbeddedImage
            imageData={image}
            x={CONTAINER_PADDING}
            y={imageY}
            maxWidth={containerTextWidth}
            maxHeight={imageArea}
            scale={imageSettings?.scale ?? 1}
            offsetX={imageSettings?.offsetX ?? 0}
            offsetY={imageSettings?.offsetY ?? 0}
            cropArea={imageSettings?.cropArea}
            elementLabel={displayLabel}
            elementId={element.id}
            isSelected={isSelected}
          />
        )}
        {(noteCount ?? 0) > 0 && (
          <NoteBadge x={size.width - 8} y={-6} count={noteCount ?? 0} onClick={onNoteBadgeClick} />
        )}
      </Group>
    );
  }

  if (isCloud) {
    // Render cloud shape for implicit elements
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
        {/* Cloud shape using bezier curves */}
        <CloudShape
          width={size.width}
          height={size.height}
          stroke={borderColor}
          strokeWidth={strokeWidth}
          fill={style.backgroundColor}
          isSelected={isSelected}
        />
        {/* Label - underlined */}
        <Text
          x={padding}
          y={padding}
          width={size.width - padding * 2}
          text={displayLabel}
          fontSize={14}
          fontStyle="bold"
          textDecoration="underline"
          fill="#000000"
        />
        {/* Content */}
        <Text
          x={padding}
          y={padding + labelHeight}
          width={size.width - padding * 2}
          height={size.height - padding * 2 - labelHeight - (attributionText ? 12 : 0) - (image ? imageArea : 0)}
          text={content}
          fontSize={12}
          fill="#000000"
          wrap="word"
        />
        {/* Embedded Image */}
        {image && (
          <EmbeddedImage
            imageData={image}
            x={padding}
            y={size.height - imageArea - 10 - (attributionText ? 16 : 0)}
            maxWidth={size.width - padding * 2}
            maxHeight={imageArea}
            scale={imageSettings?.scale ?? 1}
            offsetX={imageSettings?.offsetX ?? 0}
            offsetY={imageSettings?.offsetY ?? 0}
            cropArea={imageSettings?.cropArea}
            elementLabel={displayLabel}
            elementId={element.id}
            isSelected={isSelected}
          />
        )}
        {/* Attribution */}
        {attributionText && (
          <Text
            x={padding}
            y={size.height - 16}
            width={size.width - padding * 2}
            text={attributionText}
            fontSize={10}
            fill="#666666"
            fontStyle="italic"
            align="right"
          />
        )}
        {(noteCount ?? 0) > 0 && (
          <NoteBadge x={size.width - 8} y={-6} count={noteCount ?? 0} onClick={onNoteBadgeClick} />
        )}
      </Group>
    );
  }

  // Orphan qualifier override: render in the standard rect path but with a
  // dashed red 2px border + ⚠ marker so the user knows the element needs to
  // be attached to a connection.
  const effectiveBorderColor = isOrphanQualifier ? '#CC0000' : borderColor;
  const effectiveStrokeWidth = isOrphanQualifier ? 2 : strokeWidth;
  const effectiveDashArray = isOrphanQualifier ? [6, 4] : dashArray;

  // Standard rectangle shape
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
      {/* Background */}
      {style.borderShape === 'ellipse' ? (
        <Ellipse
          x={size.width / 2}
          y={size.height / 2}
          radiusX={size.width / 2}
          radiusY={size.height / 2}
          fill={style.backgroundColor}
          stroke={effectiveBorderColor}
          strokeWidth={effectiveStrokeWidth}
          dash={effectiveDashArray}
        />
      ) : (
        <Rect
          width={size.width}
          height={size.height}
          fill={style.backgroundColor}
          stroke={effectiveBorderColor}
          strokeWidth={effectiveStrokeWidth}
          dash={effectiveDashArray}
          cornerRadius={style.borderShape === 'rounded' ? 8 : 0}
        />
      )}
      {/* Orphan qualifier ⚠ marker */}
      {isOrphanQualifier && (
        <Text
          x={size.width - 16}
          y={4}
          text="⚠"
          fontSize={14}
          fill="#CC0000"
        />
      )}
      {/* Selection indicator */}
      {isSelected && (
        style.borderShape === 'ellipse' ? (
          <Ellipse
            x={size.width / 2}
            y={size.height / 2}
            radiusX={size.width / 2 + 4}
            radiusY={size.height / 2 + 4}
            stroke="#4A90D9"
            strokeWidth={2}
            fill="transparent"
            dash={[5, 3]}
          />
        ) : (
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
        )
      )}
      {/* Label - underlined */}
      <Text
        x={padding}
        y={padding}
        width={size.width - padding * 2}
        text={displayLabel}
        fontSize={14}
        fontStyle="bold"
        textDecoration="underline"
        fill={borderColor}
      />
      {/* Content */}
      <Text
        x={padding}
        y={padding + labelHeight}
        width={size.width - padding * 2}
        height={size.height - padding * 2 - labelHeight - (attributionText ? 12 : 0) - (image ? imageArea : 0)}
        text={content}
        fontSize={12}
        fill="#000000"
        wrap="word"
      />
      {/* Embedded Image */}
      {image && (
        <EmbeddedImage
          imageData={image}
          x={padding}
          y={size.height - imageArea - 10 - (attributionText ? 16 : 0)}
          maxWidth={size.width - padding * 2}
          maxHeight={imageArea}
          scale={imageSettings?.scale ?? 1}
          offsetX={imageSettings?.offsetX ?? 0}
          offsetY={imageSettings?.offsetY ?? 0}
          cropArea={imageSettings?.cropArea}
          elementLabel={displayLabel}
          elementId={element.id}
          isSelected={isSelected}
        />
      )}
      {/* Attribution */}
      {attributionText && (
        <Text
          x={padding}
          y={size.height - 16}
          width={size.width - padding * 2}
          text={attributionText}
          fontSize={10}
          fill="#666666"
          fontStyle="italic"
          align="right"
        />
      )}
      {(noteCount ?? 0) > 0 && (
        <NoteBadge x={size.width - 8} y={-6} count={noteCount ?? 0} onClick={onNoteBadgeClick} />
      )}
    </Group>
  );
}

interface CloudShapeProps {
  width: number;
  height: number;
  stroke: string;
  strokeWidth: number;
  fill: string;
  isSelected: boolean;
}

const SELECTION_INFLATE = 0.08;

function CloudShape({
  width,
  height,
  stroke,
  strokeWidth,
  fill,
  isSelected,
}: CloudShapeProps) {
  const cloudPath = generateCloudPath(width, height);

  return (
    <>
      <Path
        data={cloudPath}
        fill={fill}
        stroke={stroke}
        strokeWidth={strokeWidth}
      />
      {isSelected && (
        <Path
          data={cloudPath}
          scaleX={1 + SELECTION_INFLATE}
          scaleY={1 + SELECTION_INFLATE}
          x={-(width * SELECTION_INFLATE) / 2}
          y={-(height * SELECTION_INFLATE) / 2}
          stroke="#4A90D9"
          strokeWidth={2}
          dash={[5, 3]}
          fill=""
        />
      )}
    </>
  );
}
