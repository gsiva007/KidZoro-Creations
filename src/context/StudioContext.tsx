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
import { useAuth } from './AuthContext.tsx';
import {
  createExportRecordDoc,
  createProjectDoc,
  deleteCompletedTitleDoc,
  deleteProjectWithSubcollections,
  getUserPreferencesDoc,
  listCompletedTitlesDoc,
  listProjectExports,
  listProjectScenes,
  listUserProjects,
  replaceProjectScenes,
  saveCompletedTitleDoc,
  saveUserPreferencesDoc,
  updateProjectFields,
  upsertSceneDoc,
} from '../lib/repository.ts';
import {
  computeFileHash,
  createImageThumbnailDataUrl,
  deleteStudioSetting,
  extractAudioDuration,
  getStudioSetting,
  saveStudioSetting,
  validateHostReferenceImage,
  videoStorage,
} from '../lib/storage.ts';
import { logStudioEvent } from '../../shared/logger.ts';
import { fetchSystemStatus } from '../lib/api.ts';
import {
  DEFAULT_AUDIO_CONFIG,
  DEFAULT_PRESENTER_PHOTOS,
  DEFAULT_PRESENTER_PIP_CONFIG,
  DEFAULT_PRESENTER_PROFILE,
  DEFAULT_REVIEW_SETTINGS,
  getCanonicalKey,
  makeCompletedTitleDocId,
  MAX_PRESENTER_PHOTOS,
  normalizeTitle,
  type AIProviderId,
  type CompletedTitle,
  type ExportRecord,
  type MediaItem,
  type PresenterPipConfig,
  type PresenterProfileConfig,
  type Project,
  type ProjectAudioConfig,
  type ProjectStatus,
  type ReviewSettings,
  type Scene,
  type ScriptRevision,
  type SystemStatus,
  type UserPreferences,
} from '../../shared/types.ts';

export interface PresenterPhotoSummary {
  key: string;
  fileName: string;
  label: string;
  fileSize: number;
  thumbnailDataUrl: string;
  assetUrl?: string;
  isDefault?: boolean;
  createdAt: string;
}

const PRESENTER_SEEDED_KEY = 'kidzoro_presenter_seeded_v2';
const PRESENTER_PROFILE_KEY = 'kidzoro_presenter_profile_v1';
const PREFERENCES_STORAGE_KEY = 'kidzoro_default_preferences_v1';
const ARCHIVED_PROJECTS_KEY = 'kidzoro_archived_projects_v1';
const IDB_PRESENTER_PROFILE_KEY = 'presenter_profile';
const IDB_PREFERENCES_KEY = 'default_preferences';

function sanitizePresenterProfile(parsed?: Partial<PresenterProfileConfig> | null): PresenterProfileConfig {
  if (!parsed) return DEFAULT_PRESENTER_PROFILE;
  const pickOptional = (val: unknown, fallback: string): string =>
    typeof val === 'string' ? val.trim() : fallback;
  return {
    name: typeof parsed.name === 'string' ? parsed.name.trim() : DEFAULT_PRESENTER_PROFILE.name,
    characterDescription: pickOptional(
      parsed.characterDescription,
      DEFAULT_PRESENTER_PROFILE.characterDescription || ''
    ),
    appearance: (parsed.appearance || DEFAULT_PRESENTER_PROFILE.appearance).trim(),
    signatureOutfit: (parsed.signatureOutfit || DEFAULT_PRESENTER_PROFILE.signatureOutfit).trim(),
    personalityStyle: pickOptional(
      parsed.personalityStyle,
      DEFAULT_PRESENTER_PROFILE.personalityStyle || ''
    ),
    studioEnvironment: (parsed.studioEnvironment || DEFAULT_PRESENTER_PROFILE.studioEnvironment).trim(),
    cameraFraming: pickOptional(
      parsed.cameraFraming,
      DEFAULT_PRESENTER_PROFILE.cameraFraming || ''
    ),
    voiceProfile: (parsed.voiceProfile || DEFAULT_PRESENTER_PROFILE.voiceProfile).trim(),
    consistencyInstructions: (
      parsed.consistencyInstructions || DEFAULT_PRESENTER_PROFILE.consistencyInstructions
    ).trim(),
    additionalInstructions: pickOptional(
      parsed.additionalInstructions,
      DEFAULT_PRESENTER_PROFILE.additionalInstructions || ''
    ),
  };
}

function loadPresenterProfile(): PresenterProfileConfig {
  try {
    const raw = localStorage.getItem(PRESENTER_PROFILE_KEY);
    if (!raw) return DEFAULT_PRESENTER_PROFILE;
    return sanitizePresenterProfile(JSON.parse(raw) as Partial<PresenterProfileConfig>);
  } catch {
    return DEFAULT_PRESENTER_PROFILE;
  }
}

function loadArchivedIds(): string[] {
  try {
    const raw = localStorage.getItem(ARCHIVED_PROJECTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'info';
  message: string;
}

const DEFAULT_PREFERENCES: UserPreferences = {
  defaultLanguage: 'Tanglish',
  defaultAspectRatio: '16:9',
  defaultDuration: 2,
  defaultScriptStyle: 'Entertaining explanation',
  defaultPresenterPosition: 'top_left',
  defaultPresenterSize: 30,
  defaultVoiceStyle: 'Mature, medium-deep native Tamil male voice speaking natural Tanglish',
  defaultMusicVolume: 0.14,
  defaultVisualStyle: 'Cinematic split-screen 30:70',
};

function sanitizePreferences(parsed?: Partial<UserPreferences> | null): UserPreferences {
  if (!parsed) return DEFAULT_PREFERENCES;
  return {
    defaultLanguage: parsed.defaultLanguage || DEFAULT_PREFERENCES.defaultLanguage,
    defaultAspectRatio: parsed.defaultAspectRatio || DEFAULT_PREFERENCES.defaultAspectRatio,
    defaultDuration: parsed.defaultDuration || DEFAULT_PREFERENCES.defaultDuration,
    defaultScriptStyle: parsed.defaultScriptStyle || DEFAULT_PREFERENCES.defaultScriptStyle,
    defaultPresenterPosition: parsed.defaultPresenterPosition || DEFAULT_PREFERENCES.defaultPresenterPosition,
    defaultPresenterSize:
      typeof parsed.defaultPresenterSize === 'number'
        ? Math.max(15, Math.min(35, parsed.defaultPresenterSize))
        : DEFAULT_PREFERENCES.defaultPresenterSize,
    defaultVoiceStyle: parsed.defaultVoiceStyle || DEFAULT_PREFERENCES.defaultVoiceStyle,
    defaultMusicVolume:
      typeof parsed.defaultMusicVolume === 'number'
        ? Math.max(0, Math.min(1, parsed.defaultMusicVolume))
        : DEFAULT_PREFERENCES.defaultMusicVolume,
    defaultVisualStyle: parsed.defaultVisualStyle || DEFAULT_PREFERENCES.defaultVisualStyle,
    ...(parsed.updatedAt ? { updatedAt: parsed.updatedAt } : {}),
  };
}

function loadStoredPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    return sanitizePreferences(JSON.parse(raw) as Partial<UserPreferences>);
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

const DRAFT_STORAGE_KEY = 'kidzoro_guest_draft_v2';

interface LocalDraftBundle {
  projects: Project[];
  scenesByProject: Record<string, Scene[]>;
  exportsByProject: Record<string, ExportRecord[]>;
  completedTitles: CompletedTitle[];
}

function loadGuestDraft(): LocalDraftBundle {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) {
      return { projects: [], scenesByProject: {}, exportsByProject: {}, completedTitles: [] };
    }
    const parsed = JSON.parse(raw) as Partial<LocalDraftBundle>;
    return {
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      scenesByProject: parsed.scenesByProject || {},
      exportsByProject: parsed.exportsByProject || {},
      completedTitles: Array.isArray(parsed.completedTitles) ? parsed.completedTitles : [],
    };
  } catch {
    return { projects: [], scenesByProject: {}, exportsByProject: {}, completedTitles: [] };
  }
}

