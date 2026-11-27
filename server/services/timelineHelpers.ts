import { FIGHT_EDIT_TEMPLATE, getMotionTemplate } from '../../src/constants/templates.ts';
import type {
  MediaAsset,
  StoryboardItem,
  TimelineClip,
  TimelineState,
  TimelineTrack,
} from '../../src/types/studio.ts';
import { newId } from '../db.ts';
import type { AthleteEditPlan } from './gemini.ts';

export function createDefaultTracks(projectId: string): TimelineTrack[] {
  return [
    { id: newId('trk'), projectId, type: 'video', name: 'Main Video', order: 0, muted: false, visible: true },
    { id: newId('trk'), projectId, type: 'overlay', name: 'Overlay', order: 1, muted: false, visible: true },
    { id: newId('trk'), projectId, type: 'narration', name: 'Narration', order: 2, muted: false, visible: true },
    { id: newId('trk'), projectId, type: 'music', name: 'Music', order: 3, muted: false, visible: true },
    { id: newId('trk'), projectId, type: 'sfx', name: 'Sound FX', order: 4, muted: false, visible: true },
    { id: newId('trk'), projectId, type: 'captions', name: 'Captions', order: 5, muted: false, visible: true },
    { id: newId('trk'), projectId, type: 'graphics', name: 'Motion GFX', order: 6, muted: false, visible: true },
  ];
}

export function computeTimelineDuration(tracks: TimelineTrack[], clips: TimelineClip[]): number {
  const visibleTrackIds = new Set(tracks.filter((t) => t.visible).map((t) => t.id));
  let maxEnd = 0;
  for (const clip of clips) {
    if (!visibleTrackIds.has(clip.trackId)) continue;
    const end = clip.startOnTimelineSeconds + clip.durationSeconds;
    if (end > maxEnd) maxEnd = end;
  }
  return Number(maxEnd.toFixed(2));
}

