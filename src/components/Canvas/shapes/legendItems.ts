import type { StyleConfig, SupportContributor, SupportType } from '../../../types';
import { dashArrayForBorderStyle, resolveSupportStyle } from '../../../utils/styleResolver';

export interface LegendItem {
  label: string;
  color: string;
  fill?: string;
  isDashed?: boolean;
  /** Explicit dash pattern; wins over isDashed. */
  dash?: number[];
  isCloud?: boolean;
  isEllipse?: boolean;
  isLine?: boolean;
}

/** The legend swatch for a responsive move type, drawn the way the diagram's
 *  element styles draw that move (shape, fill, border style; color by contributor). */
export function supportLegendItem(
  supportType: SupportType, contributor: SupportContributor, config: StyleConfig,
): LegendItem {
  const style = resolveSupportStyle(
    {
      id: 'legend', type: 'support', supportType, contributor, content: '',
      position: { x: 0, y: 0 }, size: { width: 0, height: 0 },
    },
    config,
  );
  const who = contributor === 'teacher' ? 'Teacher' : 'Student';
  return {
    label: `${who} ${config.supportTypes[supportType].label}`,
    color: style.borderColor,
    fill: style.backgroundColor,
    isEllipse: style.borderShape === 'ellipse',
    // The legend's small swatches use a shorter dash than the canvas.
    dash: style.borderStyle === 'dashed' ? [6, 3] : dashArrayForBorderStyle(style.borderStyle),
  };
}
