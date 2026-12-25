export type StoredMediaKind = 'clip' | 'export' | 'presenter_photo' | 'narration' | 'music';

export interface StoredMediaRecord {
  key: string;
  projectId: string;
  sceneId?: string;
  kind: StoredMediaKind;
  fileName: string;
  mimeType: string;
  fileSize: number;
  duration: number;
  width: number;
  height: number;
  fileHash: string;
  thumbnailDataUrl: string;
  blob: Blob;
  createdAt: string;
}

export interface VideoStorageProvider {
  readonly providerName: 'indexeddb' | 'firebase_storage';
  saveMedia(record: StoredMediaRecord): Promise<void>;
  getMedia(key: string): Promise<StoredMediaRecord | null>;
  deleteMedia(key: string): Promise<void>;
  listByProject(projectId: string): Promise<Omit<StoredMediaRecord, 'blob'>[]>;
  listByKind(kind: StoredMediaKind): Promise<Omit<StoredMediaRecord, 'blob'>[]>;
  deleteByProject(projectId: string): Promise<void>;
  getTotalUsage(): Promise<{ totalBytes: number; clipCount: number; exportCount: number }>;
  clearVideoCache(): Promise<void>;
  clearAll(): Promise<void>;
}

const DB_NAME = 'kidzoro_creations_media';
const DB_VERSION = 2;
const STORE_NAME = 'media_blobs';
const KV_STORE_NAME = 'studio_kv';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(KV_STORE_NAME)) {
        db.createObjectStore(KV_STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB storage.'));
  });
}

export async function saveStudioSetting<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(KV_STORE_NAME, 'readwrite');
    tx.objectStore(KV_STORE_NAME).put({
      key,
      value,
      updatedAt: new Date().toISOString(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save studio setting to IndexedDB.'));
  });
  db.close();
}

export async function getStudioSetting<T>(key: string): Promise<T | null> {
  const db = await openDb();
  const result = await new Promise<T | null>((resolve, reject) => {
    const tx = db.transaction(KV_STORE_NAME, 'readonly');
    const req = tx.objectStore(KV_STORE_NAME).get(key);
    req.onsuccess = () => {
      const row = req.result as { key: string; value: T } | undefined;
      resolve(row ? row.value : null);
    };
    req.onerror = () => reject(req.error || new Error('Failed to read studio setting from IndexedDB.'));
  });
  db.close();
  return result;
}

export async function deleteStudioSetting(key: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(KV_STORE_NAME, 'readwrite');
    tx.objectStore(KV_STORE_NAME).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to remove studio setting from IndexedDB.'));
  });
  db.close();
}

class IndexedDBVideoStorage implements VideoStorageProvider {
  readonly providerName = 'indexeddb' as const;

  async saveMedia(record: StoredMediaRecord): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to save media to IndexedDB.'));
    });
    db.close();
  }

  async getMedia(key: string): Promise<StoredMediaRecord | null> {
    const db = await openDb();
    const result = await new Promise<StoredMediaRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as StoredMediaRecord) || null);
      req.onerror = () => reject(req.error || new Error('Failed to read media from IndexedDB.'));
    });
    db.close();
    return result;
  }

  async deleteMedia(key: string): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete media from IndexedDB.'));
    });
    db.close();
  }

  async listByProject(projectId: string): Promise<Omit<StoredMediaRecord, 'blob'>[]> {
    const db = await openDb();
    const records = await new Promise<Omit<StoredMediaRecord, 'blob'>[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const index = tx.objectStore(STORE_NAME).index('projectId');
      const req = index.getAll(projectId);
      req.onsuccess = () => {
        const list = (req.result as StoredMediaRecord[]).map(({ blob: _blob, ...rest }) => rest);
        resolve(list);
      };
      req.onerror = () => reject(req.error || new Error('Failed to list project media.'));
    });
    db.close();
    return records;
  }

  async listByKind(kind: StoredMediaKind): Promise<Omit<StoredMediaRecord, 'blob'>[]> {
    const db = await openDb();
    const records = await new Promise<Omit<StoredMediaRecord, 'blob'>[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).openCursor();
      const items: Omit<StoredMediaRecord, 'blob'>[] = [];
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const val = cursor.value as StoredMediaRecord;
          if (val.kind === kind) {
            const { blob: _blob, ...rest } = val;
            void _blob;
            items.push(rest);
          }
          cursor.continue();
        } else {
          resolve(items);
        }
      };
      req.onerror = () => reject(req.error || new Error('Failed to list stored media.'));
    });
    db.close();
    return records;
  }

  async deleteByProject(projectId: string): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('projectId');
      const req = index.openCursor(projectId);
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to remove project media.'));
    });
    db.close();
  }

  async getTotalUsage(): Promise<{ totalBytes: number; clipCount: number; exportCount: number }> {
    const db = await openDb();
    const usage = await new Promise<{ totalBytes: number; clipCount: number; exportCount: number }>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).openCursor();
        let totalBytes = 0;
        let clipCount = 0;
        let exportCount = 0;
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            const val = cursor.value as StoredMediaRecord;
            totalBytes += val.fileSize || val.blob?.size || 0;
            if (val.kind === 'export') exportCount++;
            else if (val.kind === 'clip') clipCount++;
            cursor.continue();
          } else {
            resolve({ totalBytes, clipCount, exportCount });
          }
        };
        req.onerror = () => reject(req.error || new Error('Failed to calculate storage usage.'));
      }
    );
    db.close();
    return usage;
  }

  async clearVideoCache(): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const val = cursor.value as StoredMediaRecord;
          if (val.kind === 'clip' || val.kind === 'export') {
            cursor.delete();
          }
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to clear local video cache.'));
    });
    db.close();
  }

  async clearAll(): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to clear local video storage.'));
    });
    db.close();
  }
}

