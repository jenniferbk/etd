import { errorFrom, getServerUrl, getToken } from './client';

/** The file name from a Content-Disposition header, or the fallback. */
export function fileNameFromDisposition(header: string | null, fallback: string): string {
  const m = header?.match(/filename="([^"]+)"/);
  return m ? m[1] : fallback;
}

/** Site admins only: a complete copy of the server's database, taken while it runs. */
export async function fetchDatabaseBackup(): Promise<{ blob: Blob; name: string }> {
  const token = getToken();
  const res = await fetch(`${getServerUrl()}/api/admin/backup`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw await errorFrom(res);
  const name = fileNameFromDisposition(res.headers.get('Content-Disposition'), 'etd-backup.sqlite');
  return { blob: await res.blob(), name };
}
