import type { Profile } from '../../types';
import { call } from './client';

export interface CreateProfilePayload {
  name?: string;
  description?: string;
  tags?: string[];
  settings?: Record<string, unknown>;
  templateId?: string;
}

export interface UpdateProfilePayload {
  name?: string;
  description?: string;
  tags?: string[];
  settings?: Record<string, unknown>;
}

export function profileGet(id: string): Promise<Profile> {
  return call<Profile>('profile_get', { id });
}

export function profileCreate(input: CreateProfilePayload): Promise<Profile> {
  return call<Profile>('profile_create', { input });
}

export function profileUpdate(id: string, patch: UpdateProfilePayload): Promise<Profile> {
  return call<Profile>('profile_update', { id, patch });
}

export function profileDelete(id: string): Promise<{ ok: boolean; activeProfileId: string | null }> {
  return call('profile_delete', { id });
}

export function profileActivate(id: string): Promise<Profile> {
  return call<Profile>('profile_activate', { id });
}

export function profileDuplicate(id: string, name?: string): Promise<Profile> {
  return call<Profile>('profile_duplicate', { id, name: name ?? null });
}

export function profileFromScope(scope: string, name?: string): Promise<Profile> {
  return call<Profile>('profile_from_scope', { scope, name: name ?? null });
}
