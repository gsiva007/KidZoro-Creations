import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import {
  resolveSceneHostPresence,
  type AIProviderId,
  type CompletedTitle,
  type ExportQuality,
  type ExportRecord,
  type MediaItem,
  type Project,
  type ProjectStatus,
  type ReviewSettings,
  Scene,
  ScriptRevision,
  UserPreferences,
} from '../../shared/types.ts';

function tsToIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function compactMedia(media: MediaItem): Record<string, unknown> {
  return {
    id: media.id.slice(0, 160),
    externalId: media.externalId.slice(0, 120),
    ...(media.canonicalKey ? { canonicalKey: media.canonicalKey.slice(0, 160) } : {}),
    ...(typeof media.malId === 'number' ? { malId: Math.round(media.malId) } : {}),
    category: media.category,
    source: media.source,
    title: media.title.slice(0, 240),
    originalTitle: (media.originalTitle || '').slice(0, 240),
    releaseYear: (media.releaseYear || '').slice(0, 20),
    rating: typeof media.rating === 'number' ? media.rating : null,
    overview: (media.overview || '').slice(0, 2500),
    popularity: typeof media.popularity === 'number' ? media.popularity : null,
    popularityLabel: (media.popularityLabel || '').slice(0, 160),
    posterUrl: media.posterUrl ? media.posterUrl.slice(0, 1000) : null,
    backdropUrl: media.backdropUrl ? media.backdropUrl.slice(0, 1000) : null,
    genres: (media.genres || []).slice(0, 8),
    episodesOrRuntime: (media.episodesOrRuntime || '').slice(0, 80),
    status: (media.status || '').slice(0, 80),
    sourceUrl: (media.sourceUrl || '').slice(0, 1000),
    verified: Boolean(media.verified),
  };
}

function compactSettings(settings: ReviewSettings): Record<string, unknown> {
  return {
    duration: settings.duration,
    language: settings.language,
    scriptStyle: settings.scriptStyle,
    narrationStyle: settings.narrationStyle,
    aspectRatio: settings.aspectRatio,
    geminiWorkflow: settings.geminiWorkflow || 'veo_3_1',
    clipDurationSeconds:
      typeof settings.clipDurationSeconds === 'number'
        ? Math.max(4, Math.min(10, Math.round(settings.clipDurationSeconds)))
        : 8,
    includeHostTemplate: settings.includeHostTemplate !== false,
    spoilerFree: Boolean(settings.spoilerFree),
    includePersonalOpinion: Boolean(settings.includePersonalOpinion),
    focusStoryAndCharacters: Boolean(settings.focusStoryAndCharacters),
    focusAnimationAndVisuals: Boolean(settings.focusAnimationAndVisuals),
    focusActingAndPerformances: Boolean(settings.focusActingAndPerformances),
    focusStrengthsAndWeaknesses: Boolean(settings.focusStrengthsAndWeaknesses),
    customInstructions: (settings.customInstructions || '').slice(0, 2000),
  };
}

function compactRevisions(revs: ScriptRevision[]): Array<Record<string, unknown>> {
  return revs.slice(-20).map((r) => ({
    version: Math.round(r.version),
    content: r.content.slice(0, 20000),
    label: r.label.slice(0, 160),
    ...(r.instruction ? { instruction: r.instruction.slice(0, 500) } : {}),
    ...(r.provider ? { provider: r.provider } : {}),
    ...(r.model ? { model: r.model.slice(0, 80) } : {}),
    createdAt: r.createdAt,
  }));
}

