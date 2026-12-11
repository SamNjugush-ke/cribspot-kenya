'use client';
// frontend/src/lib/download.ts — downloads a file from the API with the signed-in user's token (CSV exports).
import { API_BASE } from '@/lib/api';

export async function downloadAuthed(path: string, filename: string): Promise<boolean> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('rk_token') : null;
  const res = await fetch(`${API_BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) return false;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}
