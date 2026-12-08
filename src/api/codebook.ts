import { api } from './client';
import type { CodebookCategory, CodebookKind, KindType } from '../data/types';

interface ServerKind extends Omit<CodebookKind, 'mergedInto'> { mergedInto: string | null }

const norm = (k: ServerKind): CodebookKind => {
  const { mergedInto, ...rest } = k;
  return mergedInto === null ? rest : { ...rest, mergedInto };
};
const base = (groupId: number) => `/api/groups/${groupId}/codebook`;

interface ServerCodebook { kinds: ServerKind[]; categories?: CodebookCategory[] }
export interface CodebookLists { kinds: CodebookKind[]; categories: CodebookCategory[] }
// A server not yet updated sends no categories.
const lists = (r: ServerCodebook): CodebookLists => ({ kinds: r.kinds.map(norm), categories: r.categories ?? [] });

/** A kind's category, by id or by label (the server finds or creates a label). */
export type CategoryRef = { categoryId: string; category?: never } | { category: string; categoryId?: never };

export interface CodebookLogEntry {
  id: number; at: string; user: string;
  action: 'init' | 'add' | 'update' | 'merge' | 'seed' | 'addCategory' | 'updateCategory';
  kindId: string | null; before: unknown; after: unknown;
}

export type AddKindBody = { id?: string; label: string; type: KindType } & CategoryRef;
export type KindPatch = {
  label?: string; categoryId?: string; category?: string; type?: KindType; status?: 'active' | 'retired';
};

export async function getCodebook(groupId: number): Promise<CodebookLists> {
  return lists(await api<ServerCodebook>(base(groupId)));
}

export async function initCodebook(
  groupId: number, kinds: { id: string; label: string; category: string; type: KindType }[],
): Promise<CodebookLists> {
  return lists(await api<ServerCodebook>(`${base(groupId)}/init`, { method: 'POST', body: { kinds } }));
}

export async function addKind(groupId: number, body: AddKindBody): Promise<CodebookKind> {
  return norm(await api<ServerKind>(`${base(groupId)}/kinds`, { method: 'POST', body }));
}

export async function updateKind(groupId: number, kindId: string, patch: KindPatch): Promise<CodebookKind> {
  return norm(await api<ServerKind>(`${base(groupId)}/kinds/${encodeURIComponent(kindId)}`, { method: 'PATCH', body: patch }));
}

export async function mergeKind(groupId: number, kindId: string, into: string): Promise<CodebookLists> {
  return lists(await api<ServerCodebook>(`${base(groupId)}/kinds/${encodeURIComponent(kindId)}/merge`, { method: 'POST', body: { into } }));
}

export async function addCategory(groupId: number, body: { label: string; type: KindType }): Promise<CodebookCategory> {
  return api<CodebookCategory>(`${base(groupId)}/categories`, { method: 'POST', body });
}

export async function updateCategory(
  groupId: number, categoryId: string, patch: { label?: string; status?: 'active' | 'retired' },
): Promise<CodebookCategory> {
  return api<CodebookCategory>(`${base(groupId)}/categories/${encodeURIComponent(categoryId)}`, { method: 'PATCH', body: patch });
}

export async function getCodebookLog(groupId: number): Promise<CodebookLogEntry[]> {
  return (await api<{ entries: CodebookLogEntry[] }>(`${base(groupId)}/log`)).entries;
}
