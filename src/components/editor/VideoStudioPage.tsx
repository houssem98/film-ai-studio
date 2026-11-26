import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Film,
  Layers,
  Mic,
  Pause,
  Play,
  Plus,
  Redo2,
  Scissors,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  COLOR_GRADE_PRESETS,
  MOTION_TEMPLATES,
  SPEED_PRESETS,
  TTS_VOICES,
} from '../../constants/templates.ts';
import { api } from '../../services/api.ts';
import type {
  AspectRatio,
  ColorGradePreset,
  FitMode,
  MediaAsset,
  MotionTemplateDefinition,
  Project,
  SceneAnalysis,
  Storyboard,
  TimelineClip,
  TimelineState,
  TimelineTrack,
  TrackType,
  TransitionType,
  TtsVoiceName,
} from '../../types/studio.ts';
import { clamp, formatTimecode } from '../../utils/timecode.ts';
import { MotionGraphicPreview } from '../graphics/MotionGraphicPreview.tsx';

interface VideoStudioPageProps {
  project: Project | null;
  timeline: TimelineState | null;
  assets: MediaAsset[];
  analyses: SceneAnalysis[];
  storyboards: Storyboard[];
  defaultVoice: TtsVoiceName;
  onTimelinePersisted: (next: TimelineState) => void;
  onProjectUpdated: (next: Project) => void;
  onRefreshWorkspace: () => Promise<void>;
  onOpenExport: () => void;
  onOpenStoryboardPage: () => void;
}

type LeftTab = 'media' | 'scenes' | 'audio' | 'graphics' | 'templates';
type RightTab = 'storyboard' | 'inspector';