export const videoStorage: VideoStorageProvider = new IndexedDBVideoStorage();

export async function computeFileHash(file: Blob): Promise<string> {
  const sampleSize = Math.min(file.size, 2 * 1024 * 1024);
  const buffer = await file.slice(0, sampleSize).arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${hex.slice(0, 24)}_${file.size}`;
}

export function isSupportedAudioFile(file: File): boolean {
  const ext = file.name.toLowerCase().split('.').pop() || '';
  return (
    ['mp3', 'wav', 'm4a', 'aac', 'ogg'].includes(ext) ||
    file.type.startsWith('audio/')
  );
}

export const MAX_HOST_REFERENCE_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

export function isSupportedImageFile(file: File): boolean {
  const ext = file.name.toLowerCase().split('.').pop() || '';
  return (
    ['jpg', 'jpeg', 'png', 'webp'].includes(ext) ||
    ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
  );
}

export function validateHostReferenceImage(file: Pick<File, 'name' | 'type' | 'size'>): {
  valid: boolean;
  error?: string;
} {
  const ext = file.name.toLowerCase().split('.').pop() || '';
  const typeOk = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
  const extOk = ['jpg', 'jpeg', 'png', 'webp'].includes(ext);
  if (!typeOk && !extOk) {
    return {
      valid: false,
      error: 'Unsupported image format. Please upload a JPG, PNG, or WebP reference image.',
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      error: 'The selected image file is empty. Please choose another JPG, PNG, or WebP image.',
    };
  }
  if (file.size > MAX_HOST_REFERENCE_IMAGE_BYTES) {
    return {
      valid: false,
      error: `Reference image is too large (${formatBytes(file.size)}). Maximum allowed size is ${formatBytes(MAX_HOST_REFERENCE_IMAGE_BYTES)}.`,
    };
  }
  return { valid: true };
}

export function extractAudioDuration(file: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.src = url;
    const done = (dur: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(dur) ? Number(dur.toFixed(2)) : 0);
    };
    const timer = window.setTimeout(() => done(0), 8000);
    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      done(audio.duration);
    };
    audio.onerror = () => {
      window.clearTimeout(timer);
      done(0);
    };
  });
}

export function createImageThumbnailDataUrl(file: Blob, maxSide = 320): Promise<string> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      } catch {
        URL.revokeObjectURL(url);
        resolve('');
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve('');
    };
    img.src = url;
  });
}

export interface VideoMetadataResult {
  duration: number;
  width: number;
  height: number;
  thumbnailDataUrl: string;
}

export function extractVideoMetadata(file: Blob): Promise<VideoMetadataResult> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = url;

    const cleanup = () => {
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      video.load();
    };

    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error('Timed out while reading video metadata. The file may be corrupted or unsupported.'));
    }, 15000);

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? Number(video.duration.toFixed(2)) : 0;
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      if (duration <= 0 || width <= 0 || height <= 0) {
        window.clearTimeout(timeoutId);
        cleanup();
        reject(new Error('Could not read valid video dimensions or duration from this file.'));
        return;
      }
      video.currentTime = Math.min(0.4, duration / 2);
      video.onseeked = () => {
        try {
          const canvas = document.createElement('canvas');
          const targetW = 320;
          const targetH = Math.max(180, Math.round((height / width) * targetW));
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(video, 0, 0, targetW, targetH);
          const thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.72);
          window.clearTimeout(timeoutId);
          cleanup();
          resolve({ duration, width, height, thumbnailDataUrl });
        } catch {
          window.clearTimeout(timeoutId);
          cleanup();
          resolve({ duration, width, height, thumbnailDataUrl: '' });
        }
      };
    };

    video.onerror = () => {
      window.clearTimeout(timeoutId);
      cleanup();
      reject(new Error('Unsupported or corrupted video file. Please upload a standard MP4, MOV, or WebM clip.'));
    };
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
