import { describe, expect, it } from 'vitest';
import {
  applySubtypeStyleMigration,
  createCurrentDefaults,
  createV1_2_MigrationDefaults,
  normalizeStyleConfig,
} from './styleConfigDefaults';
import { resolveSupportStyle } from './styleResolver';
import type { SupportElement } from '../types';

function other(subtype?: string): SupportElement {
  return {
    id: 's', type: 'support', contributor: 'teacher', supportType: 'other', subtype,
    content: '', position: { x: 0, y: 0 }, size: { width: 160, height: 60 },
  };
}

describe('Displays subtype default style', () => {
  it('new diagrams render Displays as a white ellipse', () => {
    const style = resolveSupportStyle(other('displays'), createCurrentDefaults());
    expect(style.borderShape).toBe('ellipse');
    expect(style.backgroundColor).toBe('#FFFFFF');
  });

  it('other Other subtypes are white dashed ellipses too', () => {
    const cfg = createCurrentDefaults();
    for (const id of ['suggests', 'summarizes', 'restates', 'highlights', 'validates', undefined]) {
      const style = resolveSupportStyle(other(id), cfg);
      expect(style.borderShape).toBe('ellipse');
      expect(style.borderStyle).toBe('dashed');
      expect(style.backgroundColor).toBe('#FFFFFF');
    }
  });
});

describe('current responsive-move defaults (2026-12-14)', () => {
  it('current defaults draw responsive moves as dashed ellipses; Action cream, Question and Other white', () => {
    const { supportTypes } = createCurrentDefaults();
    expect(supportTypes.action).toEqual({ label: 'Action', borderStyle: 'dashed', borderShape: 'ellipse', backgroundColor: '#FFF8DC' });
    expect(supportTypes.question).toEqual({ label: 'Question', borderStyle: 'dashed', borderShape: 'ellipse', backgroundColor: '#FFFFFF' });
    expect(supportTypes.other).toEqual({ label: 'Other', borderStyle: 'dashed', borderShape: 'ellipse', backgroundColor: '#FFFFFF' });
  });

  it('teacher moves keep a red border and student moves a blue one', () => {
    const cfg = createCurrentDefaults();
    expect(resolveSupportStyle(other(), cfg).borderColor).toBe('#CC0000');
    expect(resolveSupportStyle({ ...other(), contributor: 'student' }, cfg).borderColor).toBe('#0000CD');
  });

  it('the frozen v1.2 migration defaults are unchanged', () => {
    expect(createV1_2_MigrationDefaults().supportTypes.question.backgroundColor).toBe('#E0FFFF');
    expect(createV1_2_MigrationDefaults().supportTypes.other.borderShape).toBe('rounded');
  });

  it('migrates v1.2 frozen defaults without mutating the frozen factory', () => {
    const migrated = applySubtypeStyleMigration(createV1_2_MigrationDefaults());
    expect(resolveSupportStyle(other('displays'), migrated).borderShape).toBe('ellipse');
    expect(createV1_2_MigrationDefaults().subtypes.other[0].style).toBeUndefined();
  });

  it('migrates a v1.3-shaped (otherSubtypes) config after normalization', () => {
    const v13 = {
      argumentTypes: createCurrentDefaults().argumentTypes,
      supportTypes: createCurrentDefaults().supportTypes,
      otherSubtypes: [{ id: 'displays', label: 'Shows' }],
    };
    const migrated = applySubtypeStyleMigration(normalizeStyleConfig(v13));
    expect(migrated.subtypes.other[0]).toEqual({
      id: 'displays', label: 'Shows', style: { borderShape: 'ellipse', backgroundColor: '#FFFFFF' },
    });
  });

  it('is idempotent and respects a cleared override', () => {
    const cfg = createCurrentDefaults();
    expect(applySubtypeStyleMigration(cfg)).toBe(cfg);
    cfg.subtypes.other[0] = { id: 'displays', label: 'Displays', style: {} };
    expect(applySubtypeStyleMigration(cfg)).toBe(cfg);
    // A cleared override falls back to the Other type's style (an ellipse since 2026-12-14).
    expect(resolveSupportStyle(other('displays'), cfg).borderShape).toBe('ellipse');
    expect(resolveSupportStyle(other('displays'), cfg).borderStyle).toBe('dashed');
  });

  it('student contributor still gets a dashed border on Displays', () => {
    const el = { ...other('displays'), contributor: 'student' as const };
    expect(resolveSupportStyle(el, createCurrentDefaults()).borderStyle).toBe('dashed');
  });
});
