/** The responsive moves of a diagram snapshot: elements with type 'support'.
 *  Legacy 'teacherSupport' elements, arguments, and info boxes are not moves
 *  in coding rounds (matching the Data view). Tolerates any snapshot shape. */
export function movesOf(snapshot: unknown): { id: string }[] {
  if (snapshot === null || typeof snapshot !== 'object') return [];
  const elements = (snapshot as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) return [];
  const moves: { id: string }[] = [];
  for (const el of elements) {
    if (el === null || typeof el !== 'object') continue;
    const { type, id } = el as { type?: unknown; id?: unknown };
    if (type === 'support' && typeof id === 'string') moves.push({ id });
  }
  return moves;
}