export function buildTimelineFromStoryboard(params: {
  projectId: string;
  existingTimeline: TimelineState;
  items: StoryboardItem[];
  assetsById: Map<string, MediaAsset>;
  defaultVideoAsset: MediaAsset | null;
}): { tracks: TimelineTrack[]; clips: TimelineClip[] } {
  const tracks =
    params.existingTimeline.tracks.length >= 7
      ? params.existingTimeline.tracks
      : createDefaultTracks(params.projectId);

  const trackByType = new Map(tracks.map((t) => [t.type, t]));
  const videoTrack = trackByType.get('video')!;
  const narrationTrack = trackByType.get('narration')!;
  const captionsTrack = trackByType.get('captions')!;
  const graphicsTrack = trackByType.get('graphics')!;

  // Keep any user music / sfx / overlay clips untouched
  const preservedClips = params.existingTimeline.clips.filter((c) => {
    const t = tracks.find((tr) => tr.id === c.trackId);
    return t && (t.type === 'music' || t.type === 'sfx' || t.type === 'overlay');
  });

  const clips: TimelineClip[] = [...preservedClips];
  let cursor = 0;

  for (const item of [...params.items].sort((a, b) => a.orderIndex - b.orderIndex)) {
    const speed = Math.min(2, Math.max(0.25, Number(item.playbackSpeed) || 1));
    const desiredTimelineDur = Math.max(
      1,
      Number(item.estimatedDurationSeconds) || Math.max(1, (item.endSeconds - item.startSeconds) / speed),
    );
    const videoAsset =
      (item.assetId ? params.assetsById.get(item.assetId) : null) ?? params.defaultVideoAsset;

    let clipDuration = desiredTimelineDur;

    if (videoAsset && (videoAsset.type === 'video' || videoAsset.type === 'image')) {
      const sourceIn =
        videoAsset.type === 'video'
          ? Math.min(Math.max(0, item.startSeconds), Math.max(0, videoAsset.durationSeconds - 0.5))
          : 0;
      const desiredSourceSpan = desiredTimelineDur * speed;
      const availableSourceSpan =
        videoAsset.type === 'video'
          ? Math.max(0.4, Math.min(desiredSourceSpan, Math.max(0.4, videoAsset.durationSeconds - sourceIn)))
          : desiredTimelineDur;
      clipDuration =
        videoAsset.type === 'video'
          ? Math.max(0.5, Number((availableSourceSpan / speed).toFixed(2)))
          : desiredTimelineDur;

      clips.push({
        id: newId('clp'),
        projectId: params.projectId,
        trackId: videoTrack.id,
        assetId: videoAsset.id,
        label: item.summary.slice(0, 42) || videoAsset.originalFilename,
        startOnTimelineSeconds: Number(cursor.toFixed(2)),
        sourceInSeconds: Number(sourceIn.toFixed(2)),
        sourceOutSeconds: Number((sourceIn + availableSourceSpan).toFixed(2)),
        durationSeconds: clipDuration,
        properties: {
          volume: speed < 0.85 ? 0.35 : 0.85,
          fadeInSeconds: 0.2,
          fadeOutSeconds: 0.2,
          transition: item.transition || 'cut',
          opacity: 1,
          speed,
          smoothSlowMo: speed < 1,
          fitMode: item.fitMode || 'cover',
          colorGrade: item.colorGrade || 'cinema_teal_amber',
          letterbox: Boolean(item.letterbox),
          vignette: Boolean(item.vignette),
        },
      });
    }

    if (item.narrationAssetId) {
      const narAsset = params.assetsById.get(item.narrationAssetId);
      if (narAsset) {
        const narDur = narAsset.durationSeconds > 0 ? narAsset.durationSeconds : clipDuration;
        clips.push({
          id: newId('clp'),
          projectId: params.projectId,
          trackId: narrationTrack.id,
          assetId: narAsset.id,
          label: `Voice: ${item.summary.slice(0, 30)}`,
          startOnTimelineSeconds: Number(cursor.toFixed(2)),
          sourceInSeconds: 0,
          sourceOutSeconds: Number(narDur.toFixed(2)),
          durationSeconds: Number(narDur.toFixed(2)),
          properties: {
            volume: 1.0,
            fadeInSeconds: 0.05,
            fadeOutSeconds: 0.1,
            transition: 'cut',
            opacity: 1,
          },
        });
      }
    }

    if (item.narrationScript.trim()) {
      clips.push({
        id: newId('clp'),
        projectId: params.projectId,
        trackId: captionsTrack.id,
        assetId: null,
        label: item.narrationScript.slice(0, 36),
        startOnTimelineSeconds: Number(cursor.toFixed(2)),
        sourceInSeconds: 0,
        sourceOutSeconds: clipDuration,
        durationSeconds: clipDuration,
        properties: {
          volume: 0,
          fadeInSeconds: 0,
          fadeOutSeconds: 0,
          transition: 'cut',
          opacity: 1,
          subtitleText: item.narrationScript.trim(),
          subtitleStyle: {
            fontSize: 30,
            textColor: '#F4F7FF',
            backgroundColor: '#0B1020',
            position: 'bottom',
          },
        },
      });
    }

    if (item.suggestedGraphic && item.suggestedGraphic !== 'none') {
      const def = getMotionTemplate(item.suggestedGraphic);
      const gfxDur = Math.min(clipDuration, def.defaultDurationSeconds);
      clips.push({
        id: newId('clp'),
        projectId: params.projectId,
        trackId: graphicsTrack.id,
        assetId: null,
        label: def.name,
        startOnTimelineSeconds: Number(cursor.toFixed(2)),
        sourceInSeconds: 0,
        sourceOutSeconds: gfxDur,
        durationSeconds: Number(gfxDur.toFixed(2)),
        properties: {
          volume: 0,
          fadeInSeconds: 0.3,
          fadeOutSeconds: 0.3,
          transition: 'crossfade',
          opacity: 1,
          templateId: def.id,
          templateParams: {
            ...def.defaultParams,
            title: item.onScreenText || item.summary.slice(0, 48) || def.defaultParams.title,
            subtitle: item.summary.slice(0, 68) || def.defaultParams.subtitle,
          },
        },
      });
    }

    cursor += clipDuration;
  }

  return { tracks, clips };
}

