import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ApplyResponse,
  BootstrapResponse,
  CatalogData,
  Issue,
  JsonObject,
  Profile,
  RollbackResponse,
  Scope,
  ScopeInfo,
  ValidationResult,
  WorkspaceInfo,
} from '../types';
import {
  applyProfile,
  chooseProject as chooseProjectApi,
  errorMessage,
  frontendReady,
  getBootstrap,
  getCatalog,
  openConfigDir as openConfigDirApi,
  openExternal as openExternalApi,
  profileActivate,
  profileCreate,
  profileDelete,
  profileDuplicate,
  profileFromScope,
  profileUpdate,
  rollbackApply,
  validateSettings,
  type CreateProfilePayload,
  type UpdateProfilePayload,
} from '../lib/api';
import { queryKeys } from '../lib/query/client';
import { cloneJson, deepEqual, setPathImmutable } from '../lib/utils';
import { useUI } from './UIContext';

type DraftResetMode = 'auto' | 'force';

interface SaveState {
  state: 'idle' | 'saving' | 'saved' | 'error';
  at: number;
  error?: string;
}

interface WorkspaceContextValue {
  ready: boolean;
  error: string | null;
  catalog: CatalogData | null;
  boot: BootstrapResponse | null;
  workspace: WorkspaceInfo | null;
  scopes: Record<string, ScopeInfo>;
  profiles: Profile[];
  activeProfileId: string | null;
  activeProfile: Profile | null;
  draft: JsonObject;
  draftVersion: number;
  targetScope: Scope;
  validation: ValidationResult | null;
  validationLoading: boolean;
  saveState: SaveState;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  setTargetScope: (scope: Scope) => void;
  setDraft: (next: JsonObject) => void;
  setDraftPath: (key: string, value: unknown) => void;
  mutateDraft: (fn: (draft: JsonObject) => JsonObject | void) => void;
  issuesForPath: (prefix?: string) => Issue[];
  validateNow: () => Promise<ValidationResult | null>;
  flushSave: () => Promise<void>;
  refreshBootstrap: (mode?: DraftResetMode) => Promise<BootstrapResponse | null>;
  reloadDisk: () => Promise<void>;
  activateProfile: (id: string) => Promise<void>;
  createProfile: (payload: CreateProfilePayload, opts?: { activate?: boolean }) => Promise<Profile>;
  updateProfileMeta: (id: string, patch: UpdateProfilePayload) => Promise<Profile>;
  duplicateProfile: (id: string, name?: string) => Promise<Profile>;
  deleteProfile: (id: string) => Promise<void>;
  fromScope: (scope: Scope, name?: string) => Promise<Profile>;
  applyCurrent: (scope: Scope, note?: string) => Promise<ApplyResponse>;
  rollbackHistory: (historyId?: string) => Promise<RollbackResponse>;
  chooseProject: () => Promise<void>;
  openConfigDir: (kind: 'config' | 'data' | 'project') => Promise<void>;
  openExternal: (url: string) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider');
  return ctx;
}

