import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const localStorageStore = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => localStorageStore.get(k) ?? null,
  setItem: (k: string, v: string) => void localStorageStore.set(k, String(v)),
  removeItem: (k: string) => void localStorageStore.delete(k),
  clear: () => void localStorageStore.clear(),
});

import { fetchDatabaseBackup, fileNameFromDisposition } from './admin';
import { ApiError, setToken } from './client';

describe('fileNameFromDisposition', () => {
  it('reads the quoted file name', () => {
    expect(fileNameFromDisposition('attachment; filename="etd-backup-2026-12-07-2115.sqlite"', 'x.sqlite'))
      .toBe('etd-backup-2026-12-07-2115.sqlite');
  });
  it('falls back when the header is missing or has no name', () => {
    expect(fileNameFromDisposition(null, 'etd-backup.sqlite')).toBe('etd-backup.sqlite');
    expect(fileNameFromDisposition('attachment', 'etd-backup.sqlite')).toBe('etd-backup.sqlite');
  });
});

describe('fetchDatabaseBackup', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('sends the session token and returns the file with the server-chosen name', async () => {
    setToken('tok');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'Content-Disposition': 'attachment; filename="etd-backup-2026-12-07-2115.sqlite"' },
    }));
    const { blob, name } = await fetchDatabaseBackup();
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8787/api/admin/backup');
    expect(fetchMock.mock.calls[0][1]).toEqual({ headers: { Authorization: 'Bearer tok' } });
    expect(name).toBe('etd-backup-2026-12-07-2115.sqlite');
    expect(blob.size).toBe(3);
  });

  it('throws the server error for a refused request', async () => {
    setToken('tok');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      JSON.stringify({ error: 'only site admins can download the database' }), { status: 403 },
    ));
    const err = await fetchDatabaseBackup().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
    expect((err as ApiError).message).toBe('only site admins can download the database');
  });
});