const TRACK_COLORS: Record<TrackType, string> = {
  video: 'bg-[#4C6D9E] border-[#78A9FF]/60',
  overlay: 'bg-[#3C6E85] border-[#66B4D8]/60',
  narration: 'bg-[#3B8B77] border-[#47C6A5]/60',
  music: 'bg-[#6F5C96] border-[#A78BFA]/60',
  sfx: 'bg-[#8A6748] border-[#F2BE68]/60',
  captions: 'bg-[#99743D] border-[#F2BE68]/70',
  graphics: 'bg-[#3B5998] border-[#78A9FF]/70',
};

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function VideoStudioPage({
  project,
  timeline,
  assets,
  analyses,
  storyboards,
  defaultVoice,
  onTimelinePersisted,
  onProjectUpdated,
  onRefreshWorkspace,
  onOpenExport,
  onOpenStoryboardPage,
}: VideoStudioPageProps) {
  const [tracks, setTracks] = useState<TimelineTrack[]>(timeline?.tracks ?? []);
  const [clips, setClips] = useState<TimelineClip[]>(timeline?.clips ?? []);
  const [undoStack, setUndoStack] = useState<Array<{ tracks: TimelineTrack[]; clips: TimelineClip[] }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ tracks: TimelineTrack[]; clips: TimelineClip[] }>>([]);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);

  const [leftTab, setLeftTab] = useState<LeftTab>('media');
  const [rightTab, setRightTab] = useState<RightTab>('storyboard');
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [previewQuality, setPreviewQuality] = useState<'draft' | 'standard' | 'high'>('standard');

  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pxPerSec, setPxPerSec] = useState(42);
  const [snapEnabled, setSnapEnabled] = useState(true);

  const [ttsText, setTtsText] = useState('');
  const [ttsVoice, setTtsVoice] = useState<TtsVoiceName>(defaultVoice);
  const [ttsGenerating, setTtsGenerating] = useState(false);
  const [uploadingQuick, setUploadingQuick] = useState(false);

  const videoElRef = useRef<HTMLVideoElement>(null);
  const narrationElRef = useRef<HTMLAudioElement>(null);
  const musicElRef = useRef<HTMLAudioElement>(null);
  const sfxElRef = useRef<HTMLAudioElement>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const quickFileRef = useRef<HTMLInputElement>(null);

  // Sync incoming timeline when switching projects
  useEffect(() => {
    setTracks(timeline?.tracks ?? []);
    setClips(timeline?.clips ?? []);
    setUndoStack([]);
    setRedoStack([]);
    setSelectedClipId(null);
    setPlayhead(0);
    setPlaying(false);
    setSaveState('saved');
  }, [project?.id]);

  // Also sync if timeline version updates externally (e.g. from storyboard sync)
  useEffect(() => {
    if (!timeline) return;
    setTracks(timeline.tracks);
    setClips(timeline.clips);
  }, [timeline?.version]);

  const totalDuration = useMemo(() => {
    const visibleIds = new Set(tracks.filter((t) => t.visible).map((t) => t.id));
    let maxEnd = 0;
    for (const c of clips) {
      if (!visibleIds.has(c.trackId)) continue;
      maxEnd = Math.max(maxEnd, c.startOnTimelineSeconds + c.durationSeconds);
    }
    return Math.max(15, Number(maxEnd.toFixed(2)));
  }, [tracks, clips]);

  const actualContentDuration = useMemo(() => {
    const visibleIds = new Set(tracks.filter((t) => t.visible).map((t) => t.id));
    let maxEnd = 0;
    for (const c of clips) {
      if (!visibleIds.has(c.trackId)) continue;
      maxEnd = Math.max(maxEnd, c.startOnTimelineSeconds + c.durationSeconds);
    }
    return Number(maxEnd.toFixed(2));
  }, [tracks, clips]);

  const persistTimeline = useCallback(
    async (nextTracks: TimelineTrack[], nextClips: TimelineClip[]) => {
      if (!project) return;
      setSaveState('saving');
      setSaveError(null);
      try {
        const res = await api.saveTimeline(project.id, { tracks: nextTracks, clips: nextClips });
        onTimelinePersisted(res.timeline);
        setSaveState('saved');
      } catch (err) {
        setSaveState('error');
        setSaveError(err instanceof Error ? err.message : 'Autosave failed');
      }
    },
    [project, onTimelinePersisted],
  );

  const commitChange = useCallback(
    (nextTracks: TimelineTrack[], nextClips: TimelineClip[], recordUndo = true) => {
      if (recordUndo) {
        setUndoStack((prev) => [...prev.slice(-30), { tracks, clips }]);
        setRedoStack([]);
      }
      setTracks(nextTracks);
      setClips(nextClips);
      setSaveState('saving');

      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
      }
      autosaveTimerRef.current = window.setTimeout(() => {
        void persistTimeline(nextTracks, nextClips);
      }, 450);
    },
    [tracks, clips, persistTimeline],
  );

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, { tracks, clips }]);
    setUndoStack((u) => u.slice(0, -1));
    setTracks(prev.tracks);
    setClips(prev.clips);
    void persistTimeline(prev.tracks, prev.clips);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, { tracks, clips }]);
    setRedoStack((r) => r.slice(0, -1));
    setTracks(next.tracks);
    setClips(next.clips);
    void persistTimeline(next.tracks, next.clips);
  };

  // Playback loop
  useEffect(() => {
    if (!playing) return;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      setPlayhead((prev) => {
        const next = prev + dt;
        const limit = actualContentDuration > 0 ? actualContentDuration : totalDuration;
        if (next >= limit) {
          setPlaying(false);
          return limit;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, actualContentDuration, totalDuration]);

  // Active clips at playhead
  const trackById = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const assetById = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);

  const activeVisualClip = useMemo(() => {
    const candidates = clips.filter((c) => {
      const t = trackById.get(c.trackId);
      if (!t || !t.visible) return false;
      if (t.type !== 'video' && t.type !== 'overlay') return false;
      return (
        playhead >= c.startOnTimelineSeconds &&
        playhead < c.startOnTimelineSeconds + c.durationSeconds
      );
    });
    // Prefer overlay over main video if both active
    return (
      candidates.find((c) => trackById.get(c.trackId)?.type === 'overlay') ??
      candidates[0] ??
      null
    );
  }, [clips, trackById, playhead]);

  const activeVisualAsset = activeVisualClip?.assetId
    ? assetById.get(activeVisualClip.assetId) ?? null
    : null;

  const activeGraphicsClips = useMemo(() => {
    return clips.filter((c) => {
      const t = trackById.get(c.trackId);
      if (!t || !t.visible || t.type !== 'graphics') return false;
      return (
        c.properties?.templateId &&
        playhead >= c.startOnTimelineSeconds &&
        playhead < c.startOnTimelineSeconds + c.durationSeconds
      );
    });
  }, [clips, trackById, playhead]);

  const activeCaptionClip = useMemo(() => {
    return (
      clips.find((c) => {
        const t = trackById.get(c.trackId);
        if (!t || !t.visible || t.type !== 'captions') return false;
        return (
          c.properties?.subtitleText &&
          playhead >= c.startOnTimelineSeconds &&
          playhead < c.startOnTimelineSeconds + c.durationSeconds
        );
      }) ?? null
    );
  }, [clips, trackById, playhead]);

  const findActiveAudioOnTrack = useCallback(
    (trackType: 'narration' | 'music' | 'sfx') =>
      clips.find((c) => {
        const t = trackById.get(c.trackId);
        if (!t || t.muted || t.type !== trackType) return false;
        return (
          c.assetId &&
          playhead >= c.startOnTimelineSeconds &&
          playhead < c.startOnTimelineSeconds + c.durationSeconds
        );
      }) ?? null,
    [clips, trackById, playhead],
  );

  const activeNarrationClip = useMemo(() => findActiveAudioOnTrack('narration'), [findActiveAudioOnTrack]);
  const activeMusicClip = useMemo(() => findActiveAudioOnTrack('music'), [findActiveAudioOnTrack]);
  const activeSfxClip = useMemo(() => findActiveAudioOnTrack('sfx'), [findActiveAudioOnTrack]);

  // Synchronize HTML5 <video> element with timeline playhead & clip speed
  useEffect(() => {
    const el = videoElRef.current;
    if (!el || !activeVisualClip || activeVisualAsset?.type !== 'video') return;
    const speed = clamp(activeVisualClip.properties?.speed ?? 1, 0.25, 2.0);
    const targetSrcTime = Math.max(
      0,
      (playhead - activeVisualClip.startOnTimelineSeconds) * speed + activeVisualClip.sourceInSeconds,
    );
    if (Math.abs(el.playbackRate - speed) > 0.01) {
      el.playbackRate = speed;
    }
    const drift = Math.abs(el.currentTime - targetSrcTime);
    if (drift > 0.25) {
      el.currentTime = targetSrcTime;
    }
    const videoTrackMuted = trackById.get(activeVisualClip.trackId)?.muted ?? false;
    el.muted = videoTrackMuted;
    el.volume = clamp(activeVisualClip.properties?.volume ?? 1, 0, 1);

    if (playing && el.paused) {
      void el.play().catch(() => {});
    } else if (!playing && !el.paused) {
      el.pause();
    }
  }, [playhead, playing, activeVisualClip, activeVisualAsset, trackById]);

  // Synchronize HTML5 <audio> elements (Narration, Music with ducking, and SFX)
  useEffect(() => {
    const syncAudioEl = (
      el: HTMLAudioElement | null,
      clip: TimelineClip | null,
      duckFactor = 1,
    ) => {
      if (!el) return;
      if (!clip) {
        if (!el.paused) el.pause();
        return;
      }
      const targetTime = Math.max(
        0,
        playhead - clip.startOnTimelineSeconds + clip.sourceInSeconds,
      );
      if (Math.abs(el.currentTime - targetTime) > 0.25) {
        el.currentTime = targetTime;
      }
      el.volume = clamp((clip.properties?.volume ?? 1) * duckFactor, 0, 1);
      if (playing && el.paused) {
        void el.play().catch(() => {});
      } else if (!playing && !el.paused) {
        el.pause();
      }
    };

    const duckMusic =
      activeNarrationClip && activeMusicClip?.properties?.duckMusic !== false ? 0.3 : 1;
    syncAudioEl(narrationElRef.current, activeNarrationClip, 1);
    syncAudioEl(musicElRef.current, activeMusicClip, duckMusic);
    syncAudioEl(sfxElRef.current, activeSfxClip, 1);
  }, [playhead, playing, activeNarrationClip, activeMusicClip, activeSfxClip]);

  // Keyboard shortcuts for NLE workflow (Space play/pause, S split, Arrows frame-step, Delete remove)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlayhead((p) => Math.max(0, Number((p - 1 / 30).toFixed(3))));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPlayhead((p) => Math.min(totalDuration, Number((p + 1 / 30).toFixed(3))));
      } else if ((e.key === 's' || e.key === 'S') && selectedClipId) {
        e.preventDefault();
        const clip = clips.find((c) => c.id === selectedClipId);
        if (!clip) return;
        const rel = playhead - clip.startOnTimelineSeconds;
        if (rel > 0.2 && rel < clip.durationSeconds - 0.2) {
          const speed = clamp(clip.properties?.speed ?? 1, 0.25, 2.0);
          const first: TimelineClip = {
            ...clip,
            durationSeconds: Number(rel.toFixed(2)),
            sourceOutSeconds: Number((clip.sourceInSeconds + rel * speed).toFixed(2)),
          };
          const second: TimelineClip = {
            ...clip,
            id: makeLocalId('clp'),
            label: `${clip.label} (2)`,
            startOnTimelineSeconds: Number(playhead.toFixed(2)),
            sourceInSeconds: Number((clip.sourceInSeconds + rel * speed).toFixed(2)),
            durationSeconds: Number((clip.durationSeconds - rel).toFixed(2)),
          };
          const nextClips = clips.flatMap((c) => (c.id === clip.id ? [first, second] : [c]));
          setUndoStack((prev) => [...prev.slice(-30), { tracks, clips }]);
          setRedoStack([]);
          setClips(nextClips);
          setSelectedClipId(second.id);
          setSaveState('saving');
          if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
          autosaveTimerRef.current = window.setTimeout(() => {
            void persistTimeline(tracks, nextClips);
          }, 450);
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedClipId) {
        e.preventDefault();
        const nextClips = clips.filter((c) => c.id !== selectedClipId);
        setUndoStack((prev) => [...prev.slice(-30), { tracks, clips }]);
        setRedoStack([]);
        setClips(nextClips);
        setSelectedClipId(null);
        setSaveState('saving');
        if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = window.setTimeout(() => {
          void persistTimeline(tracks, nextClips);
        }, 450);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clips, tracks, selectedClipId, playhead, totalDuration, persistTimeline]);

  if (!project || !timeline) {
    return (
      <div className="mx-auto max-w-4xl p-8">
        <div className="rounded-2xl border border-[#27334D] bg-[#11182B] p-12 text-center">
          <Film className="mx-auto h-10 w-10 text-[#78A9FF]" />
          <h2 className="mt-3 font-display text-lg font-semibold text-[#F4F7FF]">
            No project opened in Video Studio
          </h2>
          <p className="mt-1 text-xs text-[#91A2C0]">
            Select or create a project from the Projects page to edit its multi-track timeline.
          </p>
        </div>
      </div>
    );
  }

  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? null;
  const activeStoryboard = storyboards[0] ?? null;
  const latestAnalysis = analyses.find((a) => a.status === 'completed') ?? null;

  const findTrack = (type: TrackType) => tracks.find((t) => t.type === type) ?? tracks[0];

  const getInsertTimeForTrack = (trackId: string): number => {
    const trackClips = clips.filter((c) => c.trackId === trackId);
    if (trackClips.length === 0) return playhead;
    const maxEnd = Math.max(
      ...trackClips.map((c) => c.startOnTimelineSeconds + c.durationSeconds),
    );
    return Math.max(playhead, Number(maxEnd.toFixed(2)));
  };

  const handleAddAssetClip = (asset: MediaAsset) => {
    const trackType: TrackType =
      asset.type === 'video' || asset.type === 'image'
        ? 'video'
        : asset.type === 'narration'
          ? 'narration'
          : 'music';
    const track = findTrack(trackType);
    if (!track) return;
    const dur = asset.durationSeconds > 0 ? asset.durationSeconds : 5;
    const start = Number(playhead.toFixed(2));
    const newClip: TimelineClip = {
      id: makeLocalId('clp'),
      projectId: project.id,
      trackId: track.id,
      assetId: asset.id,
      label: asset.originalFilename,
      startOnTimelineSeconds: start,
      sourceInSeconds: 0,
      sourceOutSeconds: dur,
      durationSeconds: dur,
      properties: {
        volume: 1,
        fadeInSeconds: 0.1,
        fadeOutSeconds: 0.1,
        transition: 'cut',
        opacity: 1,
      },
    };
    commitChange(tracks, [...clips, newClip]);
    setSelectedClipId(newClip.id);
    setRightTab('inspector');
  };

  const handleAddTemplateClip = (tpl: MotionTemplateDefinition) => {
    const track = findTrack('graphics');
    if (!track) return;
    const start = Number(playhead.toFixed(2));
    const newClip: TimelineClip = {
      id: makeLocalId('clp'),
      projectId: project.id,
      trackId: track.id,
      assetId: null,
      label: tpl.name,
      startOnTimelineSeconds: start,
      sourceInSeconds: 0,
      sourceOutSeconds: tpl.defaultDurationSeconds,
      durationSeconds: tpl.defaultDurationSeconds,
      properties: {
        volume: 0,
        fadeInSeconds: 0.3,
        fadeOutSeconds: 0.3,
        transition: 'crossfade',
        opacity: 1,
        templateId: tpl.id,
        templateParams: { ...tpl.defaultParams },
      },
    };
    commitChange(tracks, [...clips, newClip]);
    setSelectedClipId(newClip.id);
    setRightTab('inspector');
  };

  const handleAddCaptionAtPlayhead = () => {
    const track = findTrack('captions');
    if (!track) return;
    const start = Number(playhead.toFixed(2));
    const newClip: TimelineClip = {
      id: makeLocalId('clp'),
      projectId: project.id,
      trackId: track.id,
      assetId: null,
      label: 'Caption',
      startOnTimelineSeconds: start,
      sourceInSeconds: 0,
      sourceOutSeconds: 3,
      durationSeconds: 3,
      properties: {
        volume: 0,
        fadeInSeconds: 0,
        fadeOutSeconds: 0,
        transition: 'cut',
        opacity: 1,
        subtitleText: 'Enter caption text here',
        subtitleStyle: {
          fontSize: 30,
          textColor: '#F4F7FF',
          backgroundColor: '#0B1020',
          position: 'bottom',
        },
      },
    };
    commitChange(tracks, [...clips, newClip]);
    setSelectedClipId(newClip.id);
    setRightTab('inspector');
  };

  const handleSplitSelected = () => {
    if (!selectedClip) return;
    const rel = playhead - selectedClip.startOnTimelineSeconds;
    if (rel <= 0.2 || rel >= selectedClip.durationSeconds - 0.2) return;
    const speed = clamp(selectedClip.properties?.speed ?? 1, 0.25, 2.0);

    const first: TimelineClip = {
      ...selectedClip,
      durationSeconds: Number(rel.toFixed(2)),
      sourceOutSeconds: Number((selectedClip.sourceInSeconds + rel * speed).toFixed(2)),
    };
    const second: TimelineClip = {
      ...selectedClip,
      id: makeLocalId('clp'),
      label: `${selectedClip.label} (2)`,
      startOnTimelineSeconds: Number(playhead.toFixed(2)),
      sourceInSeconds: Number((selectedClip.sourceInSeconds + rel * speed).toFixed(2)),
      durationSeconds: Number((selectedClip.durationSeconds - rel).toFixed(2)),
    };
    const nextClips = clips.flatMap((c) => (c.id === selectedClip.id ? [first, second] : [c]));
    commitChange(tracks, nextClips);
    setSelectedClipId(second.id);
  };

  const handleSetClipSpeed = (clipId: string, nextSpeed: number) => {
    const safeSpeed = clamp(nextSpeed, 0.25, 2.0);
    const nextClips = clips.map((c) => {
      if (c.id !== clipId) return c;
      const oldSpeed = clamp(c.properties?.speed ?? 1, 0.25, 2.0);
      const sourceSpan = Math.max(0.25, c.sourceOutSeconds - c.sourceInSeconds || c.durationSeconds * oldSpeed);
      const nextDuration = Math.max(0.4, Number((sourceSpan / safeSpeed).toFixed(2)));
      return {
        ...c,
        durationSeconds: nextDuration,
        sourceOutSeconds: Number((c.sourceInSeconds + sourceSpan).toFixed(2)),
        properties: {
          ...c.properties,
          speed: safeSpeed,
          smoothSlowMo: safeSpeed < 0.95 ? (c.properties?.smoothSlowMo ?? true) : false,
        },
      };
    });
    commitChange(tracks, nextClips);
  };

  const handleApplyGradeToAllVideoClips = (sourceClip: TimelineClip) => {
    const videoTrackIds = new Set(
      tracks.filter((t) => t.type === 'video' || t.type === 'overlay').map((t) => t.id),
    );
    const nextClips = clips.map((c) => {
      if (!videoTrackIds.has(c.trackId)) return c;
      return {
        ...c,
        properties: {
          ...c.properties,
          colorGrade: sourceClip.properties?.colorGrade ?? 'natural',
          contrast: sourceClip.properties?.contrast,
          saturation: sourceClip.properties?.saturation,
          brightness: sourceClip.properties?.brightness,
          vignette: Boolean(sourceClip.properties?.vignette),
          letterbox: Boolean(sourceClip.properties?.letterbox),
          fitMode: sourceClip.properties?.fitMode ?? 'contain',
          cropInsets: sourceClip.properties?.cropInsets,
        },
      };
    });
    commitChange(tracks, nextClips);
  };

  const handleDeleteSelected = () => {
    if (!selectedClip) return;
    commitChange(
      tracks,
      clips.filter((c) => c.id !== selectedClip.id),
    );
    setSelectedClipId(null);
  };

  const handleUpdateSelected = (updater: (c: TimelineClip) => TimelineClip) => {
    if (!selectedClip) return;
    commitChange(
      tracks,
      clips.map((c) => (c.id === selectedClip.id ? updater(c) : c)),
    );
  };

  const handleToggleTrackFlag = (trackId: string, flag: 'muted' | 'visible') => {
    commitChange(
      tracks.map((t) => (t.id === trackId ? { ...t, [flag]: !t[flag] } : t)),
      clips,
    );
  };

  const handleAspectChange = async (nextRatio: AspectRatio) => {
    const res = await api.updateProject(project.id, { aspectRatio: nextRatio });
    onProjectUpdated(res.project);
  };

  const handleQuickUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingQuick(true);
    try {
      const { promise } = api.uploadMediaWithProgress(project.id, files[0], () => {});
      const { asset } = await promise;
      await onRefreshWorkspace();
      handleAddAssetClip(asset);
    } finally {
      setUploadingQuick(false);
    }
  };

  const handleQuickTts = async () => {
    if (!ttsText.trim()) return;
    setTtsGenerating(true);
    try {
      const res = await api.synthesizeNarration(project.id, {
        text: ttsText.trim(),
        voiceName: ttsVoice,
        label: 'Studio_Voiceover',
      });
      setTtsText('');
      await onRefreshWorkspace();
      const narTrack = findTrack('narration');
      if (narTrack) {
        const start = getInsertTimeForTrack(narTrack.id);
        const dur = res.asset.durationSeconds || 4;
        commitChange(tracks, [
          ...clips,
          {
            id: makeLocalId('clp'),
            projectId: project.id,
            trackId: narTrack.id,
            assetId: res.asset.id,
            label: res.asset.originalFilename,
            startOnTimelineSeconds: start,
            sourceInSeconds: 0,
            sourceOutSeconds: dur,
            durationSeconds: dur,
            properties: {
              volume: 1,
              fadeInSeconds: 0.05,
              fadeOutSeconds: 0.1,
              transition: 'cut',
              opacity: 1,
            },
          },
        ]);
      }
    } finally {
      setTtsGenerating(false);
    }
  };

  // Drag & Trim handlers on timeline clips
  const startClipDrag = (
    e: React.MouseEvent,
    clip: TimelineClip,
    mode: 'move' | 'trim_left' | 'trim_right',
  ) => {
    e.stopPropagation();
    setSelectedClipId(clip.id);
    setRightTab('inspector');
    const startX = e.clientX;
    const origStart = clip.startOnTimelineSeconds;
    const origDur = clip.durationSeconds;
    const origIn = clip.sourceInSeconds;

    const snapTargets = [
      playhead,
      ...clips
        .filter((c) => c.id !== clip.id)
        .flatMap((c) => [c.startOnTimelineSeconds, c.startOnTimelineSeconds + c.durationSeconds]),
    ];

    const snapTime = (val: number) => {
      if (!snapEnabled) return val;
      const threshold = 8 / pxPerSec;
      for (const target of snapTargets) {
        if (Math.abs(val - target) <= threshold) return target;
      }
      return val;
    };

    const onMove = (ev: MouseEvent) => {
      const dxSec = (ev.clientX - startX) / pxPerSec;
      setClips((prev) =>
        prev.map((c) => {
          if (c.id !== clip.id) return c;
          if (mode === 'move') {
            const nextStart = Math.max(0, Number(snapTime(origStart + dxSec).toFixed(2)));
            return { ...c, startOnTimelineSeconds: nextStart };
          }
          if (mode === 'trim_right') {
            const nextDur = Math.max(0.4, Number((origDur + dxSec).toFixed(2)));
            return {
              ...c,
              durationSeconds: nextDur,
              sourceOutSeconds: Number((origIn + nextDur).toFixed(2)),
            };
          }
          // trim_left
          const maxShift = origDur - 0.4;
          const shift = clamp(dxSec, -origStart, maxShift);
          const nextStart = Number((origStart + shift).toFixed(2));
          const nextDur = Number((origDur - shift).toFixed(2));
          const nextIn = Math.max(0, Number((origIn + shift).toFixed(2)));
          return {
            ...c,
            startOnTimelineSeconds: nextStart,
            durationSeconds: nextDur,
            sourceInSeconds: nextIn,
          };
        }),
      );
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      // Persist final positions
      setClips((latest) => {
        void persistTimeline(tracks, latest);
        return latest;
      });
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleRulerSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left);
    setPlayhead(Number((x / pxPerSec).toFixed(2)));
  };

  const previewAspectClass =
    project.aspectRatio === '9:16'
      ? 'aspect-[9/16] h-[360px]'
      : project.aspectRatio === '1:1'
        ? 'aspect-square h-[360px]'
        : 'aspect-video w-full max-h-[380px]';

  const rulerStep = pxPerSec >= 55 ? 5 : pxPerSec >= 30 ? 10 : 15;
  const rulerMarks: number[] = [];
  for (let t = 0; t <= totalDuration; t += rulerStep) {
    rulerMarks.push(t);
  }

  return (
    <div className="flex h-[calc(100vh-56px)] flex-col overflow-hidden bg-[#0B1020]">
      {/* Studio Workspace Top Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27334D] bg-[#11182B] px-4 py-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="font-display text-sm font-bold text-[#F4F7FF] truncate max-w-[220px]">
            {project.title}
          </h1>
          <span className="font-mono text-[11px] text-[#91A2C0] whitespace-nowrap">
            {saveState === 'saving'
              ? 'Saving...'
              : saveState === 'error'
                ? saveError || 'Save Error'
                : `Saved · v${timeline.version}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title="Undo"
            className="rounded-lg border border-[#27334D] p-1.5 text-[#91A2C0] hover:text-[#F4F7FF] disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            title="Redo"
            className="rounded-lg border border-[#27334D] p-1.5 text-[#91A2C0] hover:text-[#F4F7FF] disabled:opacity-35"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <select
            aria-label="Project aspect ratio"
            value={project.aspectRatio}
            onChange={(e) => handleAspectChange(e.target.value as AspectRatio)}
            className="rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 font-mono text-xs text-[#F4F7FF]"
          >
            <option value="16:9">16:9</option>
            <option value="9:16">9:16</option>
            <option value="1:1">1:1</option>
          </select>

          <select
            aria-label="Preview quality"
            value={previewQuality}
            onChange={(e) => setPreviewQuality(e.target.value as 'draft' | 'standard' | 'high')}
            className="rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 text-xs text-[#91A2C0]"
          >
            <option value="draft">Draft Preview</option>
            <option value="standard">Standard Preview</option>
            <option value="high">High Preview</option>
          </select>

          <button
            type="button"
            onClick={onOpenExport}
            className="rounded-xl bg-[#78A9FF] px-4 py-1.5 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF] whitespace-nowrap"
          >
            Export video
          </button>
        </div>
      </div>

      {/* Main 3-Zone Studio Canvas */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
        {/* Left Asset & Tool Drawer */}
        <aside className="flex min-h-0 flex-col border-r border-[#27334D] bg-[#11182B] lg:col-span-3">
          <div className="grid grid-cols-5 border-b border-[#27334D] text-[11px] font-medium">
            {(
              [
                ['media', 'Media'],
                ['scenes', 'Scenes'],
                ['audio', 'Audio'],
                ['graphics', 'Captions'],
                ['templates', 'GFX'],
              ] as Array<[LeftTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setLeftTab(id)}
                className={`py-2.5 text-center transition-colors ${
                  leftTab === id
                    ? 'border-b-2 border-[#78A9FF] text-[#F4F7FF]'
                    : 'text-[#91A2C0] hover:text-[#F4F7FF]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {leftTab === 'media' ? (
              <>
                <input
                  ref={quickFileRef}
                  type="file"
                  accept=".mp4,.mov,.mp3,.wav,.png,.jpg,.jpeg,.webp"
                  className="hidden"
                  onChange={(e) => {
                    void handleQuickUpload(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={uploadingQuick}
                  onClick={() => quickFileRef.current?.click()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#27334D] bg-[#0B1020] py-2.5 text-xs font-medium text-[#78A9FF] hover:border-[#78A9FF]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingQuick ? 'Uploading...' : 'Upload Footage / Media'}
                </button>
                {assets.filter((a) => a.type === 'video' || a.type === 'image').length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#91A2C0]">
                    No video or image clips uploaded to this project yet.
                  </p>
                ) : (
                  assets
                    .filter((a) => a.type === 'video' || a.type === 'image')
                    .map((asset) => (
                      <div
                        key={asset.id}
                        className="flex items-center gap-2.5 rounded-xl border border-[#27334D] bg-[#0B1020] p-2"
                      >
                        {asset.thumbnailUrl ? (
                          <img
                            src={asset.thumbnailUrl}
                            alt={asset.originalFilename}
                            referrerPolicy="no-referrer"
                            className="h-11 w-16 shrink-0 rounded-lg object-cover"
                          />
                        ) : (
                          <div className="flex h-11 w-16 shrink-0 items-center justify-center rounded-lg bg-[#151F35]">
                            <Film className="h-4 w-4 text-[#78A9FF]" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-[#F4F7FF]">
                            {asset.originalFilename}
                          </div>
                          <div className="font-mono text-[10px] tabular-nums text-[#91A2C0]">
                            {formatTimecode(asset.durationSeconds)} · {asset.width}×{asset.height}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleAddAssetClip(asset)}
                          aria-label={`Add ${asset.originalFilename} to timeline`}
                          className="rounded-lg bg-[#151F35] p-1.5 text-[#78A9FF] hover:bg-[#1E2B48]"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                )}
              </>
            ) : null}

            {leftTab === 'scenes' ? (
              latestAnalysis ? (
                latestAnalysis.scenes.map((sc, idx) => (
                  <div
                    key={sc.id}
                    className="rounded-xl border border-[#27334D] bg-[#0B1020] p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between font-mono text-[10px] text-[#78A9FF]">
                      <span>
                        Scene {String(idx + 1).padStart(2, '0')} · {formatTimecode(sc.startSeconds)}–
                        {formatTimecode(sc.endSeconds)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const srcAsset = assetById.get(latestAnalysis.assetId);
                          const videoTrk = findTrack('video');
                          if (!srcAsset || !videoTrk) return;
                          const dur = Math.max(0.5, sc.endSeconds - sc.startSeconds);
                          commitChange(tracks, [
                            ...clips,
                            {
                              id: makeLocalId('clp'),
                              projectId: project.id,
                              trackId: videoTrk.id,
                              assetId: srcAsset.id,
                              label: sc.summary.slice(0, 32),
                              startOnTimelineSeconds: Number(playhead.toFixed(2)),
                              sourceInSeconds: sc.startSeconds,
                              sourceOutSeconds: sc.endSeconds,
                              durationSeconds: dur,
                              properties: {
                                volume: 1,
                                fadeInSeconds: 0.1,
                                fadeOutSeconds: 0.1,
                                transition: 'cut',
                                opacity: 1,
                              },
                            },
                          ]);
                        }}
                        className="text-[#47C6A5] hover:underline"
                      >
                        + Insert
                      </button>
                    </div>
                    <div className="mt-1 text-[#F4F7FF] line-clamp-2">{sc.summary}</div>
                  </div>
                ))
              ) : (
                <div className="py-6 text-center text-xs text-[#91A2C0]">
                  No scene analysis yet. Run Analyze Footage on the Storyboard page.
                </div>
              )
            ) : null}

            {leftTab === 'audio' ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-[#27334D] bg-[#0B1020] p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#78A9FF]">
                    <Mic className="h-3.5 w-3.5" /> Quick Gemini Voiceover
                  </div>
                  <textarea
                    rows={2}
                    value={ttsText}
                    onChange={(e) => setTtsText(e.target.value)}
                    placeholder="Type narration line to synthesize & insert..."
                    className="w-full rounded-lg border border-[#27334D] bg-[#11182B] p-2 text-xs text-[#F4F7FF]"
                  />
                  <div className="flex items-center gap-2">
                    <select
                      value={ttsVoice}
                      onChange={(e) => setTtsVoice(e.target.value as TtsVoiceName)}
                      className="flex-1 rounded-lg border border-[#27334D] bg-[#11182B] px-2 py-1.5 text-xs text-[#F4F7FF]"
                    >
                      {TTS_VOICES.map((v) => (
                        <option key={v.name} value={v.name}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={ttsGenerating || !ttsText.trim()}
                      onClick={handleQuickTts}
                      className="rounded-lg bg-[#47C6A5] px-3 py-1.5 text-xs font-semibold text-[#0B1020] disabled:opacity-40"
                    >
                      {ttsGenerating ? 'Generating...' : 'Synthesize'}
                    </button>
                  </div>
                </div>

                {assets
                  .filter((a) => a.type === 'audio' || a.type === 'narration')
                  .map((asset) => (
                    <div
                      key={asset.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#27334D] bg-[#0B1020] p-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#F4F7FF]">
                          {asset.originalFilename}
                        </div>
                        <div className="font-mono text-[10px] text-[#91A2C0]">
                          {asset.type} · {formatTimecode(asset.durationSeconds)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddAssetClip(asset)}
                        className="rounded-lg bg-[#151F35] p-1.5 text-[#47C6A5] hover:bg-[#1E2B48]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
              </div>
            ) : null}

            {leftTab === 'graphics' ? (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={handleAddCaptionAtPlayhead}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#151F35] py-2.5 text-xs font-medium text-[#F2BE68] hover:bg-[#1E2B48]"
                >
                  <Captions className="h-4 w-4" />
                  Add Caption at Playhead
                </button>
                <p className="text-xs text-[#91A2C0]">
                  Captions appear in the timeline and burn cleanly onto exported MP4 frames.
                </p>
              </div>
            ) : null}

            {leftTab === 'templates' ? (
              <div className="space-y-2">
                {MOTION_TEMPLATES.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#27334D] bg-[#0B1020] p-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-[#F4F7FF]">{tpl.name}</div>
                      <div className="font-mono text-[10px] text-[#91A2C0]">
                        {tpl.category} · {tpl.defaultDurationSeconds}s
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAddTemplateClip(tpl)}
                      className="rounded-lg bg-[#151F35] p-1.5 text-[#78A9FF] hover:bg-[#1E2B48]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </aside>

        {/* Center Preview Canvas + Transport */}
        <main className="flex min-h-0 flex-col justify-between bg-[#0B1020] p-4 lg:col-span-6">
          <div className="flex flex-1 items-center justify-center overflow-hidden">
            {(() => {
              const props = activeVisualClip?.properties;
              const gradePreset =
                COLOR_GRADE_PRESETS[props?.colorGrade || 'natural'] ?? COLOR_GRADE_PRESETS.natural;
              const contrastVal = props?.contrast ?? gradePreset.contrast;
              const satVal = props?.saturation ?? gradePreset.saturation;
              const brightVal = 1 + (props?.brightness ?? gradePreset.brightness);
              const extraEffects =
                props?.colorGrade === 'noir_bw'
                  ? 'grayscale(1)'
                  : props?.colorGrade === 'golden_hour'
                    ? 'sepia(0.18)'
                    : props?.colorGrade === 'cinema_teal_amber'
                      ? 'hue-rotate(-4deg)'
                      : '';
              const liveCssFilter = `${extraEffects} contrast(${contrastVal}) saturate(${satVal}) brightness(${brightVal})`.trim();
              const fitMode = props?.fitMode || 'contain';
              const clipProgress = activeVisualClip
                ? clamp(
                    (playhead - activeVisualClip.startOnTimelineSeconds) /
                      Math.max(0.1, activeVisualClip.durationSeconds),
                    0,
                    1,
                  )
                : 0;
              const pushScale = fitMode === 'slow_push' ? 1 + clipProgress * 0.1 : 1;
              const ci = props?.cropInsets;
              const cropScaleX = ci ? 1 / Math.max(0.2, 1 - (ci.left || 0) - (ci.right || 0)) : 1;
              const cropScaleY = ci ? 1 / Math.max(0.2, 1 - (ci.top || 0) - (ci.bottom || 0)) : 1;
              const cropScale = Math.max(cropScaleX, cropScaleY);
              const combinedScale = pushScale * cropScale;
              const cropClipPath = ci
                ? `inset(${((ci.top || 0) * 100).toFixed(1)}% ${((ci.right || 0) * 100).toFixed(1)}% ${((ci.bottom || 0) * 100).toFixed(1)}% ${((ci.left || 0) * 100).toFixed(1)}%)`
                : undefined;
              const objectFitCls =
                fitMode === 'cover' || fitMode === 'slow_push' ? 'object-cover' : 'object-contain';

              return (
                <div
                  className={`relative mx-auto overflow-hidden rounded-2xl border border-[#27334D] bg-[#0D1426] shadow-2xl ${previewAspectClass}`}
                >
                  {/* Underlying Media Layer */}
                  {activeVisualAsset?.type === 'video' ? (
                    <video
                      ref={videoElRef}
                      src={activeVisualAsset.streamUrl}
                      playsInline
                      className={`h-full w-full bg-black ${objectFitCls}`}
                      style={{
                        filter: liveCssFilter,
                        clipPath: cropClipPath,
                        transform: `scale(${combinedScale.toFixed(4)})`,
                      }}
                    />
                  ) : activeVisualAsset?.type === 'image' ? (
                    <img
                      src={activeVisualAsset.streamUrl}
                      alt={activeVisualAsset.originalFilename}
                      referrerPolicy="no-referrer"
                      className={`h-full w-full bg-black ${objectFitCls}`}
                      style={{
                        filter: liveCssFilter,
                        clipPath: cropClipPath,
                        transform: `scale(${combinedScale.toFixed(4)})`,
                      }}
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#0B1020] via-[#13223D] to-[#0B1020]">
                      {activeGraphicsClips.length === 0 ? (
                        <div className="text-center">
                          <Layers className="mx-auto h-8 w-8 text-[#27334D]" />
                          <div className="mt-2 text-xs text-[#91A2C0]">
                            {clips.length === 0
                              ? 'Add footage or motion graphics to preview'
                              : 'No visual clip at current playhead'}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  )}

                  {/* Cinematic Vignette Overlay */}
                  {props?.vignette ? (
                    <div
                      className="pointer-events-none absolute inset-0"
                      style={{
                        background:
                          'radial-gradient(circle, rgba(0,0,0,0) 52%, rgba(0,0,0,0.68) 100%)',
                      }}
                    />
                  ) : null}

                  {/* 2.39:1 Anamorphic Cinema Letterbox Bars */}
                  {props?.letterbox ? (
                    <>
                      <div className="pointer-events-none absolute inset-x-0 top-0 h-[11.5%] bg-black" />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[11.5%] bg-black" />
                    </>
                  ) : null}

                  {/* Active Motion Graphics Layers */}
                  {activeGraphicsClips.map((gfx) =>
                    gfx.properties.templateId && gfx.properties.templateParams ? (
                      <MotionGraphicPreview
                        key={gfx.id}
                        templateId={gfx.properties.templateId}
                        params={gfx.properties.templateParams}
                        aspectRatio={project.aspectRatio}
                        compact
                      />
                    ) : null,
                  )}

                  {/* Active Caption Layer */}
                  {activeCaptionClip?.properties.subtitleText ? (
                    <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center px-6">
                      <div className="rounded-xl border border-[#27334D] bg-[#0B1020]/90 px-4 py-2 text-center text-sm font-medium text-[#F4F7FF]">
                        {activeCaptionClip.properties.subtitleText}
                      </div>
                    </div>
                  ) : null}

                  {/* Preview Header Overlay */}
                  <div className="pointer-events-none absolute left-4 top-3 flex items-center gap-2 font-mono text-[11px] tracking-wide text-[#F4F7FF]/90">
                    <span>PREVIEW</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[200px]">
                      {activeVisualClip?.label || activeGraphicsClips[0]?.label || 'TIMELINE'}
                    </span>
                    {props?.speed && Math.abs(props.speed - 1) >= 0.01 ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#78A9FF]">{props.speed}x</span>
                      </>
                    ) : null}
                  </div>

                  {/* Hidden synchronized multi-track audio players */}
                  {activeNarrationClip?.assetId && assetById.get(activeNarrationClip.assetId) ? (
                    <audio
                      ref={narrationElRef}
                      src={assetById.get(activeNarrationClip.assetId)!.streamUrl}
                    />
                  ) : null}
                  {activeMusicClip?.assetId && assetById.get(activeMusicClip.assetId) ? (
                    <audio
                      ref={musicElRef}
                      src={assetById.get(activeMusicClip.assetId)!.streamUrl}
                    />
                  ) : null}
                  {activeSfxClip?.assetId && assetById.get(activeSfxClip.assetId) ? (
                    <audio
                      ref={sfxElRef}
                      src={assetById.get(activeSfxClip.assetId)!.streamUrl}
                    />
                  ) : null}
                </div>
              );
            })()}
          </div>

          {/* Transport Bar */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#27334D] bg-[#11182B] px-4 py-2">
            <div className="font-mono text-xs tabular-nums text-[#F4F7FF]">
              {formatTimecode(playhead, true)}{' '}
              <span className="text-[#91A2C0]">/ {formatTimecode(actualContentDuration, true)}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setPlayhead(0);
                }}
                aria-label="Skip to start"
                className="rounded-lg p-1.5 text-[#91A2C0] hover:bg-[#151F35] hover:text-[#F4F7FF]"
              >
                <SkipBack className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setPlayhead((p) => Math.max(0, Number((p - 1 / 30).toFixed(3))))}
                aria-label="Previous frame"
                className="rounded-lg p-1.5 text-[#91A2C0] hover:bg-[#151F35] hover:text-[#F4F7FF]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                aria-label={playing ? 'Pause' : 'Play'}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F4F7FF] text-[#0B1020] hover:bg-white"
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() =>
                  setPlayhead((p) => Math.min(totalDuration, Number((p + 1 / 30).toFixed(3))))
                }
                aria-label="Next frame"
                className="rounded-lg p-1.5 text-[#91A2C0] hover:bg-[#151F35] hover:text-[#F4F7FF]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setPlayhead(actualContentDuration);
                }}
                aria-label="Skip to end"
                className="rounded-lg p-1.5 text-[#91A2C0] hover:bg-[#151F35] hover:text-[#F4F7FF]"
              >
                <SkipForward className="h-4 w-4" />
              </button>
            </div>

            <div className="font-mono text-[11px] tabular-nums text-[#91A2C0]">
              {clips.length} clips
            </div>
          </div>
        </main>

        {/* Right Contextual Storyboard / Inspector */}
        <aside className="flex min-h-0 flex-col border-l border-[#27334D] bg-[#11182B] lg:col-span-3">
          <div className="grid grid-cols-2 border-b border-[#27334D] text-xs font-medium">
            <button
              type="button"
              onClick={() => setRightTab('storyboard')}
              className={`py-2.5 text-center ${
                rightTab === 'storyboard'
                  ? 'border-b-2 border-[#78A9FF] text-[#F4F7FF]'
                  : 'text-[#91A2C0] hover:text-[#F4F7FF]'
              }`}
            >
              AI Storyboard
            </button>
            <button
              type="button"
              onClick={() => setRightTab('inspector')}
              className={`py-2.5 text-center ${
                rightTab === 'inspector'
                  ? 'border-b-2 border-[#78A9FF] text-[#F4F7FF]'
                  : 'text-[#91A2C0] hover:text-[#F4F7FF]'
              }`}
            >
              Inspector
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
            {rightTab === 'storyboard' ? (
              activeStoryboard && activeStoryboard.items.length > 0 ? (
                activeStoryboard.items.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setPlayhead(item.startSeconds)}
                    className="flex w-full items-start gap-3 rounded-xl border border-[#27334D] bg-[#151F35]/70 p-3 text-left hover:border-[#78A9FF]/50 transition-colors"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0B1020] font-mono text-xs font-bold text-[#78A9FF]">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-[#F4F7FF]">
                        {item.summary}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#91A2C0]">
                        {formatTimecode(item.startSeconds)} – {formatTimecode(item.endSeconds)}
                      </div>
                    </div>
                  </button>
                ))
              ) : (
                <div className="rounded-xl border border-[#27334D] bg-[#0B1020] p-4 text-center text-xs text-[#91A2C0]">
                  <Sparkles className="mx-auto mb-2 h-5 w-5 text-[#78A9FF]" />
                  No storyboard scenes yet.
                  <button
                    type="button"
                    onClick={onOpenStoryboardPage}
                    className="mt-3 block w-full rounded-lg bg-[#151F35] py-2 font-medium text-[#78A9FF] hover:bg-[#1E2B48]"
                  >
                    Open Storyboard Director
                  </button>
                </div>
              )
            ) : selectedClip ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-[#27334D] pb-2">
                  <span className="font-semibold text-[#F4F7FF]">Selected Clip</span>
                  <button
                    type="button"
                    onClick={handleDeleteSelected}
                    className="inline-flex items-center gap-1 text-[#F07878] hover:underline"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                </div>

                <div>
                  <label className="block text-[#91A2C0]">Label</label>
                  <input
                    type="text"
                    value={selectedClip.label}
                    onChange={(e) =>
                      handleUpdateSelected((c) => ({ ...c, label: e.target.value }))
                    }
                    className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 text-[#F4F7FF]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[#91A2C0]">Start (s)</label>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      value={selectedClip.startOnTimelineSeconds}
                      onChange={(e) =>
                        handleUpdateSelected((c) => ({
                          ...c,
                          startOnTimelineSeconds: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 font-mono tabular-nums text-[#F4F7FF]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#91A2C0]">Duration (s)</label>
                    <input
                      type="number"
                      step={0.1}
                      min={0.4}
                      value={selectedClip.durationSeconds}
                      onChange={(e) =>
                        handleUpdateSelected((c) => ({
                          ...c,
                          durationSeconds: Math.max(0.4, Number(e.target.value) || 1),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 font-mono tabular-nums text-[#F4F7FF]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[#91A2C0]">
                    Volume ({Math.round((selectedClip.properties?.volume ?? 1) * 100)}%)
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={selectedClip.properties?.volume ?? 1}
                    onChange={(e) =>
                      handleUpdateSelected((c) => ({
                        ...c,
                        properties: { ...c.properties, volume: Number(e.target.value) },
                      }))
                    }
                    className="mt-1 w-full accent-[#78A9FF]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[#91A2C0]">Fade In (s)</label>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      max={5}
                      value={selectedClip.properties?.fadeInSeconds ?? 0}
                      onChange={(e) =>
                        handleUpdateSelected((c) => ({
                          ...c,
                          properties: {
                            ...c.properties,
                            fadeInSeconds: Math.max(0, Number(e.target.value) || 0),
                          },
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 font-mono tabular-nums text-[#F4F7FF]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#91A2C0]">Fade Out (s)</label>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      max={5}
                      value={selectedClip.properties?.fadeOutSeconds ?? 0}
                      onChange={(e) =>
                        handleUpdateSelected((c) => ({
                          ...c,
                          properties: {
                            ...c.properties,
                            fadeOutSeconds: Math.max(0, Number(e.target.value) || 0),
                          },
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 font-mono tabular-nums text-[#F4F7FF]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[#91A2C0]">Transition</label>
                  <select
                    value={selectedClip.properties?.transition ?? 'cut'}
                    onChange={(e) =>
                      handleUpdateSelected((c) => ({
                        ...c,
                        properties: {
                          ...c.properties,
                          transition: e.target.value as TransitionType,
                        },
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 text-[#F4F7FF]"
                  >
                    <option value="cut">Hard Cut</option>
                    <option value="crossfade">Crossfade</option>
                    <option value="dip_black">Dip to Black</option>
                    <option value="slide_left">Slide Left</option>
                  </select>
                </div>

                {(() => {
                  const selTrackType = trackById.get(selectedClip.trackId)?.type;
                  if (selTrackType === 'music') {
                    return (
                      <label className="flex items-center justify-between rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-2 cursor-pointer">
                        <span className="text-[#F4F7FF]">Auto-Duck Under Voice</span>
                        <input
                          type="checkbox"
                          checked={selectedClip.properties?.duckMusic !== false}
                          onChange={(e) =>
                            handleUpdateSelected((c) => ({
                              ...c,
                              properties: { ...c.properties, duckMusic: e.target.checked },
                            }))
                          }
                          className="h-3.5 w-3.5 accent-[#78A9FF]"
                        />
                      </label>
                    );
                  }
                  if (selTrackType !== 'video' && selTrackType !== 'overlay') return null;

                  const curSpeed = selectedClip.properties?.speed ?? 1;
                  const curGrade = selectedClip.properties?.colorGrade ?? 'natural';
                  const gradeDefaults = COLOR_GRADE_PRESETS[curGrade] ?? COLOR_GRADE_PRESETS.natural;

                  return (
                    <div className="space-y-3 border-t border-[#27334D] pt-3">
                      <div className="font-semibold text-[#78A9FF]">Cinematic &amp; Slow-Motion</div>

                      <div>
                        <div className="flex items-center justify-between text-[#91A2C0]">
                          <span>Speed</span>
                          <span className="font-mono tabular-nums text-[#F4F7FF]">
                            {curSpeed.toFixed(2)}x
                          </span>
                        </div>
                        <div className="mt-1.5 grid grid-cols-6 gap-1">
                          {SPEED_PRESETS.map((sp) => (
                            <button
                              key={sp.value}
                              type="button"
                              onClick={() => handleSetClipSpeed(selectedClip.id, sp.value)}
                              className={`rounded-md border py-1 font-mono text-[10px] transition-colors ${
                                Math.abs(curSpeed - sp.value) < 0.03
                                  ? 'border-[#78A9FF] bg-[#78A9FF]/20 text-[#F4F7FF]'
                                  : 'border-[#27334D] bg-[#0B1020] text-[#91A2C0] hover:text-[#F4F7FF]'
                              }`}
                            >
                              {sp.value}x
                            </button>
                          ))}
                        </div>
                        <input
                          type="range"
                          min={0.25}
                          max={2.0}
                          step={0.05}
                          value={curSpeed}
                          onChange={(e) =>
                            handleSetClipSpeed(selectedClip.id, Number(e.target.value))
                          }
                          className="mt-1.5 w-full accent-[#78A9FF]"
                        />
                        {curSpeed < 0.95 ? (
                          <label className="mt-1 flex items-center justify-between text-[11px] text-[#91A2C0] cursor-pointer">
                            <span>Smooth Slow-Mo Blend</span>
                            <input
                              type="checkbox"
                              checked={Boolean(selectedClip.properties?.smoothSlowMo)}
                              onChange={(e) =>
                                handleUpdateSelected((c) => ({
                                  ...c,
                                  properties: { ...c.properties, smoothSlowMo: e.target.checked },
                                }))
                              }
                              className="h-3.5 w-3.5 accent-[#78A9FF]"
                            />
                          </label>
                        ) : null}
                      </div>

                      <div>
                        <label className="block text-[#91A2C0]">Framing &amp; Motion</label>
                        <select
                          value={selectedClip.properties?.fitMode ?? 'contain'}
                          onChange={(e) =>
                            handleUpdateSelected((c) => ({
                              ...c,
                              properties: {
                                ...c.properties,
                                fitMode: e.target.value as FitMode,
                              },
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 text-[#F4F7FF]"
                        >
                          <option value="contain">Fit Frame (Letterbox Safe)</option>
                          <option value="cover">Fill &amp; Crop Frame</option>
                          <option value="slow_push">Cinematic Slow Push</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[#91A2C0]">Color Grade Preset</label>
                        <select
                          value={curGrade}
                          onChange={(e) => {
                            const nextId = e.target.value as ColorGradePreset;
                            const p = COLOR_GRADE_PRESETS[nextId];
                            handleUpdateSelected((c) => ({
                              ...c,
                              properties: {
                                ...c.properties,
                                colorGrade: nextId,
                                contrast: p.contrast,
                                saturation: p.saturation,
                                brightness: p.brightness,
                              },
                            }));
                          }}
                          className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 text-[#F4F7FF]"
                        >
                          {Object.values(COLOR_GRADE_PRESETS).map((cg) => (
                            <option key={cg.id} value={cg.id}>
                              {cg.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[#91A2C0]">
                            Contrast ({(selectedClip.properties?.contrast ?? gradeDefaults.contrast).toFixed(2)})
                          </label>
                          <input
                            type="range"
                            min={0.6}
                            max={1.7}
                            step={0.02}
                            value={selectedClip.properties?.contrast ?? gradeDefaults.contrast}
                            onChange={(e) =>
                              handleUpdateSelected((c) => ({
                                ...c,
                                properties: { ...c.properties, contrast: Number(e.target.value) },
                              }))
                            }
                            className="mt-1 w-full accent-[#78A9FF]"
                          />
                        </div>
                        <div>
                          <label className="block text-[#91A2C0]">
                            Saturation ({(selectedClip.properties?.saturation ?? gradeDefaults.saturation).toFixed(2)})
                          </label>
                          <input
                            type="range"
                            min={0}
                            max={1.8}
                            step={0.02}
                            value={selectedClip.properties?.saturation ?? gradeDefaults.saturation}
                            onChange={(e) =>
                              handleUpdateSelected((c) => ({
                                ...c,
                                properties: { ...c.properties, saturation: Number(e.target.value) },
                              }))
                            }
                            className="mt-1 w-full accent-[#78A9FF]"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-1.5 text-[#91A2C0] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedClip.properties?.vignette)}
                            onChange={(e) =>
                              handleUpdateSelected((c) => ({
                                ...c,
                                properties: { ...c.properties, vignette: e.target.checked },
                              }))
                            }
                            className="h-3.5 w-3.5 accent-[#78A9FF]"
                          />
                          Vignette
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-[#91A2C0] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedClip.properties?.letterbox)}
                            onChange={(e) =>
                              handleUpdateSelected((c) => ({
                                ...c,
                                properties: { ...c.properties, letterbox: e.target.checked },
                              }))
                            }
                            className="h-3.5 w-3.5 accent-[#78A9FF]"
                          />
                          2.39:1 Cinema Bars
                        </label>
                      </div>

                      <div className="space-y-1.5 rounded-lg border border-[#27334D] bg-[#0B1020] p-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-[#91A2C0]">
                            Border Crop (Screen Rec)
                          </span>
                          <div className="flex items-center gap-1.5">
                            {selectedClip.assetId ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!selectedClip.assetId) return;
                                  try {
                                    const res = await api.detectAssetCrop(
                                      project.id,
                                      selectedClip.assetId,
                                    );
                                    handleUpdateSelected((c) => ({
                                      ...c,
                                      properties: {
                                        ...c.properties,
                                        cropInsets: res.cropInsets,
                                      },
                                    }));
                                  } catch {
                                    // ignore
                                  }
                                }}
                                className="rounded border border-[#78A9FF]/50 px-1.5 py-0.5 text-[10px] text-[#78A9FF] hover:bg-[#151F35]"
                              >
                                Auto-Clean
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateSelected((c) => ({
                                  ...c,
                                  properties: {
                                    ...c.properties,
                                    cropInsets: { top: 0, right: 0, bottom: 0, left: 0 },
                                  },
                                }))
                              }
                              className="rounded border border-[#27334D] px-1.5 py-0.5 text-[10px] text-[#91A2C0] hover:text-[#F4F7FF]"
                            >
                              Reset
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-4 gap-1 font-mono text-[10px]">
                          {(['left', 'right', 'top', 'bottom'] as const).map((side) => (
                            <label key={side} className="block text-[#91A2C0]">
                              {side[0].toUpperCase()}%
                              <input
                                type="number"
                                min={0}
                                max={35}
                                step={1}
                                value={Math.round(
                                  ((selectedClip.properties?.cropInsets?.[side] ?? 0) * 100),
                                )}
                                onChange={(e) => {
                                  const v = clamp(Number(e.target.value) || 0, 0, 35) / 100;
                                  handleUpdateSelected((c) => ({
                                    ...c,
                                    properties: {
                                      ...c.properties,
                                      cropInsets: {
                                        top: c.properties?.cropInsets?.top ?? 0,
                                        right: c.properties?.cropInsets?.right ?? 0,
                                        bottom: c.properties?.cropInsets?.bottom ?? 0,
                                        left: c.properties?.cropInsets?.left ?? 0,
                                        [side]: v,
                                      },
                                    },
                                  }));
                                }}
                                className="mt-0.5 w-full rounded border border-[#27334D] bg-[#11182B] px-1 py-0.5 text-[#F4F7FF]"
                              />
                            </label>
                          ))}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleApplyGradeToAllVideoClips(selectedClip)}
                        className="w-full rounded-lg border border-[#27334D] bg-[#151F35] py-1.5 text-[11px] font-medium text-[#F4F7FF] hover:bg-[#1E2B48]"
                      >
                        Apply Grade &amp; Bars to All Video Clips
                      </button>
                    </div>
                  );
                })()}

                {selectedClip.properties?.subtitleText !== undefined ? (
                  <div>
                    <label className="block text-[#91A2C0]">Caption Text</label>
                    <textarea
                      rows={3}
                      value={selectedClip.properties.subtitleText}
                      onChange={(e) =>
                        handleUpdateSelected((c) => ({
                          ...c,
                          label: e.target.value.slice(0, 32) || 'Caption',
                          properties: { ...c.properties, subtitleText: e.target.value },
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] p-2 text-[#F4F7FF]"
                    />
                  </div>
                ) : null}

                {selectedClip.properties?.templateParams ? (
                  <div className="space-y-2 border-t border-[#27334D] pt-3">
                    <div className="font-semibold text-[#78A9FF]">Motion Graphic Parameters</div>
                    <div>
                      <label className="block text-[#91A2C0]">Kicker</label>
                      <input
                        type="text"
                        value={selectedClip.properties.templateParams.kicker}
                        onChange={(e) =>
                          handleUpdateSelected((c) => ({
                            ...c,
                            properties: {
                              ...c.properties,
                              templateParams: {
                                ...c.properties.templateParams!,
                                kicker: e.target.value,
                              },
                            },
                          }))
                        }
                        className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 text-[#F4F7FF]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#91A2C0]">Title</label>
                      <input
                        type="text"
                        value={selectedClip.properties.templateParams.title}
                        onChange={(e) =>
                          handleUpdateSelected((c) => ({
                            ...c,
                            properties: {
                              ...c.properties,
                              templateParams: {
                                ...c.properties.templateParams!,
                                title: e.target.value,
                              },
                            },
                          }))
                        }
                        className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 text-[#F4F7FF]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#91A2C0]">Subtitle</label>
                      <input
                        type="text"
                        value={selectedClip.properties.templateParams.subtitle}
                        onChange={(e) =>
                          handleUpdateSelected((c) => ({
                            ...c,
                            properties: {
                              ...c.properties,
                              templateParams: {
                                ...c.properties.templateParams!,
                                subtitle: e.target.value,
                              },
                            },
                          }))
                        }
                        className="mt-1 w-full rounded-lg border border-[#27334D] bg-[#0B1020] px-2.5 py-1.5 text-[#F4F7FF]"
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-[#91A2C0]">
                Select any clip on the timeline to inspect and edit its properties.
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Bottom Multi-Track Timeline */}
      <section className="flex h-64 shrink-0 flex-col border-t border-[#27334D] bg-[#11182B]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27334D] px-4 py-1.5 text-xs">
          <div className="flex items-center gap-3">
            <span className="font-display font-semibold tracking-wide text-[#F4F7FF]">
              TIMELINE
            </span>
            <button
              type="button"
              onClick={handleSplitSelected}
              disabled={!selectedClip}
              className="inline-flex items-center gap-1 rounded-lg border border-[#27334D] px-2.5 py-1 text-[11px] text-[#91A2C0] hover:text-[#F4F7FF] disabled:opacity-35"
            >
              <Scissors className="h-3 w-3" /> Split at Playhead
            </button>
            <button
              type="button"
              onClick={() => selectedClip && handleSetClipSpeed(selectedClip.id, 0.5)}
              disabled={
                !selectedClip ||
                (trackById.get(selectedClip.trackId)?.type !== 'video' &&
                  trackById.get(selectedClip.trackId)?.type !== 'overlay')
              }
              className="rounded-lg border border-[#27334D] px-2.5 py-1 font-mono text-[11px] text-[#78A9FF] hover:bg-[#151F35] disabled:opacity-35"
            >
              0.5x Slow-Mo
            </button>
            <button
              type="button"
              onClick={() => setSnapEnabled((s) => !s)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                snapEnabled
                  ? 'border-[#78A9FF]/60 bg-[#78A9FF]/15 text-[#78A9FF]'
                  : 'border-[#27334D] text-[#91A2C0]'
              }`}
            >
              Snap {snapEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[#91A2C0]">
            <span>Zoom</span>
            <input
              type="range"
              min={20}
              max={100}
              value={pxPerSec}
              onChange={(e) => setPxPerSec(Number(e.target.value))}
              className="w-24 accent-[#78A9FF]"
            />
          </div>
        </div>

        <div className="relative flex flex-1 overflow-auto">
          {/* Sticky Track Headers */}
          <div className="sticky left-0 z-20 w-40 shrink-0 border-r border-[#27334D] bg-[#11182B]">
            <div className="h-7 border-b border-[#27334D] bg-[#0B1020]/60 px-3 text-[10px] font-mono leading-7 text-[#91A2C0]">
              TRACKS
            </div>
            {tracks.map((track) => (
              <div
                key={track.id}
                className="flex h-8 items-center justify-between border-b border-[#27334D]/60 px-2.5 text-[11px]"
              >
                <span className="truncate font-medium text-[#F4F7FF]">{track.name}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleToggleTrackFlag(track.id, 'muted')}
                    title={track.muted ? 'Unmute track' : 'Mute track'}
                    className={`rounded p-0.5 ${
                      track.muted ? 'text-[#F07878]' : 'text-[#91A2C0] hover:text-[#F4F7FF]'
                    }`}
                  >
                    {track.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleTrackFlag(track.id, 'visible')}
                    title={track.visible ? 'Hide track' : 'Show track'}
                    className={`rounded p-0.5 ${
                      !track.visible ? 'text-[#F2BE68]' : 'text-[#91A2C0] hover:text-[#F4F7FF]'
                    }`}
                  >
                    {track.visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Scrollable Tracks & Ruler */}
          <div
            className="relative flex-1"
            style={{ minWidth: `${Math.max(760, totalDuration * pxPerSec + 120)}px` }}
          >
            {/* Time Ruler */}
            <div
              onClick={handleRulerSeek}
              className="relative h-7 cursor-pointer border-b border-[#27334D] bg-[#0B1020]/60"
            >
              {rulerMarks.map((sec) => (
                <div
                  key={sec}
                  className="absolute top-0 bottom-0 border-l border-[#27334D] pl-1 font-mono text-[10px] leading-7 tabular-nums text-[#91A2C0]"
                  style={{ left: `${sec * pxPerSec}px` }}
                >
                  {sec}s
                </div>
              ))}
            </div>

            {/* Track Lanes */}
            {tracks.map((track) => {
              const laneClips = clips.filter((c) => c.trackId === track.id);
              return (
                <div
                  key={track.id}
                  onClick={handleRulerSeek}
                  className={`relative h-8 border-b border-[#27334D]/60 ${
                    track.visible ? 'bg-[#0B1020]/25' : 'bg-[#0B1020]/70 opacity-45'
                  }`}
                >
                  {laneClips.map((clip) => {
                    const leftPx = clip.startOnTimelineSeconds * pxPerSec;
                    const widthPx = Math.max(24, clip.durationSeconds * pxPerSec);
                    const isSelected = clip.id === selectedClipId;
                    const colorCls = TRACK_COLORS[track.type] || 'bg-[#4C6D9E] border-[#78A9FF]';

                    return (
                      <div
                        key={clip.id}
                        onMouseDown={(e) => startClipDrag(e, clip, 'move')}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedClipId(clip.id);
                          setRightTab('inspector');
                        }}
                        className={`group absolute top-1 bottom-1 flex cursor-grab items-center overflow-hidden rounded-md border px-2 text-[11px] font-medium text-[#F4F7FF] select-none ${colorCls} ${
                          isSelected ? 'ring-2 ring-[#F4F7FF]' : ''
                        }`}
                        style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                      >
                        <div
                          onMouseDown={(e) => startClipDrag(e, clip, 'trim_left')}
                          className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/15 opacity-0 group-hover:opacity-100"
                        />
                        <span className="truncate">
                          {clip.label}
                          {clip.properties?.speed && Math.abs(clip.properties.speed - 1) >= 0.02
                            ? ` · ${clip.properties.speed}x`
                            : ''}
                        </span>
                        <div
                          onMouseDown={(e) => startClipDrag(e, clip, 'trim_right')}
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/15 opacity-0 group-hover:opacity-100"
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* Playhead Needle */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-30 w-0.5 bg-[#F2BE68]"
              style={{ left: `${playhead * pxPerSec}px` }}
            >
              <div className=" -ml-1.5 h-3 w-3 rounded-full bg-[#F2BE68]" />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
