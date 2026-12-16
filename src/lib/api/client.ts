import { invoke } from '@tauri-apps/api/core';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function normalizeError(raw: unknown): ApiError {
  if (raw instanceof ApiError) return raw;
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return new ApiError(0, 'UNKNOWN', String(raw));
    }
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const err = (obj.error && typeof obj.error === 'object' ? obj.error : obj) as Record<string, unknown>;
    const status = Number(err.status ?? obj.status ?? 0) || 0;
    const code = typeof err.code === 'string' ? err.code : 'UNKNOWN';
    const message = typeof err.message === 'string' ? err.message : '操作失败。';
    return new ApiError(status, code, message, err.details);
  }
  return new ApiError(0, 'UNKNOWN', String(raw ?? '操作失败。'));
}

export function toApiError(raw: unknown): ApiError {
  return normalizeError(raw);
}

/** Thin Tauri invoke wrapper used by all domain API modules. */
export async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw normalizeError(err);
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.details && typeof err.details === 'object') {
      const issues = (err.details as { issues?: { path?: string; code?: string; message?: string }[] }).issues;
      if (Array.isArray(issues) && issues.length) {
        const tail = issues.slice(0, 4).map((i) => `· ${i.path || i.code}：${i.message}`).join('\n');
        return `${err.message}\n${tail}`;
      }
    }
    return err.message;
  }
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  if (err === null || err === undefined) return '操作失败。';
  return String(err);
}
