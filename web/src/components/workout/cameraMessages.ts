import type { CameraErrorKind } from '@/vision/camera';

export interface CameraMessage {
  title: string;
  body: string;
}

/** One message per failure, each with a next step (FR-7, FR-42, MED-1). */
export const CAMERA_MESSAGES: Record<Exclude<CameraErrorKind, 'insecure'> | 'model-failed', CameraMessage> = {
  denied: {
    title: 'Camera access is blocked',
    body: 'Allow the camera for this site: click the camera icon in the address bar (or open the browser’s site settings), choose Allow, then press Start camera again.',
  },
  'no-camera': {
    title: 'No camera found',
    body: 'Connect a webcam, or check that the browser is allowed to see it, then press Start camera again.',
  },
  'in-use': {
    title: 'Your camera is in use by another app',
    body: 'Close the other app or browser tab that is using the camera. Close it there, then press Start camera again.',
  },
  unsupported: {
    title: 'This browser can’t use the camera here',
    body: 'Use current Chrome or Edge on a laptop or desktop. Safari and Firefox may work but are not tested.',
  },
  'model-failed': {
    title: 'The pose model did not work',
    body: 'The camera was turned off because the pose model could not load or kept failing. Check your connection, then press Start camera again.',
  },
  unknown: {
    title: 'The camera did not start',
    body: 'Something went wrong while opening the camera. Reload the page and press Start camera again.',
  },
};

export const INSECURE_TITLE = 'Camera needs a secure (HTTPS) connection';
export const SMALL_SCREEN_MESSAGE = 'Workouts need a laptop or desktop camera in v1';