function loadTheme(): 'light' | 'dark' {
  let t: string | null = null;
  try {
    t = localStorage.getItem('ccct:theme');
  } catch {
    /* ignore */
  }
  if (t !== 'dark' && t !== 'light') {
    try {
      t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      t = 'light';
    }
  }
  return t === 'dark' ? 'dark' : 'light';
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const ui = useUI();
  const catalogQuery = useQuery({ queryKey: queryKeys.catalog, queryFn: getCatalog, staleTime: Infinity });
  const bootstrapQuery = useQuery({ queryKey: queryKeys.bootstrap, queryFn: getBootstrap });
  const catalog = catalogQuery.data ?? null;
  const boot = bootstrapQuery.data ?? null;

  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [draft, setDraftState] = useState<JsonObject>({});
  const [draftVersion, setDraftVersion] = useState(0);
  const [targetScope, setTargetScopeState] = useState<Scope>('user');
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [validationLoading, setValidationLoading] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>({ state: 'idle', at: 0 });
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadTheme());

  const draftRef = useRef<JsonObject>({});
  const activeIdRef = useRef<string | null>(null);
  const targetScopeRef = useRef<Scope>('user');
  const readyRef = useRef(false);
  const lastActiveRef = useRef<string | null>(null);
  const forceResetRef = useRef(false);
  const validationSeq = useRef(0);
  const validationTimer = useRef<number | null>(null);
  const saveTimer = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ profileId: string; rev: number } | null>(null);
  const saveInFlightRef = useRef<Promise<void> | null>(null);
  const revRef = useRef(0);
  const smokeReported = useRef(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('ccct:theme', theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  const setActiveId = useCallback((id: string | null) => {
    activeIdRef.current = id;
    setActiveProfileId(id);
  }, []);

  const runValidation = useCallback(async (): Promise<ValidationResult | null> => {
    const id = activeIdRef.current;
    if (!id) return null;
    const seq = ++validationSeq.current;
    const settings = cloneJson(draftRef.current);
    const scope = targetScopeRef.current;
    setValidationLoading(true);
    try {
      const res = await validateSettings(settings, scope);
      if (seq === validationSeq.current) {
        setValidation(res);
        setValidationLoading(false);
        return res;
      }
    } catch {
      if (seq === validationSeq.current) setValidationLoading(false);
    }
    return null;
  }, []);

  const scheduleValidation = useCallback(() => {
    if (validationTimer.current) window.clearTimeout(validationTimer.current);
    setValidationLoading(true);
    validationTimer.current = window.setTimeout(() => {
      validationTimer.current = null;
      void runValidation();
    }, 260);
  }, [runValidation]);

  const validateNow = useCallback(async () => {
    if (validationTimer.current) {
      window.clearTimeout(validationTimer.current);
      validationTimer.current = null;
    }
    return runValidation();
  }, [runValidation]);

  const doSave = useCallback(async () => {
    if (saveInFlightRef.current) {
      try {
        await saveInFlightRef.current;
      } catch {
        /* handled by prior call */
      }
    }
    const job = pendingSaveRef.current;
    if (!job) return;
    pendingSaveRef.current = null;
    const snapshot = cloneJson(draftRef.current);
    const promise = (async () => {
      try {
        const res = await profileUpdate(job.profileId, { settings: snapshot });
        qc.setQueryData<BootstrapResponse>(queryKeys.bootstrap, (old) => {
          if (!old) return old;
          return {
            ...old,
            profiles: old.profiles.map((p) =>
              p.id === job.profileId ? { ...p, updatedAt: res.updatedAt, dirty: res.dirty } : p,
            ),
          };
        });
        if (job.rev === revRef.current && activeIdRef.current === job.profileId) {
          setSaveState({ state: 'saved', at: Date.now() });
        }
      } catch (err) {
        if (activeIdRef.current === job.profileId) {
          setSaveState({ state: 'error', at: Date.now(), error: errorMessage(err) });
        }
        throw err;
      }
    })();
    saveInFlightRef.current = promise;
    try {
      await promise;
    } catch {
      /* state already updated */
    } finally {
      saveInFlightRef.current = null;
    }
    if (pendingSaveRef.current && !saveTimer.current) {
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null;
        void doSave();
      }, 150);
    }
  }, [qc]);

  const scheduleSave = useCallback(() => {
    const id = activeIdRef.current;
    if (!id) return;
    revRef.current += 1;
    const rev = revRef.current;
    pendingSaveRef.current = { profileId: id, rev };
    setSaveState({ state: 'saving', at: Date.now() });
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      void doSave();
    }, 380);
  }, [doSave]);

  const flushSave = useCallback(async () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    for (let i = 0; i < 12; i++) {
      if (saveInFlightRef.current) {
        try {
          await saveInFlightRef.current;
        } catch {
          /* ignore */
        }
        continue;
      }
      if (pendingSaveRef.current) {
        await doSave();
        continue;
      }
      break;
    }
  }, [doSave]);

  // Sync server bootstrap into local active profile + draft.
  useEffect(() => {
    if (!boot || !catalog) return;
    const serverActive =
      boot.activeProfileId && boot.profiles.some((p) => p.id === boot.activeProfileId)
        ? boot.activeProfileId
        : boot.profiles[0]?.id ?? null;
    const changed = lastActiveRef.current !== serverActive;
    if (!readyRef.current || changed || forceResetRef.current) {
      lastActiveRef.current = serverActive;
      forceResetRef.current = false;
      setActiveId(serverActive);
      const p = boot.profiles.find((x) => x.id === serverActive);
      const next = cloneJson(p?.settings ?? {});
      draftRef.current = next;
      setDraftState(next);
      setDraftVersion((v) => v + 1);
      setSaveState({ state: 'idle', at: 0 });
      setValidation(null);
      window.setTimeout(() => {
        void runValidation();
      }, 0);
    } else if (activeIdRef.current !== serverActive) {
      setActiveId(serverActive);
    }
    readyRef.current = true;
    if (!smokeReported.current) {
      smokeReported.current = true;
      void frontendReady({
        title: document.title,
        profiles: boot.profiles.length,
        catalogKeys: catalog.settings.order.length,
        project: boot.workspace.project,
      }).catch(() => {});
    }
  }, [boot, catalog, runValidation, setActiveId]);

  const refreshBootstrap = useCallback(
    async (mode: DraftResetMode = 'auto') => {
      if (mode === 'force') forceResetRef.current = true;
      await qc.refetchQueries({ queryKey: queryKeys.bootstrap });
      return qc.getQueryData<BootstrapResponse>(queryKeys.bootstrap) ?? null;
    },
    [qc],
  );

  const setDraft = useCallback(
    (next: JsonObject) => {
      if (deepEqual(next, draftRef.current)) return;
      draftRef.current = next;
      setDraftState(next);
      setDraftVersion((v) => v + 1);
      scheduleSave();
      scheduleValidation();
    },
    [scheduleSave, scheduleValidation],
  );

  const setDraftPath = useCallback(
    (key: string, value: unknown) => {
      const next = setPathImmutable(draftRef.current, key, value);
      setDraft(next);
    },
    [setDraft],
  );

  const mutateDraft = useCallback(
    (fn: (draft: JsonObject) => JsonObject | void) => {
      const copy = cloneJson(draftRef.current);
      const result = fn(copy);
      const next = result && typeof result === 'object' ? result : copy;
      setDraft(next);
    },
    [setDraft],
  );

  const setTargetScope = useCallback(
    (scope: Scope) => {
      if (!['user', 'project', 'local', 'global'].includes(scope) || targetScopeRef.current === scope) return;
      targetScopeRef.current = scope;
      setTargetScopeState(scope);
      void validateNow();
    },
    [validateNow],
  );

  const reloadDisk = useCallback(async () => {
    await flushSave();
    await refreshBootstrap('auto');
    await validateNow();
  }, [flushSave, refreshBootstrap, validateNow]);

  const activateProfile = useCallback(
    async (id: string) => {
      await flushSave();
      await profileActivate(id);
      await refreshBootstrap('force');
    },
    [flushSave, refreshBootstrap],
  );

  const createProfile = useCallback(
    async (payload: CreateProfilePayload, opts: { activate?: boolean } = {}) => {
      await flushSave();
      const profile = await profileCreate(payload);
      if (opts.activate !== false) {
        await profileActivate(profile.id);
        await refreshBootstrap('force');
      } else {
        await refreshBootstrap('auto');
      }
      return profile;
    },
    [flushSave, refreshBootstrap],
  );

  const updateProfileMeta = useCallback(
    async (id: string, patch: UpdateProfilePayload) => {
      await flushSave();
      const profile = await profileUpdate(id, patch);
      qc.setQueryData<BootstrapResponse>(queryKeys.bootstrap, (old) => {
        if (!old) return old;
        return {
          ...old,
          profiles: old.profiles.map((p) => (p.id === id ? { ...p, ...profile } : p)),
        };
      });
      return profile;
    },
    [flushSave, qc],
  );

  const duplicateProfile = useCallback(
    async (id: string, name?: string) => {
      await flushSave();
      const profile = await profileDuplicate(id, name);
      await refreshBootstrap('auto');
      return profile;
    },
    [flushSave, refreshBootstrap],
  );

  const deleteProfile = useCallback(
    async (id: string) => {
      await flushSave();
      await profileDelete(id);
      await refreshBootstrap('auto');
      await validateNow();
    },
    [flushSave, refreshBootstrap, validateNow],
  );

  const fromScope = useCallback(
    async (scope: Scope, name?: string) => {
      await flushSave();
      const profile = await profileFromScope(scope, name);
      await profileActivate(profile.id);
      await refreshBootstrap('force');
      return profile;
    },
    [flushSave, refreshBootstrap],
  );

  const applyCurrent = useCallback(
    async (scope: Scope, note?: string) => {
      await flushSave();
      const id = activeIdRef.current;
      const result = await applyProfile({ profileId: id, settings: cloneJson(draftRef.current), scope, note });
      await refreshBootstrap('auto');
      await runValidation();
      return result;
    },
    [flushSave, refreshBootstrap, runValidation],
  );

  const rollbackHistory = useCallback(
    async (historyId?: string) => {
      await flushSave();
      const result = await rollbackApply(historyId);
      await refreshBootstrap('auto');
      await validateNow();
      return result;
    },
    [flushSave, refreshBootstrap, validateNow],
  );

  const chooseProject = useCallback(async () => {
    await flushSave();
    const project = await chooseProjectApi();
    if (!project) return;
    forceResetRef.current = true;
    await qc.invalidateQueries();
    await qc.refetchQueries({ queryKey: queryKeys.bootstrap });
  }, [flushSave, qc]);

  const openConfigDir = useCallback(
    async (kind: 'config' | 'data' | 'project') => {
      try {
        await openConfigDirApi(kind);
      } catch (err) {
        ui.toast(errorMessage(err), { type: 'error' });
      }
    },
    [ui],
  );

  const openExternal = useCallback(
    async (url: string) => {
      try {
        await openExternalApi(url);
      } catch (err) {
        ui.toast(errorMessage(err), { type: 'error' });
      }
    },
    [ui],
  );

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  const issuesForPath = useCallback(
    (prefix?: string) => {
      if (!validation) return [];
      if (!prefix) return validation.issues;
      return validation.issues.filter(
        (i) => i.path === prefix || i.path.startsWith(`${prefix}.`) || i.path.startsWith(`${prefix}[`),
      );
    },
    [validation],
  );

  const profiles = useMemo(() => {
    const list = boot?.profiles ?? [];
    return list.map((p) => (p.id === activeProfileId ? { ...p, settings: draft } : p));
  }, [boot, activeProfileId, draft]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? null,
    [profiles, activeProfileId],
  );

  const ready = !catalogQuery.isPending && !bootstrapQuery.isPending;
  let error: string | null = null;
  if (!catalog && catalogQuery.error) error = errorMessage(catalogQuery.error);
  else if (!boot && bootstrapQuery.error) error = errorMessage(bootstrapQuery.error);

  const value: WorkspaceContextValue = {
    ready,
    error,
    catalog,
    boot,
    workspace: boot?.workspace ?? null,
    scopes: boot?.scopes ?? {},
    profiles,
    activeProfileId,
    activeProfile,
    draft,
    draftVersion,
    targetScope,
    validation,
    validationLoading,
    saveState,
    theme,
    toggleTheme,
    setTargetScope,
    setDraft,
    setDraftPath,
    mutateDraft,
    issuesForPath,
    validateNow,
    flushSave,
    refreshBootstrap,
    reloadDisk,
    activateProfile,
    createProfile,
    updateProfileMeta,
    duplicateProfile,
    deleteProfile,
    fromScope,
    applyCurrent,
    rollbackHistory,
    chooseProject,
    openConfigDir,
    openExternal,
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}
