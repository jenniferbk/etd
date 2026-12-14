import { api } from './client';
import type { StyleConfig } from '../types';
import type { ApplyAllResult } from '../components/Settings/applyAllLabels';

/** Give every non-trashed diagram in the group these type styles (kinds and codebook kept). */
export const applyElementStylesToGroup = (
  groupId: number, styles: Pick<StyleConfig, 'argumentTypes' | 'supportTypes'>,
) => api<ApplyAllResult>(`/api/groups/${groupId}/element-styles`, { method: 'POST', body: styles });

/** How many diagrams the group has outside the trash. */
export const groupDiagramCount = async (groupId: number) =>
  (await api<unknown[]>(`/api/groups/${groupId}/diagrams`)).length;
