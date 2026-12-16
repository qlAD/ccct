import type { KeybindingsReadResponse, McpReadResponse } from '../../types';
import { call } from './client';

export function mcpRead(scope: string): Promise<McpReadResponse> {
  return call<McpReadResponse>('mcp_read', { scope });
}

export function mcpSave(scope: string, config: unknown): Promise<Record<string, unknown>> {
  return call('mcp_save', { scope, config });
}

export function keybindingsRead(): Promise<KeybindingsReadResponse> {
  return call<KeybindingsReadResponse>('keybindings_read');
}

export function keybindingsSave(config: unknown): Promise<Record<string, unknown>> {
  return call('keybindings_save', { config });
}