function fromDocProject(id: string, data: Record<string, unknown>): Project {
  const statusRaw = String(data.status || 'Draft');
  const validStatuses: ProjectStatus[] = [
    'Draft',
    'Script Generated',
    'Script Approved',
    'Scene Prompts Ready',
    'Video Production',
    'Editing',
    'Completed',
  ];
  const status: ProjectStatus = validStatuses.includes(statusRaw as ProjectStatus)
    ? (statusRaw as ProjectStatus)
    : 'Draft';

  const rawSettings = (data.reviewSettings || {}) as Partial<ReviewSettings>;
  const reviewSettings: ReviewSettings = {
    duration:
      rawSettings.duration === 2 || rawSettings.duration === 3 ? rawSettings.duration : 2.5,
    language:
      rawSettings.language === 'English' || rawSettings.language === 'Tanglish'
        ? rawSettings.language
        : 'Tamil',
    scriptStyle: rawSettings.scriptStyle || 'Entertaining explanation',
    narrationStyle: rawSettings.narrationStyle || 'Natural conversational',
    aspectRatio:
      rawSettings.aspectRatio === '16:9' || rawSettings.aspectRatio === '1:1'
        ? rawSettings.aspectRatio
        : '9:16',
    geminiWorkflow:
      rawSettings.geminiWorkflow === 'veo_2' || rawSettings.geminiWorkflow === 'custom_10s'
        ? rawSettings.geminiWorkflow
        : 'veo_3_1',
    clipDurationSeconds:
      typeof rawSettings.clipDurationSeconds === 'number' &&
      rawSettings.clipDurationSeconds >= 4 &&
      rawSettings.clipDurationSeconds <= 10
        ? Math.round(rawSettings.clipDurationSeconds)
        : 8,
    includeHostTemplate: rawSettings.includeHostTemplate !== false,
    spoilerFree: rawSettings.spoilerFree !== false,
    includePersonalOpinion: rawSettings.includePersonalOpinion !== false,
    focusStoryAndCharacters: rawSettings.focusStoryAndCharacters !== false,
    focusAnimationAndVisuals: Boolean(rawSettings.focusAnimationAndVisuals),
    focusActingAndPerformances: Boolean(rawSettings.focusActingAndPerformances),
    focusStrengthsAndWeaknesses: rawSettings.focusStrengthsAndWeaknesses !== false,
    customInstructions: String(rawSettings.customInstructions || ''),
  };

  return {
    id,
    ownerId: String(data.ownerId || ''),
    projectName: String(data.projectName || 'Untitled Project'),
    category: (data.category as Project['category']) || 'anime',
    contentTitle: String(data.contentTitle || ''),
    contentMetadata: (data.contentMetadata as MediaItem) || {
      id: 'unknown',
      externalId: '',
      category: 'anime',
      source: 'manual',
      title: String(data.contentTitle || 'Untitled'),
      releaseYear: '',
      rating: null,
      overview: '',
      popularity: null,
      posterUrl: null,
      backdropUrl: null,
      genres: [],
    },
    reviewSettings,
    generatedScript: String(data.generatedScript || ''),
    editedScript: String(data.editedScript || ''),
    scriptApproved: Boolean(data.scriptApproved),
    approvedScript: String(data.approvedScript || ''),
    approvedVersion: Math.round(Number(data.approvedVersion || 0)),
    currentVersion: Math.round(Number(data.currentVersion || 0)),
    scenesScriptVersion: Math.round(Number(data.scenesScriptVersion || 0)),
    scenesOutdated: Boolean(data.scenesOutdated),
    scriptRevisions: Array.isArray(data.scriptRevisions)
      ? (data.scriptRevisions as ScriptRevision[])
      : [],
    lastProviderUsed: (data.lastProviderUsed as AIProviderId | null) ?? null,
    lastModelUsed: typeof data.lastModelUsed === 'string' ? data.lastModelUsed : null,
    timelineOrder: Array.isArray(data.timelineOrder) ? (data.timelineOrder as string[]) : [],
    exportFrameRate: ((data.exportFrameRate as 24 | 30 | 60) || 30),
    exportQuality: (data.exportQuality as ExportQuality) === 'standard' ? 'standard' : 'high',
    sceneCount: Math.round(Number(data.sceneCount || 0)),
    uploadedCount: Math.round(Number(data.uploadedCount || 0)),
    readyCount: Math.round(Number(data.readyCount || 0)),
    completedExportCount: Math.round(Number(data.completedExportCount || 0)),
    promptsDownloadedAt:
      typeof data.promptsDownloadedAt === 'string' ? data.promptsDownloadedAt : null,
    status,
    createdAt: tsToIso(data.createdAt),
    updatedAt: tsToIso(data.updatedAt),
  };
}

