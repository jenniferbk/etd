import type { ArgumentType, SupportType } from './elements';

export type BorderStyle = 'solid' | 'dashed' | 'dotted';
export type BorderShape = 'rectangle' | 'rounded' | 'ellipse';

export interface TypeStyle {
  label: string;            // display label, e.g. "Claim" or "Conclusion"
  borderStyle: BorderStyle;
  borderShape: BorderShape;
  backgroundColor: string;  // hex, e.g. "#FFFFFF"
}

// Per-subtype visual override. Fields left out fall back to the parent
// support type's TypeStyle. An empty object means "no override".
export interface SubtypeStyle {
  borderShape?: BorderShape;
  backgroundColor?: string;
}

export interface Subtype {
  id: string;     // stable. v1.2 default ids are slugs ("displays" etc.).
                  // ALL new subtypes use generateUuid() (utils/uuid) — never slug-from-label.
  label: string;  // display label, e.g. "Displays"
  // v1.8+. Absent on files saved before v1.8; see applySubtypeStyleMigration.
  style?: SubtypeStyle;
  // Mirrored from the group codebook (Task 4). Absent on older files.
  category?: string;
  categoryId?: string;
  retired?: boolean;
}

// A codebook category, mirrored from the group codebook. Absent on older files.
export interface StyleCategory {
  id: string;
  label: string;
  type: 'question' | 'other';
  retired?: true;
}

// Deprecated alias — kept so existing imports keep compiling during the transition.
export type OtherSubtype = Subtype;

export interface StyleConfig {
  argumentTypes: Record<ArgumentType, TypeStyle>;
  supportTypes:  Record<SupportType,  TypeStyle>;
  subtypes:      Record<SupportType, Subtype[]>;
  categories?:   StyleCategory[];
}
