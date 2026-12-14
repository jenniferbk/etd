// Practice rounds: the other coders' codes for the selected move, read-only,
// under the coder's own code in Properties.
import { useMemo } from 'react';
import { Flag } from 'lucide-react';
import { vocabularyFromCodebook, vocabularyFromStyleConfig } from '../../data/vocabulary';
import { useDiagramStore } from '../../store';
import { theme } from '../../utils/theme';
import { codeText } from './reviewRows';
import { usePracticeMoves } from './usePracticeMoves';

const labelStyle = {
  color: theme.sidebar.textSecondary,
  fontSize: '0.6875rem',
  fontWeight: 600,
  letterSpacing: '0.05em',
  textTransform: 'uppercase' as const,
};

export function OthersCodes({ moveId }: { moveId: string }) {
  const practice = usePracticeMoves();
  const styleConfig = useDiagramStore((s) => s.styleConfig);
  const codebook = practice?.codebook ?? null;
  const vocab = useMemo(
    () => (codebook ? vocabularyFromCodebook(codebook) : vocabularyFromStyleConfig(styleConfig)),
    [codebook, styleConfig],
  );
  const move = practice?.byId.get(moveId);
  if (!practice || !move) return null;
  const others = move.coders.filter((c) => c.userId !== practice.myId);

  return (
    <div className="flex flex-col gap-1.5" style={{ minWidth: 220 }} aria-label="Other coders' codes">
      <span style={labelStyle}>Others' codes</span>
      {others.length === 0 && <span className="text-sm" style={{ color: theme.sidebar.textSecondary }}>No other coders</span>}
      {others.map((c) => (
        <div key={c.userId} className="text-sm" style={{ color: theme.sidebar.text }}>
          <div className="flex items-center gap-1.5">
            <span className="font-medium">{c.displayName}:</span>
            <span className="min-w-0 flex-1">
              {c.code && c.code.supportType !== 'action' ? codeText(c.code, vocab) : 'Action (not coded)'}
            </span>
            {c.flagged && <Flag size={13} aria-label="Flagged for meeting" style={{ color: theme.colors.warning }} />}
          </div>
          {c.note && <div className="text-xs mt-0.5!" style={{ color: theme.sidebar.textSecondary }}>{c.note}</div>}
        </div>
      ))}
    </div>
  );
}
