import type { ImportFile, ImportResult } from '../../types';
import { call } from './client';

export interface ImportPayload {
  text: string;
  kind?: string;
  mode?: 'new' | 'merge' | 'replace';
  profileId?: string;
  name?: string;
  mcpScope?: string;
}

export function importConfig(payload: ImportPayload): Promise<ImportResult> {
  return call<ImportResult>('import_config', {
    text: payload.text,
    kind: payload.kind ?? null,
    mode: payload.mode ?? null,
    profileId: payload.profileId ?? null,
    name: payload.name ?? null,
    mcpScope: payload.mcpScope ?? null,
  });
}

export function chooseImportFile(): Promise<ImportFile | null> {
  return call<ImportFile | null>('choose_import_file');
}

export function saveExportFile(filename: string, text: string): Promise<string | null> {
  return call<string | null>('save_export_file', { filename, text });
}
