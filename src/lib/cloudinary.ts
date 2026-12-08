import { getInfoAsync, uploadAsync, FileSystemUploadType } from 'expo-file-system/legacy';
import type { FileInfo } from 'expo-file-system';
import { supabase } from './supabase';

export interface CloudinaryUploadOptions {
  public_id?: string;
  folder?: string;
  resourceType?: 'video' | 'audio' | 'image';
}

// ─── Detect resource type and filename from URI ────────────────────────────────
const getUploadMeta = (
  uri: string,
  explicitType?: 'video' | 'audio' | 'image'
): { fileName: string; mimeType: string; resourceType: 'video' | 'image' } => {
  const lower = uri.toLowerCase();
  const ts = Date.now();

  if (explicitType === 'video') return { fileName: `video_${ts}.mp4`, mimeType: 'video/mp4', resourceType: 'video' };
  if (explicitType === 'audio') return { fileName: `audio_${ts}.m4a`, mimeType: 'audio/m4a', resourceType: 'video' };
  if (explicitType === 'image') return { fileName: `photo_${ts}.jpg`, mimeType: 'image/jpeg', resourceType: 'image' };

  const isVideo = lower.endsWith('.mp4') || lower.endsWith('.mov') || lower.includes('/video') || lower.includes('camera') || lower.includes('video_');
  const isAudio = lower.endsWith('.m4a') || lower.endsWith('.caf') || lower.endsWith('.mp3') || lower.endsWith('.wav')
    || lower.includes('recording') || lower.includes('/av/') || lower.includes('audio_');

  if (isVideo) return { fileName: `video_${ts}.mp4`, mimeType: 'video/mp4', resourceType: 'video' };
  if (isAudio) return { fileName: `audio_${ts}.m4a`, mimeType: 'audio/m4a', resourceType: 'video' }; // Cloudinary uses /video endpoint for audio too
  return { fileName: `photo_${ts}.jpg`, mimeType: 'image/jpeg', resourceType: 'image' };
};

const MAX_ATTEMPTS = 3;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const attemptUpload = async (
  uri: string,
  options?: CloudinaryUploadOptions
): Promise<string | null> => {
  const cloudName = process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME;

  if (!cloudName) {
    console.warn('[Cloudinary] Missing EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME env var.');
    return null;
  }

  // ── Verify file exists on disk ─────────────────────────────────────────────
  try {
    const info: FileInfo = await getInfoAsync(uri);
    if (!info.exists) {
      if (__DEV__) console.warn('[Cloudinary] File does not exist at URI:', uri);
      return null;
    }
    // Use discriminated union: size is only present when exists === true
    const existingInfo = info as FileInfo & { size?: number };
    const size = existingInfo.size ?? 0;
    if (size === 0) {
      if (__DEV__) console.warn('[Cloudinary] File is 0 bytes — skipping upload:', uri);
      return null;
    }
    if (__DEV__) console.log(`[Cloudinary] File ready: ${size} bytes → ${uri}`);
  } catch (statErr) {
    // getInfoAsync can fail for content:// URIs on some Android versions — proceed anyway
    if (__DEV__) console.warn('[Cloudinary] Could not stat file (proceeding anyway):', statErr);
  }

  // ── Build upload URL ──────────────────────────────────────────────────────
  let explicitType: 'video' | 'audio' | 'image' | undefined = options?.resourceType;
  if (!explicitType && options?.public_id) {
    if (options.public_id.startsWith('video_')) explicitType = 'video';
    else if (options.public_id.startsWith('audio_')) explicitType = 'audio';
    else if (options.public_id.startsWith('photo_') || options.public_id.startsWith('snapshot_')) explicitType = 'image';
  }

  const { resourceType, fileName } = getUploadMeta(uri, explicitType);
  const uploadUrl = `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`;

  // Force Cloudinary to use our descriptive filename (without extension) as the public_id.
  // This guarantees the resulting URL ends in e.g. "audio_12345.m4a", so the app always
  // knows whether it's audio or video regardless of the folder path.
  const descriptivePublicId = fileName.split('.')[0];
  const finalPublicId = options?.public_id || descriptivePublicId;

  // ── Fetch Secure Signature from Supabase ──────────────────────────────────
  if (__DEV__) console.log('[Cloudinary] Fetching secure signature...');
  const { data: sigData, error: sigError } = await supabase.functions.invoke('get-cloudinary-signature', {
    body: { public_id: finalPublicId, folder: options?.folder }
  });

  if (sigError || !sigData?.signature || !sigData?.api_key || !sigData?.timestamp) {
    console.error('[Cloudinary] Signature fetch failed:', sigError || sigData);
    throw new Error(`[Cloudinary] Failed to get signature: ${sigError?.message || 'Missing signature data'}`);
  }

  const parameters: Record<string, string> = {
    public_id: finalPublicId,
    api_key: sigData.api_key,
    timestamp: String(sigData.timestamp),
    signature: sigData.signature
  };

  if (options?.folder) parameters.folder = options.folder;

  if (__DEV__) console.log(`[Cloudinary] Uploading to ${uploadUrl} (public_id: ${parameters.public_id})…`);

  // ── Upload via FileSystem.uploadAsync (most reliable on Android) ───────────
  const response = await uploadAsync(uploadUrl, uri, {
    fieldName:  'file',
    httpMethod: 'POST',
    uploadType: FileSystemUploadType.MULTIPART,
    parameters,
  });

  if (__DEV__) {
    console.log('[Cloudinary] HTTP status:', response.status);
    if (response.body) {
      console.log('[Cloudinary] Response (first 500 chars):', response.body.substring(0, 500));
    }
  }

  if (response.status >= 200 && response.status < 300) {
    let parsed: { secure_url?: string };
    try { parsed = JSON.parse(response.body); } catch {
      throw new Error(`[Cloudinary] Could not parse response: ${response.body.substring(0, 200)}`);
    }
    if (parsed?.secure_url) {
      if (__DEV__) console.log('[Cloudinary] Upload SUCCESS:', parsed.secure_url);
      return parsed.secure_url;
    }
    throw new Error(`[Cloudinary] No secure_url in response: ${response.body.substring(0, 200)}`);
  }

  throw new Error(`[Cloudinary] HTTP ${response.status}: ${response.body?.substring(0, 300)}`);
};

export const uploadToCloudinary = async (
  uri: string,
  options?: CloudinaryUploadOptions
): Promise<string | null> => {
  if (__DEV__) console.log('[Cloudinary] Starting upload for:', uri);

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const url = await attemptUpload(uri, options);
      if (url) return url;
      // null return means file didn't exist / 0 bytes — no point retrying
      return null;
    } catch (err) {
      console.warn(`[Cloudinary] Attempt ${attempt}/${MAX_ATTEMPTS} failed:`, err);
      if (attempt < MAX_ATTEMPTS) {
        if (__DEV__) console.log(`[Cloudinary] Retrying in ${attempt}s…`);
        await sleep(attempt * 1000);
      }
    }
  }

  console.error('[Cloudinary] All', MAX_ATTEMPTS, 'upload attempts failed.');
  return null;
};

// Named export kept for any callers that import getFileInfo
export const getFileInfo = (uri: string) => getUploadMeta(uri);
