import { describe, expect, it } from 'vitest';
import { supportLegendItem } from './legendItems';
import { createCurrentDefaults, createV1_2_MigrationDefaults } from '../../../utils/styleConfigDefaults';

describe('supportLegendItem', () => {
  it('follows the diagram\'s element styles: Anna\'s look', () => {
    const cfg = createCurrentDefaults();
    expect(supportLegendItem('question', 'teacher', cfg)).toEqual({
      label: 'Teacher Question', color: '#CC0000', fill: '#FFFFFF', isEllipse: true, dash: [6, 3],
    });
    expect(supportLegendItem('action', 'student', cfg)).toEqual({
      label: 'Student Action', color: '#0000CD', fill: '#FFF8DC', isEllipse: true, dash: [6, 3],
    });
  });

  it('a v1.2 diagram keeps its solid cyan rounded Question swatch', () => {
    expect(supportLegendItem('question', 'teacher', createV1_2_MigrationDefaults())).toEqual({
      label: 'Teacher Question', color: '#CC0000', fill: '#E0FFFF', isEllipse: false, dash: undefined,
    });
  });
});
