import { theme } from '../../utils/theme';

/** The "Practice" tag shown wherever a practice round is named. */
export function PracticeTag() {
  return (
    <span
      className="inline-block text-xs font-medium px-2! py-0.5! rounded-full border align-middle flex-shrink-0"
      style={{ borderColor: theme.sidebar.accent, color: theme.sidebar.accent }}
    >
      Practice
    </span>
  );
}