function saveGuestDraft(bundle: LocalDraftBundle) {
  try {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(bundle));
  } catch {
    // Ignore quota errors on local backup
  }
}

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${rand}`;
}

/**
 * NOTE: A project transitions to 'Completed' ONLY after explicit user confirmation
 * via markProjectCompleted(). Drafts, exports, and abandoned projects stay non-completed.
 */
function deriveProjectStatus(
  project: Pick<
    Project,
    'generatedScript' | 'editedScript' | 'scriptApproved' | 'completedExportCount' | 'status'
  >,
  scenes: Scene[]
): ProjectStatus {
  if (project.status === 'Completed') return 'Completed';
  if (project.completedExportCount > 0) return 'Editing';
  if (scenes.length > 0) {
    const uploaded = scenes.filter((s) => Boolean(s.uploadedVideoReference)).length;
    if (uploaded === scenes.length && scenes.length > 0) return 'Editing';
    if (uploaded > 0) return 'Video Production';
    return 'Scene Prompts Ready';
  }
  if (project.scriptApproved) return 'Script Approved';
  if ((project.editedScript || project.generatedScript).trim().length > 0) {
    return 'Script Generated';
  }
  return 'Draft';
}

export interface StudioStats {
  totalProjects: number;
  inProgressProjects: number;
  pendingApprovals: number;
  scriptsGenerated: number;
  scenesCreated: number;
  videosUploaded: number;
  completedVideos: number;
}

type ProjectPatch = Partial<
  Pick<
    Project,
    | 'projectName'
    | 'reviewSettings'
    | 'generatedScript'
    | 'editedScript'
    | 'scriptApproved'
    | 'approvedScript'
    | 'approvedVersion'
    | 'currentVersion'
    | 'scenesScriptVersion'
    | 'scenesOutdated'
    | 'scriptRevisions'
    | 'lastProviderUsed'
    | 'lastModelUsed'
    | 'timelineOrder'
    | 'exportFrameRate'
    | 'exportQuality'
    | 'completedExportCount'
    | 'promptsDownloadedAt'
    | 'status'
  >
>;

interface StudioContextValue {
  projects: Project[];
  completedTitles: CompletedTitle[];
  activeProjectId: string | null;
  activeProject: Project | null;
  scenes: Scene[];
  exportsHistory: ExportRecord[];
  thumbnails: Record<string, string>;
  presenterPhotos: PresenterPhotoSummary[];
  presenterProfile: PresenterProfileConfig;
  archivedProjectIds: string[];
  audioConfigs: Record<string, ProjectAudioConfig>;
  activeAudioConfig: ProjectAudioConfig;
  activePipConfig: PresenterPipConfig;
  preferences: UserPreferences;
  systemStatus: SystemStatus;
  loadingProjects: boolean;
  loadingScenes: boolean;
  syncError: string | null;
  toasts: ToastItem[];
  stats: StudioStats;
  isCloudSynced: boolean;
  pushToast: (message: string, tone?: ToastItem['tone']) => void;
  dismissToast: (id: string) => void;
  refreshSystemStatus: () => Promise<void>;
  savePresenterProfile: (profile: PresenterProfileConfig) => void;
  resetPresenterProfile: () => void;
  uploadPresenterPhoto: (file: File) => Promise<void>;
  replacePresenterPhoto: (key: string, file: File) => Promise<void>;
  deletePresenterPhoto: (key: string) => Promise<void>;
  restoreDefaultPresenterPhotos: () => Promise<void>;
  toggleArchiveProject: (projectId: string) => void;
  uploadProjectAudio: (projectId: string, track: 'narration' | 'music', file: File) => Promise<void>;
  saveGeneratedNarrationBlob: (projectId: string, blob: Blob, fileName: string) => Promise<void>;
  removeProjectAudio: (projectId: string, track: 'narration' | 'music') => Promise<void>;
  updateProjectAudioConfig: (projectId: string, patch: Partial<ProjectAudioConfig>) => void;
  updateProjectPipConfig: (projectId: string, patch: Partial<PresenterPipConfig>) => void;
  selectProject: (projectId: string | null) => void;
  isTitleCompleted: (media: MediaItem) => boolean;
  isProjectCompleted: (projectId: string) => boolean;
  findExistingProjectForMedia: (media: MediaItem) => Project | null;
  getCompletedExclusions: () => { excludeIds: string[]; excludeTitles: string[] };
  markProjectCompleted: (projectId: string) => Promise<CompletedTitle | null>;
  restoreCompletedTitle: (titleId: string) => Promise<void>;
  createProjectFromMedia: (
    media: MediaItem,
    overrides?: Partial<ReviewSettings>,
    customName?: string
  ) => Promise<Project>;
  updateProject: (projectId: string, patch: ProjectPatch) => Promise<void>;
  addScriptRevision: (
    projectId: string,
    content: string,
    label: string,
    opts?: {
      instruction?: string;
      provider?: AIProviderId;
      model?: string;
      setAsGenerated?: boolean;
    }
  ) => Promise<number>;
  approveScript: (projectId: string, scriptText?: string) => Promise<void>;
  restoreScriptRevision: (projectId: string, version: number) => Promise<void>;
  renameProject: (projectId: string, newName: string) => Promise<void>;
  duplicateProject: (projectId: string) => Promise<Project | null>;
  deleteProject: (projectId: string) => Promise<void>;
  replaceScenes: (
    projectId: string,
    incomingScenes: Array<
      Omit<
        Scene,
        'id' | 'projectId' | 'uploadedVideoReference' | 'status' | 'promptMarkedGenerated' | 'updatedAt'
      >
    >,
    meta?: { provider?: AIProviderId; model?: string }
  ) => Promise<Scene[]>;
  updateScene: (scene: Scene) => Promise<void>;
  reorderTimeline: (projectId: string, orderedSceneIds: string[]) => Promise<void>;
  refreshThumbnailsForProject: (projectId: string) => Promise<void>;
  addExportRecord: (record: Omit<ExportRecord, 'id' | 'createdAt'>) => Promise<ExportRecord>;
  savePreferences: (prefs: UserPreferences) => Promise<void>;
  syncGuestProjectsToCloud: () => Promise<number>;
}

const AUDIO_CFG_KEY = 'kidzoro_project_audio_cfg_v1';
const PIP_CFG_KEY = 'kidzoro_project_pip_cfg_v1';

function loadAudioConfigs(): Record<string, ProjectAudioConfig> {
  try {
    const raw = localStorage.getItem(AUDIO_CFG_KEY);
    return raw ? (JSON.parse(raw) as Record<string, ProjectAudioConfig>) : {};
  } catch {
    return {};
  }
}

function loadPipConfigs(): Record<string, PresenterPipConfig> {
  try {
    const raw = localStorage.getItem(PIP_CFG_KEY);
    return raw ? (JSON.parse(raw) as Record<string, PresenterPipConfig>) : {};
  } catch {
    return {};
  }
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function StudioProvider({ children }: { children: ReactNode }) {
  const { user, authReady } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [completedTitles, setCompletedTitles] = useState<CompletedTitle[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [exportsHistory, setExportsHistory] = useState<ExportRecord[]>([]);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [presenterPhotos, setPresenterPhotos] = useState<PresenterPhotoSummary[]>([]);
  const [presenterProfile, setPresenterProfile] = useState<PresenterProfileConfig>(loadPresenterProfile);
  const [archivedProjectIds, setArchivedProjectIds] = useState<string[]>(loadArchivedIds);
  const [audioConfigs, setAudioConfigs] = useState<Record<string, ProjectAudioConfig>>(loadAudioConfigs);
  const [pipConfigs, setPipConfigs] = useState<Record<string, PresenterPipConfig>>(loadPipConfigs);
  const [preferences, setPreferences] = useState<UserPreferences>(loadStoredPreferences);
  const [systemStatus, setSystemStatus] = useState<SystemStatus>({
    geminiConfigured: false,
    openaiConfigured: false,
    claudeConfigured: false,
    jikanAvailable: true,
    anilistAvailable: true,
    itunesAvailable: true,
    tvmazeAvailable: true,
    ffmpegAvailable: true,
    firebaseConfigured: true,
  });
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [loadingScenes, setLoadingScenes] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const guestBundleRef = useRef<LocalDraftBundle>(loadGuestDraft());
  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || null,
    [projects, activeProjectId]
  );
  const activeAudioConfig = useMemo(() => {
    const base: ProjectAudioConfig = {
      ...DEFAULT_AUDIO_CONFIG,
      musicVolume: preferences.defaultMusicVolume ?? DEFAULT_AUDIO_CONFIG.musicVolume,
    };
    return activeProjectId ? { ...base, ...(audioConfigs[activeProjectId] || {}) } : base;
  }, [activeProjectId, audioConfigs, preferences.defaultMusicVolume]);
  const activePipConfig = useMemo<PresenterPipConfig>(() => {
    const base: PresenterPipConfig = {
      ...DEFAULT_PRESENTER_PIP_CONFIG,
      position: preferences.defaultPresenterPosition || DEFAULT_PRESENTER_PIP_CONFIG.position,
      sizePercent: preferences.defaultPresenterSize ?? DEFAULT_PRESENTER_PIP_CONFIG.sizePercent,
    };
    return activeProjectId ? { ...base, ...(pipConfigs[activeProjectId] || {}) } : base;
  }, [activeProjectId, pipConfigs, preferences.defaultPresenterPosition, preferences.defaultPresenterSize]);

  const pushToast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshSystemStatus = useCallback(async () => {
    try {
      const status = await fetchSystemStatus();
      setSystemStatus(status);
    } catch {
      // Keep prior status if offline
    }
  }, []);

  const seedDefaultPresenterPhotosToDb = useCallback(async () => {
    for (let i = 0; i < DEFAULT_PRESENTER_PHOTOS.length; i++) {
      const def = DEFAULT_PRESENTER_PHOTOS[i];
      try {
        const res = await fetch(def.url);
        if (!res.ok) continue;
        const blob = await res.blob();
        const fileHash = await computeFileHash(blob);
        const createdAt = new Date(Date.now() + i * 10).toISOString();
        await videoStorage.saveMedia({
          key: def.key,
          projectId: '__presenter__',
          kind: 'presenter_photo',
          fileName: def.fileName,
          mimeType: blob.type || 'image/webp',
          fileSize: blob.size,
          duration: 0,
          width: 0,
          height: 0,
          fileHash,
          thumbnailDataUrl: def.url,
          blob,
          createdAt,
        });
      } catch {
        // Ignore single fetch failure
      }
    }
    try {
      localStorage.setItem(PRESENTER_SEEDED_KEY, '1');
    } catch {
      // Ignore storage error
    }
  }, []);

  const refreshPresenterPhotos = useCallback(async (allowSeed = false) => {
    try {
      let list = await videoStorage.listByKind('presenter_photo');
      if (allowSeed) {
        const alreadySeeded = localStorage.getItem(PRESENTER_SEEDED_KEY) === '1';
        const onlyOldDefaults =
          list.length > 0 &&
          list.every((item) => /^default_presenter_[1-4]$/.test(item.key));
        if (!alreadySeeded && (list.length === 0 || onlyOldDefaults)) {
          for (const old of list) {
            await videoStorage.deleteMedia(old.key).catch(() => undefined);
          }
          await seedDefaultPresenterPhotosToDb();
          list = await videoStorage.listByKind('presenter_photo');
        }
      }
      const defaultMeta = new Map(DEFAULT_PRESENTER_PHOTOS.map((d) => [d.key, d]));
      setPresenterPhotos(
        list
          .map((item) => {
            const def = defaultMeta.get(item.key);
            return {
              key: item.key,
              fileName: item.fileName,
              label: def?.label || item.fileName,
              fileSize: item.fileSize,
              thumbnailDataUrl: item.thumbnailDataUrl || def?.url || '',
              assetUrl: def?.url,
              isDefault: Boolean(def),
              createdAt: item.createdAt,
            };
          })
          .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      );
    } catch {
      // Fallback preview to bundled default assets if IndexedDB is blocked
      setPresenterPhotos(
        DEFAULT_PRESENTER_PHOTOS.map((def, i) => ({
          key: def.key,
          fileName: def.fileName,
          label: def.label,
          fileSize: 0,
          thumbnailDataUrl: def.url,
          assetUrl: def.url,
          isDefault: true,
          createdAt: new Date(Date.now() + i * 10).toISOString(),
        }))
      );
    }
  }, [seedDefaultPresenterPhotosToDb]);

  useEffect(() => {
    void refreshSystemStatus();
    void refreshPresenterPhotos(true);
    let cancelled = false;
    const hydrateSettingsFromIdb = async () => {
      try {
        const [storedProfile, storedPrefs] = await Promise.all([
          getStudioSetting<Partial<PresenterProfileConfig>>(IDB_PRESENTER_PROFILE_KEY),
          getStudioSetting<Partial<UserPreferences>>(IDB_PREFERENCES_KEY),
        ]);
        if (cancelled) return;
        if (storedProfile) {
          const cleanProfile = sanitizePresenterProfile(storedProfile);
          setPresenterProfile(cleanProfile);
          try {
            localStorage.setItem(PRESENTER_PROFILE_KEY, JSON.stringify(cleanProfile));
          } catch {
            // Ignore localStorage quota error
          }
        } else {
          await saveStudioSetting(IDB_PRESENTER_PROFILE_KEY, loadPresenterProfile());
        }
        if (storedPrefs) {
          const cleanPrefs = sanitizePreferences(storedPrefs);
          setPreferences(cleanPrefs);
          try {
            localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(cleanPrefs));
          } catch {
            // Ignore localStorage quota error
          }
        } else {
          await saveStudioSetting(IDB_PREFERENCES_KEY, loadStoredPreferences());
        }
      } catch {
        // IndexedDB unavailable; localStorage fallback remains active
      }
    };
    void hydrateSettingsFromIdb();
    return () => {
      cancelled = true;
    };
  }, [refreshSystemStatus, refreshPresenterPhotos]);

  const savePresenterProfile = useCallback(
    (profile: PresenterProfileConfig) => {
      const cleaned = sanitizePresenterProfile(profile);
      setPresenterProfile(cleaned);
      try {
        localStorage.setItem(PRESENTER_PROFILE_KEY, JSON.stringify(cleaned));
      } catch {
        // Ignore quota errors
      }
      void saveStudioSetting(IDB_PRESENTER_PROFILE_KEY, cleaned).catch(() => undefined);
      const populatedFields = Object.entries(cleaned).filter(
        ([, v]) => typeof v === 'string' && v.trim().length > 0
      ).length;
      logStudioEvent('SUCCESS', 'HOST_TEMPLATE_UPDATED', {
        action: 'profile_saved',
        count: populatedFields,
        hasCustomName: Boolean(cleaned.name.trim()),
        status: 'ok',
      });
      pushToast('Permanent host template saved locally in IndexedDB as default template.', 'success');
    },
    [pushToast]
  );

  const resetPresenterProfile = useCallback(() => {
    setPresenterProfile(DEFAULT_PRESENTER_PROFILE);
    try {
      localStorage.removeItem(PRESENTER_PROFILE_KEY);
    } catch {
      // Ignore storage error
    }
    void deleteStudioSetting(IDB_PRESENTER_PROFILE_KEY).catch(() => undefined);
    logStudioEvent('INFO', 'HOST_TEMPLATE_UPDATED', {
      action: 'profile_reset',
      status: 'ok',
    });
    pushToast('Host template reset to KidZoro default.', 'info');
  }, [pushToast]);

  const uploadPresenterPhoto = useCallback(
    async (file: File) => {
      const validation = validateHostReferenceImage(file);
      if (!validation.valid) {
        throw new Error(validation.error || 'Invalid reference image file.');
      }
      const existing = await videoStorage.listByKind('presenter_photo').catch(() => []);
      if (existing.length >= MAX_PRESENTER_PHOTOS) {
        throw new Error(
          `Maximum ${MAX_PRESENTER_PHOTOS} presenter reference photos allowed. Replace or delete one first.`
        );
      }
      const key = makeId('presenter');
      const [fileHash, thumbnailDataUrl] = await Promise.all([
        computeFileHash(file),
        createImageThumbnailDataUrl(file, 480),
      ]);
      await videoStorage.saveMedia({
        key,
        projectId: '__presenter__',
        kind: 'presenter_photo',
        fileName: file.name,
        mimeType: file.type || 'image/jpeg',
        fileSize: file.size,
        duration: 0,
        width: 0,
        height: 0,
        fileHash,
        thumbnailDataUrl,
        blob: file,
        createdAt: new Date().toISOString(),
      });
      await refreshPresenterPhotos(false);
      logStudioEvent('SUCCESS', 'HOST_TEMPLATE_UPDATED', {
        action: 'photo_uploaded',
        count: existing.length + 1,
        status: 'ok',
      });
      pushToast(`Saved presenter reference photo "${file.name}".`, 'success');
    },
    [refreshPresenterPhotos, pushToast]
  );

  const replacePresenterPhoto = useCallback(
    async (targetKey: string, file: File) => {
      const validation = validateHostReferenceImage(file);
      if (!validation.valid) {
        throw new Error(validation.error || 'Invalid reference image file.');
      }
      const existing = await videoStorage.getMedia(targetKey).catch(() => null);
      const [fileHash, thumbnailDataUrl] = await Promise.all([
        computeFileHash(file),
        createImageThumbnailDataUrl(file, 480),
      ]);
      await videoStorage.saveMedia({
        key: targetKey,
        projectId: '__presenter__',
        kind: 'presenter_photo',
        fileName: file.name,
        mimeType: file.type || 'image/jpeg',
        fileSize: file.size,
        duration: 0,
        width: 0,
        height: 0,
        fileHash,
        thumbnailDataUrl,
        blob: file,
        createdAt: existing?.createdAt || new Date().toISOString(),
      });
      await refreshPresenterPhotos(false);
      logStudioEvent('SUCCESS', 'HOST_TEMPLATE_UPDATED', {
        action: 'photo_replaced',
        status: 'ok',
      });
      pushToast(`Replaced presenter reference photo with "${file.name}".`, 'success');
    },
    [refreshPresenterPhotos, pushToast]
  );

  const deletePresenterPhoto = useCallback(
    async (key: string) => {
      await videoStorage.deleteMedia(key).catch(() => undefined);
      const remaining = await videoStorage.listByKind('presenter_photo').catch(() => []);
      await refreshPresenterPhotos(false);
      logStudioEvent('INFO', 'HOST_TEMPLATE_UPDATED', {
        action: 'photo_deleted',
        count: remaining.length,
        status: 'ok',
      });
      pushToast('Presenter reference photo removed. Text settings preserved.', 'info');
    },
    [refreshPresenterPhotos, pushToast]
  );

  const restoreDefaultPresenterPhotos = useCallback(async () => {
    const existing = await videoStorage.listByKind('presenter_photo').catch(() => []);
    for (const item of existing) {
      if (item.key.startsWith('default_presenter_')) {
        await videoStorage.deleteMedia(item.key).catch(() => undefined);
      }
    }
    await seedDefaultPresenterPhotosToDb();
    await refreshPresenterPhotos(false);
    const updated = await videoStorage.listByKind('presenter_photo').catch(() => []);
    logStudioEvent('INFO', 'HOST_TEMPLATE_UPDATED', {
      action: 'photos_restored',
      count: updated.length,
      status: 'ok',
    });
    pushToast('Restored approved default KidZoro presenter photos.', 'success');
  }, [seedDefaultPresenterPhotosToDb, refreshPresenterPhotos, pushToast]);

  const toggleArchiveProject = useCallback(
    (projectId: string) => {
      setArchivedProjectIds((prev) => {
        const exists = prev.includes(projectId);
        const next = exists ? prev.filter((id) => id !== projectId) : [...prev, projectId];
        try {
          localStorage.setItem(ARCHIVED_PROJECTS_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage error
        }
        pushToast(exists ? 'Project restored from Archive.' : 'Project moved to Archive.', 'info');
        return next;
      });
    },
    [pushToast]
  );

  const persistAudioConfigs = useCallback((next: Record<string, ProjectAudioConfig>) => {
    setAudioConfigs(next);
    try {
      localStorage.setItem(AUDIO_CFG_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  }, []);

  const updateProjectAudioConfig = useCallback(
    (projectId: string, patch: Partial<ProjectAudioConfig>) => {
      setAudioConfigs((prev) => {
        const merged: ProjectAudioConfig = {
          ...DEFAULT_AUDIO_CONFIG,
          ...(prev[projectId] || {}),
          ...patch,
        };
        const next = { ...prev, [projectId]: merged };
        try {
          localStorage.setItem(AUDIO_CFG_KEY, JSON.stringify(next));
        } catch {
          // Ignore quota errors
        }
        return next;
      });
    },
    []
  );

  const uploadProjectAudio = useCallback(
    async (projectId: string, track: 'narration' | 'music', file: File) => {
      const key = `${projectId}_${track}`;
      const [fileHash, duration] = await Promise.all([
        computeFileHash(file),
        extractAudioDuration(file),
      ]);
      await videoStorage.saveMedia({
        key,
        projectId,
        kind: track,
        fileName: file.name,
        mimeType: file.type || 'audio/mpeg',
        fileSize: file.size,
        duration,
        width: 0,
        height: 0,
        fileHash,
        thumbnailDataUrl: '',
        blob: file,
        createdAt: new Date().toISOString(),
      });
      const audioRef = {
        audioId: key,
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || 'audio/mpeg',
        duration,
        uploadedAt: new Date().toISOString(),
      };
      updateProjectAudioConfig(
        projectId,
        track === 'narration' ? { narrationRef: audioRef } : { musicRef: audioRef }
      );
      pushToast(`Uploaded ${track === 'narration' ? 'narration audio' : 'background music'}.`, 'success');
    },
    [updateProjectAudioConfig, pushToast]
  );

  const saveGeneratedNarrationBlob = useCallback(
    async (projectId: string, blob: Blob, fileName: string) => {
      const key = `${projectId}_narration`;
      const [fileHash, duration] = await Promise.all([
        computeFileHash(blob),
        extractAudioDuration(blob),
      ]);
      await videoStorage.saveMedia({
        key,
        projectId,
        kind: 'narration',
        fileName,
        mimeType: blob.type || 'audio/wav',
        fileSize: blob.size,
        duration,
        width: 0,
        height: 0,
        fileHash,
        thumbnailDataUrl: '',
        blob,
        createdAt: new Date().toISOString(),
      });
      updateProjectAudioConfig(projectId, {
        narrationRef: {
          audioId: key,
          fileName,
          fileSize: blob.size,
          mimeType: blob.type || 'audio/wav',
          duration,
          uploadedAt: new Date().toISOString(),
        },
      });
    },
    [updateProjectAudioConfig]
  );

  const updateProjectPipConfig = useCallback(
    (projectId: string, patch: Partial<PresenterPipConfig>) => {
      setPipConfigs((prev) => {
        const merged: PresenterPipConfig = {
          ...DEFAULT_PRESENTER_PIP_CONFIG,
          ...(prev[projectId] || {}),
          ...patch,
        };
        const next = { ...prev, [projectId]: merged };
        try {
          localStorage.setItem(PIP_CFG_KEY, JSON.stringify(next));
        } catch {
          // Ignore quota error
        }
        return next;
      });
    },
    []
  );

  const removeProjectAudio = useCallback(
    async (projectId: string, track: 'narration' | 'music') => {
      const key = `${projectId}_${track}`;
      await videoStorage.deleteMedia(key).catch(() => undefined);
      updateProjectAudioConfig(
        projectId,
        track === 'narration' ? { narrationRef: null } : { musicRef: null }
      );
      pushToast(`Removed ${track === 'narration' ? 'narration audio' : 'background music'}.`, 'info');
    },
    [updateProjectAudioConfig, pushToast]
  );
  void persistAudioConfigs;

  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;

    const load = async () => {
      setLoadingProjects(true);
      setSyncError(null);
      if (user) {
        try {
          const [cloudProjects, cloudPrefs, cloudCompleted] = await Promise.all([
            listUserProjects(user.uid),
            getUserPreferencesDoc(user.uid),
            listCompletedTitlesDoc(user.uid),
          ]);
          if (cancelled) return;
          setProjects(cloudProjects);
          setCompletedTitles(cloudCompleted);
          if (cloudPrefs) {
            const cleanPrefs = sanitizePreferences(cloudPrefs);
            setPreferences(cleanPrefs);
            try {
              localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(cleanPrefs));
            } catch {
              // Ignore quota errors
            }
            void saveStudioSetting(IDB_PREFERENCES_KEY, cleanPrefs).catch(() => undefined);
          }
          setActiveProjectId((prev) =>
            prev && cloudProjects.some((p) => p.id === prev) ? prev : cloudProjects[0]?.id || null
          );
        } catch (err) {
          if (cancelled) return;
          setSyncError(err instanceof Error ? err.message : 'Unable to load projects from Firestore.');
        } finally {
          if (!cancelled) setLoadingProjects(false);
        }
      } else {
        const draft = loadGuestDraft();
        guestBundleRef.current = draft;
        setProjects(draft.projects);
        setCompletedTitles(draft.completedTitles);
        setActiveProjectId((prev) =>
          prev && draft.projects.some((p) => p.id === prev) ? prev : draft.projects[0]?.id || null
        );
        setLoadingProjects(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  const refreshThumbnailsForProject = useCallback(async (projectId: string) => {
    try {
      const records = await videoStorage.listByProject(projectId);
      const map: Record<string, string> = {};
      for (const rec of records) {
        if (rec.kind === 'clip' && rec.thumbnailDataUrl) {
          map[rec.key] = rec.thumbnailDataUrl;
        }
      }
      setThumbnails((prev) => ({ ...prev, ...map }));
    } catch {
      // Ignore thumbnail lookup failures
    }
  }, []);

  useEffect(() => {
    if (!activeProjectId) {
      setScenes([]);
      setExportsHistory([]);
      return;
    }
    let cancelled = false;
    const loadProjectDetails = async () => {
      setLoadingScenes(true);
      try {
        if (user) {
          const [loadedScenes, loadedExports] = await Promise.all([
            listProjectScenes(user.uid, activeProjectId),
            listProjectExports(user.uid, activeProjectId),
          ]);
          if (cancelled) return;
          setScenes(loadedScenes);
          setExportsHistory(loadedExports);
        } else {
          const draft = guestBundleRef.current;
          setScenes(draft.scenesByProject[activeProjectId] || []);
          setExportsHistory(draft.exportsByProject[activeProjectId] || []);
        }
        await refreshThumbnailsForProject(activeProjectId);
      } catch (err) {
        if (cancelled) return;
        setSyncError(err instanceof Error ? err.message : 'Unable to load project scenes.');
      } finally {
        if (!cancelled) setLoadingScenes(false);
      }
    };

    void loadProjectDetails();
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, user, refreshThumbnailsForProject]);

  const persistGuestState = useCallback(
    (
      nextProjects: Project[],
      nextScenesByProject?: Record<string, Scene[]>,
      nextExportsByProject?: Record<string, ExportRecord[]>,
      nextCompletedTitles?: CompletedTitle[]
    ) => {
      const next: LocalDraftBundle = {
        projects: nextProjects,
        scenesByProject: nextScenesByProject ?? guestBundleRef.current.scenesByProject,
        exportsByProject: nextExportsByProject ?? guestBundleRef.current.exportsByProject,
        completedTitles: nextCompletedTitles ?? guestBundleRef.current.completedTitles,
      };
      guestBundleRef.current = next;
      saveGuestDraft(next);
    },
    []
  );

  const selectProject = useCallback((projectId: string | null) => {
    setActiveProjectId(projectId);
  }, []);

  const getCompletedExclusions = useCallback(() => {
    const excludeIds: string[] = [];
    const excludeTitles: string[] = [];
    for (const c of completedTitles) {
      if (c.canonicalKey) excludeIds.push(c.canonicalKey);
      if (c.externalId) excludeIds.push(c.externalId);
      if (c.id) excludeIds.push(c.id);
      const norm = c.normalizedTitle || normalizeTitle(c.title);
      if (norm) {
        if (c.releaseYear && /^\d{4}$/.test(c.releaseYear)) {
          excludeTitles.push(`${norm}::${c.releaseYear}`);
        } else {
          excludeTitles.push(norm);
        }
      }
    }
    return { excludeIds, excludeTitles };
  }, [completedTitles]);

  const isTitleCompleted = useCallback(
    (media: MediaItem): boolean => {
      const cKey = (media.canonicalKey || getCanonicalKey(media)).toLowerCase();
      const norm = normalizeTitle(media.title);
      const year = (media.releaseYear || '').slice(0, 4);
      return completedTitles.some((c) => {
        if (c.canonicalKey.toLowerCase() === cKey) return true;
        if (media.malId && c.canonicalKey.toLowerCase() === `mal:${media.malId}`) return true;
        if (norm && c.normalizedTitle === norm) {
          // If both records carry a 4-digit release year, allow remakes from different years
          if (c.releaseYear && /^\d{4}$/.test(c.releaseYear) && /^\d{4}$/.test(year)) {
            return c.releaseYear === year;
          }
          return true;
        }
        return false;
      });
    },
    [completedTitles]
  );

  const isProjectCompleted = useCallback(
    (projectId: string): boolean => {
      return completedTitles.some((c) => c.projectId === projectId);
    },
    [completedTitles]
  );

  const findExistingProjectForMedia = useCallback(
    (media: MediaItem): Project | null => {
      const cKey = (media.canonicalKey || getCanonicalKey(media)).toLowerCase();
      const norm = normalizeTitle(media.title);
      return (
        projects.find((p) => {
          const pKey = getCanonicalKey(p.contentMetadata).toLowerCase();
          const pNorm = normalizeTitle(p.contentTitle);
          return pKey === cKey || (norm && pNorm === norm);
        }) || null
      );
    },
    [projects]
  );

  const createProjectFromMedia = useCallback(
    async (
      media: MediaItem,
      overrides?: Partial<ReviewSettings>,
      customName?: string
    ): Promise<Project> => {
      const canonicalKey = media.canonicalKey || getCanonicalKey(media);
      const enrichedMedia: MediaItem = { ...media, canonicalKey };
      const now = new Date().toISOString();
      const id = makeId('proj');
      const settings: ReviewSettings = {
        ...DEFAULT_REVIEW_SETTINGS,
        duration: preferences.defaultDuration,
        language: preferences.defaultLanguage,
        aspectRatio: preferences.defaultAspectRatio,
        scriptStyle: preferences.defaultScriptStyle,
        ...overrides,
      };
      const project: Project = {
        id,
        ownerId: user?.uid || 'local_guest',
        projectName: (customName?.trim() || `${media.title} Review`).slice(0, 160),
        category: media.category,
        contentTitle: media.title,
        contentMetadata: enrichedMedia,
        reviewSettings: settings,
        generatedScript: '',
        editedScript: '',
        scriptApproved: false,
        approvedScript: '',
        approvedVersion: 0,
        currentVersion: 0,
        scenesScriptVersion: 0,
        scenesOutdated: false,
        scriptRevisions: [],
        lastProviderUsed: null,
        lastModelUsed: null,
        timelineOrder: [],
        exportFrameRate: 30,
        exportQuality: 'high',
        sceneCount: 0,
        uploadedCount: 0,
        readyCount: 0,
        completedExportCount: 0,
        status: 'Draft',
        createdAt: now,
        updatedAt: now,
      };

      if (user) {
        await createProjectDoc(user.uid, project);
      }

      setProjects((prev) => {
        const next = [project, ...prev];
        if (!user) persistGuestState(next);
        return next;
      });
      setActiveProjectId(project.id);
      setScenes([]);
      setExportsHistory([]);
      if (media.category === 'anime') {
        logStudioEvent('INFO', 'ANIME_SELECTED', {
          projectId: project.id,
          category: media.category,
          title: media.title,
        });
      } else if (media.category === 'movies') {
        logStudioEvent('INFO', 'MOVIE_SELECTED', {
          projectId: project.id,
          category: media.category,
          title: media.title,
        });
      }
      logStudioEvent('SUCCESS', 'PROJECT_CREATED', {
        projectId: project.id,
        category: project.category,
        title: project.contentTitle,
        language: settings.language,
      });
      pushToast(`Project "${project.projectName}" created.`, 'success');
      return project;
    },
    [user, preferences, persistGuestState, pushToast]
  );

  const updateProject = useCallback(
    async (projectId: string, patch: ProjectPatch) => {
      const target = projects.find((p) => p.id === projectId);
      if (!target) return;

      const projectScenes =
        activeProjectId === projectId
          ? scenes
          : guestBundleRef.current.scenesByProject[projectId] || [];
      const merged: Project = {
        ...target,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      const nextStatus = patch.status ?? deriveProjectStatus(merged, projectScenes);
      merged.status = nextStatus;

      if (user) {
        await updateProjectFields(projectId, { ...patch, status: nextStatus });
      }

      setProjects((prev) => {
        const next = prev.map((p) => (p.id === projectId ? merged : p));
        if (!user) persistGuestState(next);
        return next;
      });
    },
    [projects, activeProjectId, scenes, user, persistGuestState]
  );

  const markProjectCompleted = useCallback(
    async (projectId: string): Promise<CompletedTitle | null> => {
      const target = projects.find((p) => p.id === projectId);
      if (!target) return null;
      if (target.completedExportCount <= 0) {
        pushToast('Export the final MP4 video first before marking this title as completed.', 'error');
        return null;
      }

      const canonicalKey = getCanonicalKey(target.contentMetadata);
      const record: CompletedTitle = {
        id: makeCompletedTitleDocId(canonicalKey),
        ownerId: user?.uid || 'local_guest',
        externalId: target.contentMetadata.externalId || canonicalKey,
        canonicalKey,
        source: target.contentMetadata.source,
        category: target.category,
        title: target.contentTitle,
        normalizedTitle: normalizeTitle(target.contentTitle),
        posterUrl: target.contentMetadata.posterUrl,
        releaseYear: target.contentMetadata.releaseYear || '',
        projectId: target.id,
        status: 'completed',
        completedAt: new Date().toISOString(),
      };

      if (user) {
        await saveCompletedTitleDoc(user.uid, record);
        await updateProjectFields(projectId, { status: 'Completed' });
      }

      const nextCompleted = [record, ...completedTitles.filter((c) => c.id !== record.id)];
      setCompletedTitles(nextCompleted);
      setProjects((prev) => {
        const next = prev.map((p) =>
          p.id === projectId
            ? { ...p, status: 'Completed' as ProjectStatus, updatedAt: new Date().toISOString() }
            : p
        );
        if (!user) persistGuestState(next, undefined, undefined, nextCompleted);
        return next;
      });
      pushToast(`"${target.contentTitle}" marked Completed and excluded from future discovery.`, 'success');
      return record;
    },
    [projects, completedTitles, user, persistGuestState, pushToast]
  );

  const restoreCompletedTitle = useCallback(
    async (titleId: string) => {
      const existing = completedTitles.find((c) => c.id === titleId);
      if (!existing) return;

      if (user) {
        await deleteCompletedTitleDoc(user.uid, titleId);
        const linked = projects.find((p) => p.id === existing.projectId && p.status === 'Completed');
        if (linked) {
          await updateProjectFields(linked.id, { status: 'Editing' });
        }
      }

      const nextCompleted = completedTitles.filter((c) => c.id !== titleId);
      setCompletedTitles(nextCompleted);
      setProjects((prev) => {
        const next = prev.map((p) =>
          p.id === existing.projectId && p.status === 'Completed'
            ? { ...p, status: 'Editing' as ProjectStatus, updatedAt: new Date().toISOString() }
            : p
        );
        if (!user) persistGuestState(next, undefined, undefined, nextCompleted);
        return next;
      });
      pushToast(`"${existing.title}" restored to future recommendations.`, 'info');
    },
    [completedTitles, projects, user, persistGuestState, pushToast]
  );

  const addScriptRevision = useCallback(
    async (
      projectId: string,
      content: string,
      label: string,
      opts?: {
        instruction?: string;
        provider?: AIProviderId;
        model?: string;
        setAsGenerated?: boolean;
      }
    ): Promise<number> => {
      const target = projects.find((p) => p.id === projectId);
      if (!target) return 0;

      const nextVersion = (target.currentVersion || 0) + 1;
      const rev: ScriptRevision = {
        version: nextVersion,
        content,
        label: label.slice(0, 160),
        ...(opts?.instruction ? { instruction: opts.instruction.slice(0, 500) } : {}),
        ...(opts?.provider ? { provider: opts.provider } : {}),
        ...(opts?.model ? { model: opts.model } : {}),
        createdAt: new Date().toISOString(),
      };
      const nextRevisions = [...(target.scriptRevisions || []), rev].slice(-20);
      const hasExistingScenes =
        target.sceneCount > 0 || (activeProjectId === projectId && scenes.length > 0);
      const scenesOutdated = hasExistingScenes && target.scenesScriptVersion !== nextVersion;

      await updateProject(projectId, {
        ...(opts?.setAsGenerated ? { generatedScript: content } : {}),
        editedScript: content,
        currentVersion: nextVersion,
        scriptApproved: false,
        scenesOutdated,
        scriptRevisions: nextRevisions,
        ...(opts?.provider ? { lastProviderUsed: opts.provider } : {}),
        ...(opts?.model ? { lastModelUsed: opts.model } : {}),
      });
      return nextVersion;
    },
    [projects, activeProjectId, scenes.length, updateProject]
  );

  const approveScript = useCallback(
    async (projectId: string, scriptText?: string) => {
      const target = projects.find((p) => p.id === projectId);
      if (!target) return;

      const finalScript = (scriptText ?? target.editedScript ?? target.generatedScript).trim();
      if (!finalScript) return;

      const changedFromCurrent =
        finalScript !== (target.editedScript || '').trim() || target.currentVersion === 0;
      const versionToApprove = changedFromCurrent
        ? (target.currentVersion || 0) + 1
        : target.currentVersion;

      let nextRevisions = target.scriptRevisions || [];
      if (changedFromCurrent) {
        nextRevisions = [
          ...nextRevisions,
          {
            version: versionToApprove,
            content: finalScript,
            label: 'Approved Snapshot',
            createdAt: new Date().toISOString(),
          },
        ].slice(-20);
      }

      const hasExistingScenes =
        target.sceneCount > 0 || (activeProjectId === projectId && scenes.length > 0);
      const scenesOutdated =
        hasExistingScenes && target.scenesScriptVersion !== versionToApprove;

      await updateProject(projectId, {
        editedScript: finalScript,
        approvedScript: finalScript,
        scriptApproved: true,
        currentVersion: versionToApprove,
        approvedVersion: versionToApprove,
        scenesOutdated,
        scriptRevisions: nextRevisions,
      });
      pushToast(`Script v${versionToApprove} approved and locked for scene prompts.`, 'success');
    },
    [projects, activeProjectId, scenes.length, updateProject, pushToast]
  );

  const restoreScriptRevision = useCallback(
    async (projectId: string, version: number) => {
      const target = projects.find((p) => p.id === projectId);
      if (!target) return;
      const rev = (target.scriptRevisions || []).find((r) => r.version === version);
      if (!rev) return;

      await addScriptRevision(projectId, rev.content, `Restored from v${version}`);
      pushToast(`Restored draft from version v${version}. Re-approve when ready.`, 'info');
    },
    [projects, addScriptRevision, pushToast]
  );

  const renameProject = useCallback(
    async (projectId: string, newName: string) => {
      const trimmed = newName.trim().slice(0, 160);
      if (!trimmed) return;
      await updateProject(projectId, { projectName: trimmed });
      pushToast('Project renamed.', 'success');
    },
    [updateProject, pushToast]
  );

  const duplicateProject = useCallback(
    async (projectId: string): Promise<Project | null> => {
      const source = projects.find((p) => p.id === projectId);
      if (!source) return null;
      const now = new Date().toISOString();
      const newId = makeId('proj');

      const sourceScenes = user
        ? await listProjectScenes(user.uid, projectId)
        : guestBundleRef.current.scenesByProject[projectId] || [];

      const idMap = new Map<string, string>();
      const clonedScenes: Scene[] = sourceScenes.map((s) => {
        const nextSceneId = makeId('scn');
        idMap.set(s.id, nextSceneId);
        return {
          ...s,
          id: nextSceneId,
          projectId: newId,
          uploadedVideoReference: null,
          status: 'Waiting for upload',
          updatedAt: now,
        };
      });

      const clonedProject: Project = {
        ...source,
        id: newId,
        ownerId: user?.uid || 'local_guest',
        projectName: `${source.projectName} (Copy)`.slice(0, 160),
        timelineOrder: source.timelineOrder.map((oldId) => idMap.get(oldId) || '').filter(Boolean),
        uploadedCount: 0,
        readyCount: 0,
        completedExportCount: 0,
        status:
          clonedScenes.length > 0
            ? 'Scene Prompts Ready'
            : source.scriptApproved
            ? 'Script Approved'
            : source.editedScript || source.generatedScript
            ? 'Script Generated'
            : 'Draft',
        createdAt: now,
        updatedAt: now,
      };

      if (user) {
        await createProjectDoc(user.uid, clonedProject);
        if (clonedScenes.length > 0) {
          await replaceProjectScenes(user.uid, newId, [], clonedScenes);
        }
      } else {
        const nextScenesMap = { ...guestBundleRef.current.scenesByProject, [newId]: clonedScenes };
        const nextProjects = [clonedProject, ...projects];
        persistGuestState(nextProjects, nextScenesMap);
      }

      setProjects((prev) => [clonedProject, ...prev]);
      pushToast(`Duplicated "${source.projectName}".`, 'success');
      return clonedProject;
    },
    [projects, user, persistGuestState, pushToast]
  );

  const deleteProject = useCallback(
    async (projectId: string) => {
      if (user) {
        await deleteProjectWithSubcollections(user.uid, projectId);
      }
      await videoStorage.deleteByProject(projectId).catch(() => undefined);

      setProjects((prev) => {
        const next = prev.filter((p) => p.id !== projectId);
        if (!user) {
          const nextScenes = { ...guestBundleRef.current.scenesByProject };
          delete nextScenes[projectId];
          const nextExports = { ...guestBundleRef.current.exportsByProject };
          delete nextExports[projectId];
          persistGuestState(next, nextScenes, nextExports);
        }
        return next;
      });
      if (activeProjectId === projectId) {
        setActiveProjectId(null);
        setScenes([]);
        setExportsHistory([]);
      }
      pushToast('Project deleted.', 'info');
    },
    [user, activeProjectId, persistGuestState, pushToast]
  );

  const replaceScenes = useCallback(
    async (
      projectId: string,
      incomingScenes: Array<
        Omit<
          Scene,
          'id' | 'projectId' | 'uploadedVideoReference' | 'status' | 'promptMarkedGenerated' | 'updatedAt'
        >
      >,
      meta?: { provider?: AIProviderId; model?: string }
    ): Promise<Scene[]> => {
      const target = projects.find((p) => p.id === projectId);
      const approvedVersion = target?.approvedVersion || target?.currentVersion || 1;
      const now = new Date().toISOString();
      const existingIds = activeProjectId === projectId ? scenes.map((s) => s.id) : [];

      const created: Scene[] = incomingScenes.map((item, idx) => {
        const isExplicitBroll =
          item.compositionMode === 'cinematic_cutaway' || item.presenterRequired === false;
        return {
          ...item,
          id: makeId('scn'),
          projectId,
          sceneNumber: idx + 1,
          startTime: item.startTime ?? idx * 10,
          endTime: item.endTime ?? (idx + 1) * 10,
          duration: item.duration || 10,
          compositionMode: isExplicitBroll
            ? 'cinematic_cutaway'
            : item.compositionMode || 'presenter_split',
          presenterRequired: !isExplicitBroll,
          presenterPosition: item.presenterPosition || 'top_right',
          scriptVersion: approvedVersion,
          promptMarkedGenerated: false,
          uploadedVideoReference: null,
          status: 'Waiting for upload',
          updatedAt: now,
        };
      });

      const order = created.map((s) => s.id);
      if (user) {
        await replaceProjectScenes(user.uid, projectId, existingIds, created);
        await updateProjectFields(projectId, {
          sceneCount: created.length,
          uploadedCount: 0,
          readyCount: 0,
          timelineOrder: order,
          scriptApproved: true,
          scenesScriptVersion: approvedVersion,
          scenesOutdated: false,
          ...(meta?.provider ? { lastProviderUsed: meta.provider } : {}),
          ...(meta?.model ? { lastModelUsed: meta.model } : {}),
          status: 'Scene Prompts Ready',
        });
      }

      if (activeProjectId === projectId) {
        setScenes(created);
      }

      setProjects((prev) => {
        const next = prev.map((p) =>
          p.id === projectId
            ? {
                ...p,
                sceneCount: created.length,
                uploadedCount: 0,
                readyCount: 0,
                timelineOrder: order,
                scriptApproved: true,
                scenesScriptVersion: approvedVersion,
                scenesOutdated: false,
                ...(meta?.provider ? { lastProviderUsed: meta.provider } : {}),
                ...(meta?.model ? { lastModelUsed: meta.model } : {}),
                status: 'Scene Prompts Ready' as ProjectStatus,
                updatedAt: now,
              }
            : p
        );
        if (!user) {
          persistGuestState(next, { ...guestBundleRef.current.scenesByProject, [projectId]: created });
        }
        return next;
      });

      return created;
    },
    [projects, activeProjectId, scenes, user, persistGuestState]
  );

  const updateScene = useCallback(
    async (updatedScene: Scene) => {
      const nextList = scenes
        .map((s) =>
          s.id === updatedScene.id ? { ...updatedScene, updatedAt: new Date().toISOString() } : s
        )
        .sort((a, b) => a.sceneNumber - b.sceneNumber);

      const uploadedCount = nextList.filter((s) => Boolean(s.uploadedVideoReference)).length;
      const readyCount = nextList.filter((s) => s.status === 'Ready').length;
      const projectTarget = projects.find((p) => p.id === updatedScene.projectId);
      const nextStatus = projectTarget
        ? deriveProjectStatus(projectTarget, nextList)
        : 'Scene Prompts Ready';

      if (user) {
        await upsertSceneDoc(user.uid, updatedScene);
        await updateProjectFields(updatedScene.projectId, {
          sceneCount: nextList.length,
          uploadedCount,
          readyCount,
          status: nextStatus,
        });
      }

      if (activeProjectId === updatedScene.projectId) {
        setScenes(nextList);
      }

      setProjects((prev) => {
        const next = prev.map((p) =>
          p.id === updatedScene.projectId
            ? {
                ...p,
                sceneCount: nextList.length,
                uploadedCount,
                readyCount,
                status: nextStatus,
                updatedAt: new Date().toISOString(),
              }
            : p
        );
        if (!user) {
          persistGuestState(next, {
            ...guestBundleRef.current.scenesByProject,
            [updatedScene.projectId]: nextList,
          });
        }
        return next;
      });
    },
    [scenes, projects, activeProjectId, user, persistGuestState]
  );

  const reorderTimeline = useCallback(
    async (projectId: string, orderedSceneIds: string[]) => {
      await updateProject(projectId, { timelineOrder: orderedSceneIds });
    },
    [updateProject]
  );

  const addExportRecord = useCallback(
    async (record: Omit<ExportRecord, 'id' | 'createdAt'>): Promise<ExportRecord> => {
      const created: ExportRecord = {
        ...record,
        id: makeId('exp'),
        createdAt: new Date().toISOString(),
      };
      const target = projects.find((p) => p.id === record.projectId);
      const nextCount = (target?.completedExportCount || 0) + (record.status === 'completed' ? 1 : 0);

      // IMPORTANT: Do NOT mark project 'Completed' automatically here!
      // User must explicitly confirm completion via markProjectCompleted().
      if (user) {
        await createExportRecordDoc(user.uid, created);
        if (record.status === 'completed') {
          await updateProjectFields(record.projectId, {
            completedExportCount: nextCount,
            status: target?.status === 'Completed' ? 'Completed' : 'Editing',
          });
        }
      }

      if (activeProjectId === record.projectId) {
        setExportsHistory((prev) => [created, ...prev]);
      }

      setProjects((prev) => {
        const next = prev.map((p) =>
          p.id === record.projectId
            ? {
                ...p,
                completedExportCount: nextCount,
                status: p.status === 'Completed' ? ('Completed' as ProjectStatus) : ('Editing' as ProjectStatus),
                updatedAt: new Date().toISOString(),
              }
            : p
        );
        if (!user) {
          const prevList = guestBundleRef.current.exportsByProject[record.projectId] || [];
          persistGuestState(next, undefined, {
            ...guestBundleRef.current.exportsByProject,
            [record.projectId]: [created, ...prevList],
          });
        }
        return next;
      });

      return created;
    },
    [projects, activeProjectId, user, persistGuestState]
  );

  const savePreferences = useCallback(
    async (prefs: UserPreferences) => {
      const cleanPrefs: UserPreferences = {
        ...sanitizePreferences(prefs),
        updatedAt: new Date().toISOString(),
      };
      setPreferences(cleanPrefs);
      try {
        localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(cleanPrefs));
      } catch {
        // Ignore quota errors
      }
      await saveStudioSetting(IDB_PREFERENCES_KEY, cleanPrefs).catch(() => undefined);
      if (user) {
        await saveUserPreferencesDoc(user.uid, cleanPrefs);
      }
      pushToast('Default creation settings saved permanently.', 'success');
    },
    [user, pushToast]
  );

  const syncGuestProjectsToCloud = useCallback(async (): Promise<number> => {
    if (!user) return 0;
    const draft = loadGuestDraft();
    if (draft.projects.length === 0 && draft.completedTitles.length === 0) return 0;
    let count = 0;
    for (const p of draft.projects) {
      const migrated: Project = { ...p, ownerId: user.uid };
      await createProjectDoc(user.uid, migrated);
      const localScenes = draft.scenesByProject[p.id] || [];
      if (localScenes.length > 0) {
        await replaceProjectScenes(user.uid, p.id, [], localScenes);
      }
      count++;
    }
    for (const c of draft.completedTitles) {
      await saveCompletedTitleDoc(user.uid, { ...c, ownerId: user.uid });
    }
    localStorage.removeItem(DRAFT_STORAGE_KEY);
    guestBundleRef.current = {
      projects: [],
      scenesByProject: {},
      exportsByProject: {},
      completedTitles: [],
    };
    const [refreshed, refreshedCompleted] = await Promise.all([
      listUserProjects(user.uid),
      listCompletedTitlesDoc(user.uid),
    ]);
    setProjects(refreshed);
    setCompletedTitles(refreshedCompleted);
    pushToast(`Synced ${count} local project(s) and completed titles to Firestore.`, 'success');
    return count;
  }, [user, pushToast]);

  const stats: StudioStats = useMemo(() => {
    return projects.reduce<StudioStats>(
      (acc, p) => {
        acc.totalProjects += 1;
        if (p.status !== 'Completed') acc.inProgressProjects += 1;
        if ((p.editedScript || p.generatedScript).trim().length > 0) {
          acc.scriptsGenerated += 1;
          if (!p.scriptApproved) acc.pendingApprovals += 1;
        }
        acc.scenesCreated += p.sceneCount || 0;
        acc.videosUploaded += p.uploadedCount || 0;
        return acc;
      },
      {
        totalProjects: 0,
        inProgressProjects: 0,
        pendingApprovals: 0,
        scriptsGenerated: 0,
        scenesCreated: 0,
        videosUploaded: 0,
        completedVideos: completedTitles.length,
      }
    );
  }, [projects, completedTitles.length]);

  return (
    <StudioContext.Provider
      value={{
        projects,
        completedTitles,
        activeProjectId,
        activeProject,
        scenes,
        exportsHistory,
        thumbnails,
        presenterPhotos,
        presenterProfile,
        archivedProjectIds,
        audioConfigs,
        activeAudioConfig,
        activePipConfig,
        preferences,
        systemStatus,
        loadingProjects,
        loadingScenes,
        syncError,
        toasts,
        stats,
        isCloudSynced: Boolean(user),
        pushToast,
        dismissToast,
        refreshSystemStatus,
        savePresenterProfile,
        resetPresenterProfile,
        uploadPresenterPhoto,
        replacePresenterPhoto,
        deletePresenterPhoto,
        restoreDefaultPresenterPhotos,
        toggleArchiveProject,
        uploadProjectAudio,
        saveGeneratedNarrationBlob,
        removeProjectAudio,
        updateProjectAudioConfig,
        updateProjectPipConfig,
        selectProject,
        isTitleCompleted,
        isProjectCompleted,
        findExistingProjectForMedia,
        getCompletedExclusions,
        markProjectCompleted,
        restoreCompletedTitle,
        createProjectFromMedia,
        updateProject,
        addScriptRevision,
        approveScript,
        restoreScriptRevision,
        renameProject,
        duplicateProject,
        deleteProject,
        replaceScenes,
        updateScene,
        reorderTimeline,
        refreshThumbnailsForProject,
        addExportRecord,
        savePreferences,
        syncGuestProjectsToCloud,
      }}
    >
      {children}
    </StudioContext.Provider>
  );
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error('useStudio must be used inside StudioProvider');
  return ctx;
}
