import { createContext, useContext } from 'react';
import type { Scope } from '../types';

export interface ModalsApi {
  openApply: (scope?: Scope) => void;
  openValidation: () => void;
  openImport: () => void;
  openExport: () => void;
  openPalette: () => void;
}

export const ModalsContext = createContext<ModalsApi | null>(null);

export function useModals(): ModalsApi {
  const ctx = useContext(ModalsContext);
  if (!ctx) throw new Error('useModals must be used within ModalsContext');
  return ctx;
}
