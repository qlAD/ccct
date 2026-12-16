import type { BootstrapResponse, CatalogData, DesktopInfo } from '../../types';
import { call } from './client';

export function getCatalog(): Promise<CatalogData> {
  return call<CatalogData>('catalog_get');
}

export function getBootstrap(): Promise<BootstrapResponse> {
  return call<BootstrapResponse>('bootstrap_get');
}

export function getDesktopInfo(): Promise<DesktopInfo> {
  return call<DesktopInfo>('get_desktop_info');
}

export function frontendReady(info?: Record<string, unknown>): Promise<boolean> {
  return call<boolean>('frontend_ready', { info: info ?? null });
}
