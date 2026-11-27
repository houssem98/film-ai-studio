import type { AthleteEditPlan, CameraMove, CameraPreset, ShotSpec } from '../types/studio.ts';

// Render-time camera move → generation camera language for the hero shot.
const PRESET: Record<CameraMove, CameraPreset> = {
  none: 'handheld',
  push_in: 'dolly_in',
  pull_out: 'dolly_in',
  crash_zoom: 'crash_zoom',
  shake: 'handheld',
  whip_pan: 'fpv',
  dutch: 'handheld',
  punch_in: 'crash_zoom',
  track_face: 'dolly_in',
  punch_in_face: 'face_macro',
};

// One ShotSpec per planned shot, 1 s longer than planned (beat snapping + transition handles), whole seconds.
export const fightShotSpecs = (plan: AthleteEditPlan, subject: string): ShotSpec[] =>
  plan.shots.map((s, i) => ({
    subject,
    action: s.description,
    camera: PRESET[s.cameraMove],
    aspect: '9:16',
    duration: Math.ceil(s.duration + 1),
    seed: i + 1,
  }));
