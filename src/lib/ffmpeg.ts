import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import type { AspectRatio, ExportQuality } from '../../shared/types.ts';

let ffmpegInstance: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;

export interface MergeClipInput {
  sceneId: string;
  sceneNumber: number;
  blob: Blob;
  duration: number;
  trimMode: 'original' | 'trim_10s';
}

export interface MergeProgressEvent {
  stage: 'loading' | 'normalizing' | 'concatenating' | 'finalizing';
  percent: number;
  message: string;
  clipIndex?: number;
  clipTotal?: number;
}

export function isSupportedVideoFile(file: File): boolean {
  const ext = file.name.toLowerCase().split('.').pop() || '';
  const allowedExt = ['mp4', 'webm', 'mov'];
  const allowedMime = ['video/mp4', 'video/webm', 'video/quicktime'];
  return allowedExt.includes(ext) || allowedMime.includes(file.type);
}

export function getExportDimensions(
  aspectRatio: AspectRatio,
  quality: ExportQuality
): { width: number; height: number; resolution: string; crf: string } {
  if (aspectRatio === '1:1') {
    return quality === 'high'
      ? { width: 1080, height: 1080, resolution: '1080x1080', crf: '22' }
      : { width: 720, height: 720, resolution: '720x720', crf: '28' };
  }
  if (aspectRatio === '9:16') {
    return quality === 'high'
      ? { width: 1080, height: 1920, resolution: '1080x1920', crf: '22' }
      : { width: 720, height: 1280, resolution: '720x1280', crf: '28' };
  }
  return quality === 'high'
    ? { width: 1920, height: 1080, resolution: '1920x1080', crf: '22' }
    : { width: 1280, height: 720, resolution: '1280x720', crf: '28' };
}

export async function loadFfmpeg(onLog?: (message: string) => void): Promise<FFmpeg> {
  if (ffmpegInstance && ffmpegInstance.loaded) return ffmpegInstance;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const ffmpeg = new FFmpeg();
    if (onLog) {
      ffmpeg.on('log', ({ message }) => {
        onLog(message);
      });
    }

    const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm';
    const coreURL = await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript');
    const wasmURL = await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm');

    await ffmpeg.load({ coreURL, wasmURL });
    ffmpegInstance = ffmpeg;
    return ffmpeg;
  })();

  try {
    return await loadPromise;
  } catch (error) {
    loadPromise = null;
    throw new Error(
      `Failed to load FFmpeg.wasm video engine. Check your internet connection or browser WebAssembly support. (${
        error instanceof Error ? error.message : String(error)
      })`
    );
  }
}

async function detectHasAudio(ffmpeg: FFmpeg, inputName: string): Promise<boolean> {
  let detected = false;
  const listener = ({ message }: { message: string }) => {
    if (/Stream #\d+:\d+.*Audio:/i.test(message)) {
      detected = true;
    }
  };
  ffmpeg.on('log', listener);
  try {
    await ffmpeg.exec(['-i', inputName]);
  } catch {
    // Expected when running ffmpeg -i without output
  } finally {
    ffmpeg.off('log', listener);
  }
  return detected;
}

function extensionForBlob(blob: Blob): string {
  if (blob.type.includes('webm')) return 'webm';
  if (blob.type.includes('quicktime')) return 'mov';
  return 'mp4';
}

export async function mergeVideoClips(params: {
  clips: MergeClipInput[];
  aspectRatio: AspectRatio;
  frameRate: 24 | 30 | 60;
  quality?: ExportQuality;
  onProgress: (event: MergeProgressEvent) => void;
  onLog?: (message: string) => void;
}): Promise<{ blob: Blob; duration: number; resolution: string; quality: ExportQuality }> {
  const { clips, aspectRatio, frameRate, quality = 'high', onProgress, onLog } = params;

  if (clips.length === 0) {
    throw new Error('No uploaded video clips available to merge.');
  }

  const { width, height, resolution, crf } = getExportDimensions(aspectRatio, quality);

  onProgress({
    stage: 'loading',
    percent: 4,
    message: 'Loading FFmpeg.wasm video processing engine...',
  });

  const ffmpeg = await loadFfmpeg(onLog);
  const normalizedNames: string[] = [];
  const tempFiles: string[] = [];
  let totalExpectedDuration = 0;

  try {
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const ext = extensionForBlob(clip.blob);
      const inputName = `in_${i}.${ext}`;
      const outputName = `norm_${i}.mp4`;
      tempFiles.push(inputName, outputName);
      normalizedNames.push(outputName);

      const basePct = 10 + Math.round((i / clips.length) * 68);
      onProgress({
        stage: 'normalizing',
        percent: basePct,
        clipIndex: i + 1,
        clipTotal: clips.length,
        message: `Normalizing Scene ${String(clip.sceneNumber).padStart(2, '0')} (${i + 1} of ${clips.length}) to ${width}×${height} @ ${frameRate}fps...`,
      });

      const fileData = await fetchFile(clip.blob);
      await ffmpeg.writeFile(inputName, fileData);

      const hasAudio = await detectHasAudio(ffmpeg, inputName);
      const effectiveDuration =
        clip.trimMode === 'trim_10s' ? Math.min(clip.duration, 10) : Math.max(0.5, clip.duration);
      totalExpectedDuration += effectiveDuration;

      const vf = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${frameRate},format=yuv420p`;

      const args: string[] = ['-i', inputName];
      if (!hasAudio) {
        args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
      }
      if (clip.trimMode === 'trim_10s') {
        args.push('-t', '10');
      }
      args.push(
        '-vf',
        vf,
        '-map',
        '0:v:0',
        '-map',
        hasAudio ? '0:a:0' : '1:a:0',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        crf,
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        '-shortest',
        outputName
      );

      const exitCode = await ffmpeg.exec(args);
      if (exitCode !== 0) {
        throw new Error(
          `Failed to normalize Scene ${String(clip.sceneNumber).padStart(2, '0')}. Please verify that the uploaded video clip plays correctly.`
        );
      }
    }

    onProgress({
      stage: 'concatenating',
      percent: 84,
      message: `Concatenating ${clips.length} normalized scenes into final MP4...`,
    });

    const concatList = normalizedNames.map((n) => `file '${n}'`).join('\n');
    const listName = 'concat_list.txt';
    const finalName = 'kidzoro_final.mp4';
    tempFiles.push(listName, finalName);

    await ffmpeg.writeFile(listName, new TextEncoder().encode(concatList));

    const concatExit = await ffmpeg.exec([
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listName,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      finalName,
    ]);

    if (concatExit !== 0) {
      throw new Error('FFmpeg failed while concatenating normalized clips into the final MP4.');
    }

    onProgress({
      stage: 'finalizing',
      percent: 95,
      message: 'Validating and reading exported MP4 output...',
    });

    const outputData = await ffmpeg.readFile(finalName);
    if (!(outputData instanceof Uint8Array) || outputData.byteLength === 0) {
      throw new Error('Export produced an empty output file.');
    }

    const blobCopy = new Uint8Array(outputData.byteLength);
    blobCopy.set(outputData);
    const finalBlob = new Blob([blobCopy.buffer], { type: 'video/mp4' });

    onProgress({
      stage: 'finalizing',
      percent: 100,
      message: 'Export complete. Your final MP4 video is ready to preview and download.',
    });

    return {
      blob: finalBlob,
      duration: Number(totalExpectedDuration.toFixed(2)),
      resolution,
      quality,
    };
  } finally {
    for (const file of tempFiles) {
      try {
        await ffmpeg.deleteFile(file);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}
