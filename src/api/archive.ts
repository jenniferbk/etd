import { api } from './client';

/** A diagram in the group's Archive tab. */
export interface ArchiveListItem {
  id: number;
  title: string;
  folderId: number | null;
  folderName: string | null;
  archivedAt: string;
  archivedBy: string | null;
}

export const archiveDiagram = (id: number) => api<void>(`/api/diagrams/${id}/archive`, { method: 'POST' });
export const unarchiveDiagram = (id: number) => api<void>(`/api/diagrams/${id}/archive`, { method: 'DELETE' });
export const listArchive = (groupId: number) => api<ArchiveListItem[]>(`/api/groups/${groupId}/archive`);
