export const MODEL_URL: string;
export const MODEL_SHA256: string;
export function verifyModel(buf: Buffer, source?: string): Buffer;
export interface MediapipeManifest {
  tasksVisionVersion: string;
  baseUrl: string;
  files: { wasmLoader: string; wasmBinary: string; poseLandmarkerLite: string };
}
export function ensureMediapipe(options?: { quiet?: boolean; check?: boolean }): Promise<MediapipeManifest>;