const HANDLE_SECONDS = 0.25; // source kept before each shot so xfade transitions have room

// Director plan + generated shots → fight-edit timeline: hook at 0, every cut on a detected beat,
// one cinematic caption per shot starting on its (beat-snapped) cut, music under the whole edit.
export function buildFightEditTimeline(p: {
  projectId: string;
  tracks: TimelineTrack[];
  plan: AthleteEditPlan;
  hookAssetId: string;
  shotAssetIds: string[];
  musicAssetId: string;
  beats: number[];
  fps?: number;
}): TimelineClip[] {
  const t = FIGHT_EDIT_TEMPLATE;
  const fps = p.fps ?? 30;
  const trackId = (type: TimelineTrack['type']) => p.tracks.find((x) => x.type === type)!.id;
  const snap = (s: number) => Math.round(s * fps) / fps;
  // Nearest beat to `target` that leaves at least 1 s after `min`; no beats → frame grid.
  const onBeat = (target: number, min: number) => {
    const ok = p.beats.filter((b) => b >= min + 1 && b < t.totalSeconds - 1);
    return snap(ok.length ? ok.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a)) : Math.max(target, min + 1));
  };

  const starts: number[] = [];
  let planned = p.plan.hookSeconds;
  for (const shot of p.plan.shots) {
    starts.push(onBeat(planned, starts.at(-1) ?? 0));
    planned += shot.duration;
  }
  const end = (k: number) => starts[k + 1] ?? t.totalSeconds;

  const base = (id: string, type: TimelineTrack['type'], start: number, dur: number, extra: Partial<TimelineClip>): TimelineClip => ({
    id,
    projectId: p.projectId,
    trackId: trackId(type),
    assetId: null,
    label: id,
    startOnTimelineSeconds: start,
    sourceInSeconds: 0,
    sourceOutSeconds: dur,
    durationSeconds: dur,
    properties: { volume: 0, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'cut', opacity: 1 },
    ...extra,
  });
  const look = { fitMode: 'cover' as const, colorGrade: t.colorGrade, filmGrain: t.filmGrain };
  const caption = (id: string, title: string, start: number, dur: number) =>
    base(id, 'graphics', start, dur, {
      properties: {
        volume: 0, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'cut', opacity: 1,
        templateId: t.captionTemplate,
        templateParams: { ...getMotionTemplate(t.captionTemplate).defaultParams, title },
      },
    });

  const clips: TimelineClip[] = [
    base('hook', 'video', 0, starts[0], {
      assetId: p.hookAssetId,
      properties: { volume: 1, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'cut', opacity: 1, ...look },
    }),
    caption('hooktext', p.plan.hookText, 0, starts[0] - 0.2),
  ];
  p.plan.shots.forEach((shot, k) => {
    const dur = end(k) - starts[k];
    clips.push(
      base(`shot${k}`, 'video', starts[k], dur, {
        assetId: p.shotAssetIds[k],
        sourceInSeconds: HANDLE_SECONDS,
        sourceOutSeconds: HANDLE_SECONDS + dur,
        properties: {
          volume: 0, fadeInSeconds: 0, fadeOutSeconds: 0, opacity: 1, ...look,
          transition: shot.transition,
          cameraMove: shot.cameraMove,
        },
      }),
    );
    if (shot.captionLine) clips.push(caption(`cap${k}`, shot.captionLine, starts[k], dur - 0.2));
  });
  clips.push(
    base('music', 'music', 0, t.totalSeconds, {
      assetId: p.musicAssetId,
      properties: { volume: 1, fadeInSeconds: 0, fadeOutSeconds: 0.5, transition: 'cut', opacity: 1 },
    }),
  );
  return clips;
}