function fromDocScene(id: string, data: Record<string, unknown>): Scene {
  const sceneNumber = Math.round(Number(data.sceneNumber || 1));
  const duration = Number(data.duration || 10);
  const startTime =
    typeof data.startTime === 'number' ? data.startTime : Math.max(0, (sceneNumber - 1) * 10);
  const endTime = typeof data.endTime === 'number' ? data.endTime : startTime + duration;
  const rawStatus = String(data.status || 'Waiting for upload');
  const status: Scene['status'] =
    rawStatus === 'Ready' || rawStatus === 'Uploaded' ? rawStatus : 'Waiting for upload';

  return {
    id,
    projectId: String(data.projectId || ''),
    sceneNumber,
    startTime,
    endTime,
    duration,
    title: String(data.title || ''),
    narration: String(data.narration || ''),
    visualDescription: String(data.visualDescription || ''),
    characterAppearance: String(data.characterAppearance || ''),
    environment: String(data.environment || ''),
    cameraAngle: String(data.cameraAngle || ''),
    cameraMovement: String(data.cameraMovement || ''),
    lighting: String(data.lighting || ''),
    atmosphere: String(data.atmosphere || ''),
    actionAndAnimation: String(data.actionAndAnimation || ''),
    videoPrompt: String(data.videoPrompt || ''),
    transition: String(data.transition || ''),
    ...(() => {
      const rawMode =
        data.compositionMode === 'presenter_on_camera' ||
        data.compositionMode === 'presenter_split' ||
        data.compositionMode === 'cinematic_cutaway' ||
        data.compositionMode === 'presenter_reaction'
          ? data.compositionMode
          : undefined;
      const rawReq =
        typeof data.presenterRequired === 'boolean' ? data.presenterRequired : undefined;
      const resolved = resolveSceneHostPresence({
        compositionMode: rawMode,
        presenterRequired: rawReq,
      });
      return {
        compositionMode: resolved.compositionMode,
        presenterRequired: resolved.presenterRequired,
      };
    })(),
    presenterExpression:
      typeof data.presenterExpression === 'string' ? data.presenterExpression : undefined,
    audioDirection:
      typeof data.audioDirection === 'string' ? data.audioDirection : undefined,
    scriptVersion:
      typeof data.scriptVersion === 'number' ? Math.round(data.scriptVersion) : undefined,
    promptMarkedGenerated: Boolean(data.promptMarkedGenerated),
    uploadedVideoReference: (data.uploadedVideoReference as Scene['uploadedVideoReference']) || null,
    status,
    updatedAt: tsToIso(data.updatedAt),
  };
}

