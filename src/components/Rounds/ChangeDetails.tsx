// Master change marks: what changed about one element, before → after, and
// the Checked button. Used in Properties (selected element) and in the
// banner's list of changes.
import { useMemo } from 'react';
import type { MasterChange } from '../../api/rounds';
import { vocabularyFromCodebook, vocabularyFromStyleConfig } from '../../data/vocabulary';
import { resolveCode } from '../../rounds/agreement';
import { markChecked } from '../../rounds/masterChanges';
import { useDiagramStore } from '../../store';
import { useCloudStore } from '../../store/cloudStore';
import { useCodebookStore } from '../../store/codebookStore';
import { theme } from '../../utils/theme';
import { codeText } from './reviewRows';
import { aspectLabel, changeTag } from './roundLabels';
import { useChangeMarks } from './useChangeMarks';

const labelStyle = {
  color: theme.sidebar.textSecondary,
  fontSize: '0.6875rem',
  fontWeight: 600,
  letterSpacing: '0.05em',
  textTransform: 'uppercase' as const,
};

const shown = (v: string) => (v.trim() === '' ? '(none)' : v);

/** The before → after lines for the aspects that show a value. */
function diffLines(c: MasterChange): { label: string; before: string; after: string }[] {
  if (c.status !== 'changed' || !c.before || !c.after) return [];
  const lines: { label: string; before: string; after: string }[] = [];
  const { before: b, after: a } = c;
  if (c.aspects.includes('text')) {
    if (b.label !== a.label) lines.push({ label: 'Label', before: shown(b.label), after: shown(a.label) });
    if (b.text !== a.text) lines.push({ label: 'Text', before: shown(b.text), after: shown(a.text) });
    if (b.image !== a.image) lines.push({ label: 'Image', before: b.image ? 'yes' : 'none', after: a.image ? 'yes' : 'none' });
  }
  if (c.aspects.includes('speaker')) {
    if (b.speaker !== a.speaker) lines.push({ label: 'Speaker', before: shown(b.speaker), after: shown(a.speaker) });
    if (b.contributor !== a.contributor) lines.push({ label: 'Who', before: shown(b.contributor), after: shown(a.contributor) });
  }
  if (c.aspects.includes('time')) lines.push({ label: 'Time', before: shown(b.time), after: shown(a.time) });
  return lines;
}

export function ChangeBody({ change }: { change: MasterChange }) {
  const groupId = useCloudStore((s) => s.groupId);
  const codebook = useCodebookStore((s) => (groupId === null ? null : (s.byGroup[groupId] ?? null)));
  const styleConfig = useDiagramStore((s) => s.styleConfig);
  const vocab = useMemo(
    () => (codebook ? vocabularyFromCodebook(codebook) : vocabularyFromStyleConfig(styleConfig)),
    [codebook, styleConfig],
  );
  const text = { color: theme.sidebar.text };
  const muted = { color: theme.sidebar.textSecondary };
  return (
    <div className="flex flex-col gap-1 text-sm" style={text}>
      {change.status === 'new' && <span>Added to the master since you last checked.</span>}
      {change.status === 'removed' && (
        <>
          <span>Removed from the master: “{shown(change.before?.text ?? '')}”</span>
          {change.code && (
            <span style={muted}>
              Your code: {change.code.supportType === 'action' ? 'Action (not coded)' : codeText(resolveCode(codebook, change.code), vocab)}
            </span>
          )}
        </>
      )}
      {change.status === 'changed' && (
        <>
          <span>Changed: {change.aspects.map(aspectLabel).join(', ')}</span>
          {diffLines(change).map((l) => (
            <span key={l.label} style={muted}>
              {l.label}: {l.before} → <span style={text}>{l.after}</span>
            </span>
          ))}
          {change.aspects.includes('attached') && <span style={muted}>What it’s attached to changed.</span>}
          {change.aspects.includes('kind') && <span style={muted}>Its kind changed.</span>}
        </>
      )}
    </div>
  );
}

export function CheckedButton({ change }: { change: MasterChange }) {
  return (
    <button
      onClick={() => void markChecked(change)}
      className="px-2.5 py-1 text-sm font-medium rounded-md self-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ background: theme.button.primary.bg, color: theme.button.primary.text, outlineColor: theme.focus.ring }}
    >
      Checked
    </button>
  );
}

/** Properties: the selected element's mark, if it has one. */
export function ChangeDetails({ elementId }: { elementId: string }) {
  const marks = useChangeMarks();
  const change = marks?.byId.get(elementId);
  if (!change) return null;
  return (
    <div className="flex flex-col gap-1.5" style={{ minWidth: 220 }} aria-label="Change from the master">
      <span style={labelStyle}>{changeTag(change.status)} in the master</span>
      <ChangeBody change={change} />
      <CheckedButton change={change} />
    </div>
  );
}
