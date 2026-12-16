import { call } from './client';

export function chooseProject(): Promise<string | null> {
  return call<string | null>('choose_project');
}

export function openConfigDir(kind: 'config' | 'data' | 'project'): Promise<boolean> {
  return call<boolean>('open_config_dir', { kind });
}

export function openExternal(url: string): Promise<boolean> {
  return call<boolean>('open_external', { url });
}