export async function listUserProjects(ownerId: string): Promise<Project[]> {
  const path = 'projects';
  try {
    const q = query(collection(db, path), where('ownerId', '==', ownerId), limit(50));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => fromDocProject(d.id, d.data() as Record<string, unknown>));
    return items.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createProjectDoc(ownerId: string, project: Project): Promise<void> {
  const path = `projects/${project.id}`;
  try {
    await setDoc(doc(db, 'projects', project.id), {
      ownerId,
      projectName: project.projectName.slice(0, 160),
      category: project.category,
      contentTitle: project.contentTitle.slice(0, 240),
      contentMetadata: compactMedia(project.contentMetadata),
      reviewSettings: compactSettings(project.reviewSettings),
      generatedScript: project.generatedScript.slice(0, 40000),
      editedScript: project.editedScript.slice(0, 40000),
      scriptApproved: Boolean(project.scriptApproved),
      approvedScript: project.approvedScript.slice(0, 40000),
      approvedVersion: Math.round(project.approvedVersion),
      currentVersion: Math.round(project.currentVersion),
      scenesScriptVersion: Math.round(project.scenesScriptVersion),
      scenesOutdated: Boolean(project.scenesOutdated),
      scriptRevisions: compactRevisions(project.scriptRevisions),
      lastProviderUsed: project.lastProviderUsed ?? null,
      lastModelUsed: project.lastModelUsed ?? null,
      timelineOrder: project.timelineOrder.slice(0, 60),
      exportFrameRate: project.exportFrameRate,
      exportQuality: project.exportQuality,
      sceneCount: Math.round(project.sceneCount),
      uploadedCount: Math.round(project.uploadedCount),
      readyCount: Math.round(project.readyCount),
      completedExportCount: Math.round(project.completedExportCount),
      promptsDownloadedAt: project.promptsDownloadedAt ?? null,
      status: project.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProjectFields(
  projectId: string,
  fields: Partial<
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
      | 'sceneCount'
      | 'uploadedCount'
      | 'readyCount'
      | 'completedExportCount'
      | 'promptsDownloadedAt'
      | 'status'
    >
  >
): Promise<void> {
  const path = `projects/${projectId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (fields.projectName !== undefined) payload.projectName = fields.projectName.slice(0, 160);
    if (fields.reviewSettings !== undefined)
      payload.reviewSettings = compactSettings(fields.reviewSettings);
    if (fields.generatedScript !== undefined)
      payload.generatedScript = fields.generatedScript.slice(0, 40000);
    if (fields.editedScript !== undefined)
      payload.editedScript = fields.editedScript.slice(0, 40000);
    if (fields.scriptApproved !== undefined)
      payload.scriptApproved = Boolean(fields.scriptApproved);
    if (fields.approvedScript !== undefined)
      payload.approvedScript = fields.approvedScript.slice(0, 40000);
    if (fields.approvedVersion !== undefined)
      payload.approvedVersion = Math.max(0, Math.min(500, Math.round(fields.approvedVersion)));
    if (fields.currentVersion !== undefined)
      payload.currentVersion = Math.max(0, Math.min(500, Math.round(fields.currentVersion)));
    if (fields.scenesScriptVersion !== undefined)
      payload.scenesScriptVersion = Math.max(
        0,
        Math.min(500, Math.round(fields.scenesScriptVersion))
      );
    if (fields.scenesOutdated !== undefined)
      payload.scenesOutdated = Boolean(fields.scenesOutdated);
    if (fields.scriptRevisions !== undefined)
      payload.scriptRevisions = compactRevisions(fields.scriptRevisions);
    if (fields.lastProviderUsed !== undefined)
      payload.lastProviderUsed = fields.lastProviderUsed ?? null;
    if (fields.lastModelUsed !== undefined)
      payload.lastModelUsed = fields.lastModelUsed ? fields.lastModelUsed.slice(0, 120) : null;
    if (fields.timelineOrder !== undefined)
      payload.timelineOrder = fields.timelineOrder.slice(0, 60);
    if (fields.exportFrameRate !== undefined) payload.exportFrameRate = fields.exportFrameRate;
    if (fields.exportQuality !== undefined) payload.exportQuality = fields.exportQuality;
    if (fields.sceneCount !== undefined)
      payload.sceneCount = Math.max(0, Math.min(60, Math.round(fields.sceneCount)));
    if (fields.uploadedCount !== undefined)
      payload.uploadedCount = Math.max(0, Math.min(60, Math.round(fields.uploadedCount)));
    if (fields.readyCount !== undefined)
      payload.readyCount = Math.max(0, Math.min(60, Math.round(fields.readyCount)));
    if (fields.completedExportCount !== undefined) {
      payload.completedExportCount = Math.max(
        0,
        Math.min(500, Math.round(fields.completedExportCount))
      );
    }
    if (fields.promptsDownloadedAt !== undefined) {
      payload.promptsDownloadedAt = fields.promptsDownloadedAt
        ? fields.promptsDownloadedAt.slice(0, 64)
        : null;
    }
    if (fields.status !== undefined) payload.status = fields.status;
    await updateDoc(doc(db, 'projects', projectId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listProjectScenes(ownerId: string, projectId: string): Promise<Scene[]> {
  const path = `projects/${projectId}/scenes`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', ownerId), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => fromDocScene(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => a.sceneNumber - b.sceneNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function sceneToDoc(ownerId: string, scene: Scene): Record<string, unknown> {
  return {
    ownerId,
    projectId: scene.projectId,
    sceneNumber: Math.round(scene.sceneNumber),
    startTime: scene.startTime,
    endTime: scene.endTime,
    duration: scene.duration,
    title: scene.title.slice(0, 160),
    narration: scene.narration.slice(0, 2000),
    visualDescription: scene.visualDescription.slice(0, 2000),
    characterAppearance: scene.characterAppearance.slice(0, 1200),
    environment: scene.environment.slice(0, 1200),
    cameraAngle: scene.cameraAngle.slice(0, 400),
    cameraMovement: scene.cameraMovement.slice(0, 400),
    lighting: scene.lighting.slice(0, 600),
    atmosphere: scene.atmosphere.slice(0, 600),
    actionAndAnimation: scene.actionAndAnimation.slice(0, 1200),
    videoPrompt: scene.videoPrompt.slice(0, 6000),
    transition: scene.transition.slice(0, 400),
    ...(scene.compositionMode ? { compositionMode: scene.compositionMode } : {}),
    ...(typeof scene.presenterRequired === 'boolean'
      ? { presenterRequired: scene.presenterRequired }
      : {}),
    ...(scene.presenterExpression
      ? { presenterExpression: scene.presenterExpression.slice(0, 400) }
      : {}),
    ...(scene.audioDirection ? { audioDirection: scene.audioDirection.slice(0, 500) } : {}),
    scriptVersion: Math.round(scene.scriptVersion ?? 0),
    promptMarkedGenerated: Boolean(scene.promptMarkedGenerated),
    uploadedVideoReference: scene.uploadedVideoReference ?? null,
    status: scene.status,
    updatedAt: serverTimestamp(),
  };
}

export async function replaceProjectScenes(
  ownerId: string,
  projectId: string,
  existingSceneIds: string[],
  newScenes: Scene[]
): Promise<void> {
  const path = `projects/${projectId}/scenes`;
  try {
    const batch = writeBatch(db);
    for (const oldId of existingSceneIds) {
      batch.delete(doc(db, path, oldId));
    }
    for (const scene of newScenes) {
      batch.set(doc(db, path, scene.id), sceneToDoc(ownerId, { ...scene, projectId }));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function upsertSceneDoc(ownerId: string, scene: Scene): Promise<void> {
  const path = `projects/${scene.projectId}/scenes/${scene.id}`;
  try {
    await setDoc(doc(db, `projects/${scene.projectId}/scenes`, scene.id), sceneToDoc(ownerId, scene));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteProjectWithSubcollections(
  ownerId: string,
  projectId: string
): Promise<void> {
  const path = `projects/${projectId}`;
  try {
    const scenesSnap = await getDocs(
      query(collection(db, `projects/${projectId}/scenes`), where('ownerId', '==', ownerId), limit(60))
    );
    const exportsSnap = await getDocs(
      query(collection(db, `projects/${projectId}/exports`), where('ownerId', '==', ownerId), limit(50))
    );
    const batch = writeBatch(db);
    scenesSnap.forEach((d) => batch.delete(d.ref));
    exportsSnap.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'projects', projectId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createExportRecordDoc(ownerId: string, record: ExportRecord): Promise<void> {
  const path = `projects/${record.projectId}/exports/${record.id}`;
  try {
    await setDoc(doc(db, `projects/${record.projectId}/exports`, record.id), {
      ownerId,
      projectId: record.projectId,
      format: 'mp4',
      aspectRatio: record.aspectRatio,
      resolution: record.resolution,
      quality: record.quality,
      duration: record.duration,
      frameRate: record.frameRate,
      fileSize: Math.round(record.fileSize),
      sceneCount: Math.round(record.sceneCount),
      storageProvider: record.storageProvider,
      fileReference: record.fileReference.slice(0, 240),
      status: record.status,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listProjectExports(
  ownerId: string,
  projectId: string
): Promise<ExportRecord[]> {
  const path = `projects/${projectId}/exports`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', ownerId), limit(25));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          projectId: String(data.projectId || projectId),
          format: 'mp4' as const,
          aspectRatio: (data.aspectRatio as ExportRecord['aspectRatio']) || '9:16',
          resolution: String(data.resolution || '1080x1920'),
          quality: (data.quality === 'standard' ? 'standard' : 'high') as ExportQuality,
          duration: Number(data.duration || 0),
          frameRate: ((data.frameRate as 24 | 30 | 60) || 30),
          fileSize: Math.round(Number(data.fileSize || 0)),
          sceneCount: Math.round(Number(data.sceneCount || 0)),
          storageProvider: (data.storageProvider as ExportRecord['storageProvider']) || 'indexeddb',
          fileReference: String(data.fileReference || ''),
          status: (data.status as ExportRecord['status']) || 'completed',
          createdAt: tsToIso(data.createdAt),
        };
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteExportRecordDoc(projectId: string, exportId: string): Promise<void> {
  const path = `projects/${projectId}/exports/${exportId}`;
  try {
    await deleteDoc(doc(db, `projects/${projectId}/exports`, exportId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function getUserPreferencesDoc(userId: string): Promise<UserPreferences | null> {
  const path = `users/${userId}/preferences/default`;
  try {
    const snap = await getDoc(doc(db, `users/${userId}/preferences`, 'default'));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    const rawDuration = Number(data.defaultDuration || 2);
    return {
      defaultLanguage: (data.defaultLanguage as UserPreferences['defaultLanguage']) || 'Tamil',
      defaultAspectRatio:
        (data.defaultAspectRatio as UserPreferences['defaultAspectRatio']) || '9:16',
      defaultDuration: rawDuration === 2.5 || rawDuration === 3 ? rawDuration : 2,
      defaultScriptStyle:
        (data.defaultScriptStyle as UserPreferences['defaultScriptStyle']) ||
        'Entertaining explanation',
      updatedAt: tsToIso(data.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserPreferencesDoc(userId: string, prefs: UserPreferences): Promise<void> {
  const path = `users/${userId}/preferences/default`;
  try {
    await setDoc(doc(db, `users/${userId}/preferences`, 'default'), {
      ownerId: userId,
      defaultLanguage: prefs.defaultLanguage,
      defaultAspectRatio: prefs.defaultAspectRatio,
      defaultDuration: prefs.defaultDuration,
      defaultScriptStyle: prefs.defaultScriptStyle.slice(0, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listCompletedTitlesDoc(userId: string): Promise<CompletedTitle[]> {
  const path = `users/${userId}/completedTitles`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', userId), limit(500));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          ownerId: String(data.ownerId || userId),
          externalId: String(data.externalId || ''),
          canonicalKey: String(data.canonicalKey || d.id),
          source: (data.source as CompletedTitle['source']) || 'manual',
          category: (data.category as CompletedTitle['category']) || 'anime',
          title: String(data.title || ''),
          normalizedTitle: String(data.normalizedTitle || ''),
          posterUrl: typeof data.posterUrl === 'string' ? data.posterUrl : null,
          releaseYear: String(data.releaseYear || ''),
          projectId: String(data.projectId || ''),
          status: 'completed' as const,
          completedAt: tsToIso(data.completedAt),
        };
      })
      .sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCompletedTitleDoc(userId: string, record: CompletedTitle): Promise<void> {
  const path = `users/${userId}/completedTitles/${record.id}`;
  try {
    await setDoc(doc(db, `users/${userId}/completedTitles`, record.id), {
      ownerId: userId,
      externalId: record.externalId.slice(0, 120),
      canonicalKey: record.canonicalKey.slice(0, 160),
      source: record.source,
      category: record.category,
      title: record.title.slice(0, 240),
      normalizedTitle: record.normalizedTitle.slice(0, 240),
      posterUrl: record.posterUrl ? record.posterUrl.slice(0, 1000) : null,
      releaseYear: record.releaseYear.slice(0, 20),
      projectId: record.projectId.slice(0, 128),
      status: 'completed',
      completedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCompletedTitleDoc(userId: string, titleId: string): Promise<void> {
  const path = `users/${userId}/completedTitles/${titleId}`;
  try {
    await deleteDoc(doc(db, `users/${userId}/completedTitles`, titleId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
