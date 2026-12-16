import type { EffectiveResponse, JsonObject, ValidationResult } from '../../types';
import { call } from './client';

export function validateSettings(settings: JsonObject, scope: string): Promise<ValidationResult> {
  return call<ValidationResult>('validate_settings', { settings, scope });
}

export function validateMcp(config: unknown): Promise<ValidationResult> {
  return call<ValidationResult>('validate_mcp', { config });
}

export function validateKeybindings(config: unknown): Promise<ValidationResult> {
  return call<ValidationResult>('validate_keybindings', { config });
}

export function effectiveConfig(scope?: string, settings?: JsonObject): Promise<EffectiveResponse> {
  return call<EffectiveResponse>('effective_config', {
    scope: scope ?? null,
    settings: settings ?? null,
  });
}
