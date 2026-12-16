import type {
  ApplyResponse,
  ExportContent,
  HistoryEntry,
  JsonObject,
  PreviewResponse,
  RollbackResponse,
} from '../../types';
import { call } from './client';

export function previewApply(payload: {
  profileId?: string | null;
  settings?: JsonObject | null;
  scope: string;
}): Promise<PreviewResponse> {
  return call<PreviewResponse>('preview_apply', {
    profileId: payload.profileId ?? null,
    settings: payload.settings ?? null,
    scope: payload.scope,
  });
}

export function applyProfile(payload: {
  profileId?: string | null;
  settings?: JsonObject | null;
  scope: string;
  note?: string;
}): Promise<ApplyResponse> {
  return call<ApplyResponse>('apply_profile', {
    profileId: payload.profileId ?? null,
    settings: payload.settings ?? null,
    scope: payload.scope,
    note: payload.note ?? null,
  });
}

export function historyList(): Promise<HistoryEntry[]> {
  return call<HistoryEntry[]>('history_list');
}

export function rollbackApply(historyId?: string): Promise<RollbackResponse> {
  return call<RollbackResponse>('rollback_apply', { historyId: historyId ?? null });
}

export function exportContent(params: {
  what?: string;
  profileId?: string;
  scope?: string;
}): Promise<ExportContent> {
  return call<ExportContent>('export_content', {
    what: params.what ?? 'profile',
    profileId: params.profileId ?? null,
    scope: params.scope ?? null,
  });
}
