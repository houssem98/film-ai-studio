import type { CameraPreset, ShotSpec } from '../../../src/types/studio.ts';

export const CAMERA_PROMPTS: Record<CameraPreset, string> = {
  crash_zoom: 'sudden crash zoom snapping into the subject, motion blur on the zoom',
  dolly_in: 'slow smooth dolly in toward the subject, steady cinematic push',
  orbit: 'camera orbits 180 degrees around the subject at chest height',
  fpv: 'FPV drone shot weaving fast through the scene with close passes',
  bullet_time: 'bullet-time freeze, camera arcs around the frozen moment',
  low_angle_push: 'low-angle camera pushing in from floor level, subject towering over frame',
  handheld: 'handheld camera with subtle organic shake, documentary feel',
  eye_macro: 'extreme macro on one eye, iris filling the frame, razor-thin focus, slow push',
  face_macro: 'tight macro close-up of the face, sweat beads in focus, shallow depth of field, slow push',
};

// Camera fragment + aspect are never truncated; subject/wardrobe/action give way to fit maxChars.
export function buildShotPrompt(spec: ShotSpec, maxChars: number): string {
  const head = [spec.subject, spec.wardrobe && `wearing ${spec.wardrobe}`, spec.action].filter(Boolean).join(', ');
  const tail = ` Camera: ${CAMERA_PROMPTS[spec.camera]}. ${spec.aspect} aspect ratio, cinematic, photoreal, 35mm film grain.`;
  return `${head.slice(0, Math.max(0, maxChars - tail.length - 1)).trimEnd()}.${tail}`;
}
