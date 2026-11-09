/**
 * Files a team uploads to a notebook mission. The studio has no file storage,
 * so the bytes live in Firestore: each file is split into base64 chunks (a
 * document holds at most 1 MiB) in mission_file_chunks, and the
 * mission_files row is written last, so a listed file always has all its chunks.
 */
import { db } from "@/integrations/firebase/client";

export interface MissionFile {
  id: string;
  team_id: string;
  user_id: string;
  mission_id: string;
  name: string;
  mime_type: string;
  size: number;
  chunk_count: number;
  created_at: string;
}

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Raw bytes per chunk; base64 makes it about 800 KB, safely under the document limit. */
const CHUNK_BYTES = 600_000;
/** Photos are resized to fit this many pixels on their longer side. */
const MAX_PHOTO_SIDE = 1600;

export const ACCEPTED_FILES =
  "image/*,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv,.stl,.step,.stp,.dxf,.svg";

export const formatBytes = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export const isImage = (mimeType: string) => mimeType.startsWith("image/");

/**
 * Shrinks a large photo to a JPEG that fits MAX_PHOTO_SIDE. Other files, small
 * photos, GIFs and SVGs pass through unchanged, as does any photo the browser
 * can't decode.
 */
async function shrinkPhoto(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) || file.size < 500_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.fillStyle = "#fff"; // transparent PNG areas would turn black in a JPEG
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const jpeg = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    return jpeg && jpeg.size < file.size ? jpeg : file;
  } catch {
    return file;
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function uploadMissionFile({
  file,
  teamId,
  missionId,
  userId,
  onProgress,
}: {
  file: File;
  teamId: string;
  missionId: string;
  userId: string;
  /** 0–1, after each chunk. */
  onProgress?: (fraction: number) => void;
}): Promise<void> {
  const blob = await shrinkPhoto(file);
  if (blob.size > MAX_FILE_BYTES)
    throw new Error(
      `"${file.name}" is ${formatBytes(blob.size)}. Files can be up to ${formatBytes(MAX_FILE_BYTES)}.`,
    );
  const shrunk = blob !== file;
  const name = shrunk ? file.name.replace(/\.[^.]+$/, "") + ".jpg" : file.name;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunkCount = Math.max(1, Math.ceil(bytes.length / CHUNK_BYTES));
  const fileId = crypto.randomUUID();

  try {
    for (let idx = 0; idx < chunkCount; idx++) {
      const { error } = await db.from("mission_file_chunks").insert({
        file_id: fileId,
        team_id: teamId,
        user_id: userId,
        idx,
        data: toBase64(bytes.subarray(idx * CHUNK_BYTES, (idx + 1) * CHUNK_BYTES)),
      });
      if (error) throw error;
      onProgress?.((idx + 1) / chunkCount);
    }
    const { error } = await db.from("mission_files").insert({
      id: fileId,
      team_id: teamId,
      user_id: userId,
      mission_id: missionId,
      name,
      mime_type: shrunk ? "image/jpeg" : file.type || "application/octet-stream",
      size: bytes.length,
      chunk_count: chunkCount,
    });
    if (error) throw error;
  } catch (error) {
    // Don't leave half a file behind.
    await db.from("mission_file_chunks").delete().eq("file_id", fileId).eq("team_id", teamId);
    throw error;
  }
}

/** Reassembles a file from its chunks. */
export async function loadMissionFile(file: MissionFile): Promise<Blob> {
  const { data, error } = await db
    .from("mission_file_chunks")
    .select("idx, data")
    .eq("file_id", file.id)
    .eq("team_id", file.team_id);
  if (error) throw error;
  const chunks = [...(data ?? [])].sort((a, b) => a.idx - b.idx);
  if (chunks.length !== file.chunk_count)
    throw new Error(`"${file.name}" is incomplete. Try uploading it again.`);
  return new Blob(
    chunks.map((c) => fromBase64(c.data) as BlobPart),
    { type: file.mime_type },
  );
}

/** Deletes a file and its chunks. */
export async function deleteMissionFile(file: MissionFile): Promise<void> {
  const { error: chunkError } = await db
    .from("mission_file_chunks")
    .delete()
    .eq("file_id", file.id)
    .eq("team_id", file.team_id);
  if (chunkError) throw chunkError;
  const { error } = await db.from("mission_files").delete().eq("id", file.id);
  if (error) throw error;
}
