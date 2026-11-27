export type StudioPage =
  | 'dashboard'
  | 'projects'
  | 'media'
  | 'studio'
  | 'storyboard'
  | 'fightedit'
  | 'templates'
  | 'queue'
  | 'exports'
  | 'settings';

export type ProjectStatus = 'draft' | 'analyzing' | 'editing' | 'rendering' | 'exported';

export type TargetPlatform = 'youtube' | 'vertical_short' | 'square_social' | 'custom';

export type AspectRatio = '16:9' | '9:16' | '1:1';

export type MediaType = 'video' | 'audio' | 'image' | 'narration' | 'export';

export type ProcessingStatus = 'uploading' | 'processing' | 'ready' | 'failed';

export type TransitionType =
  | 'cut'
  | 'crossfade'
  | 'dip_black'
  | 'slide_left'
  | 'zoom_blur'
  | 'flash_black'
  | 'whip';

export type ColorGradePreset =
  | 'natural'
  | 'cinema_teal_amber'
  | 'fight_night_grit'
  | 'noir_bw'
  | 'golden_hour'
  | 'vivid_broadcast'
  | 'mma_cinematic';

export type FitMode = 'contain' | 'cover' | 'slow_push';

export type TrackType =
  | 'video'
  | 'overlay'
  | 'narration'
  | 'music'
  | 'sfx'
  | 'captions'
  | 'graphics';

export type MotionTemplateId =
  | 'opening_title'
  | 'chapter_intro'
  | 'lower_third'
  | 'quote_card'
  | 'stats_card'
  | 'timeline_graphic'
  | 'split_screen'
  | 'subtitle_style'
  | 'cinematic_caption'
  | 'watermark'
  | 'end_card'
  | 'credits';

export type RenderJobStatus =
  | 'queued'
  | 'validating'
  | 'preparing_assets'
  | 'rendering'
  | 'mixing_audio'
  | 'encoding'
  | 'verifying'
  | 'uploading'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type ExportPresetId = 'youtube_hd' | 'vertical_social' | 'square_social' | 'uhd_master';

export interface User {
  id: string;
  email: string;
  displayName: string;
  defaultVoice: TtsVoiceName;
  createdAt: string;
}

export interface UserQuotas {
  maxUploadBytes: number;
  maxStorageBytes: number;
  maxProjectDurationSeconds: number;
  maxConcurrentRenders: number;
}

export interface UsageStats {
  storageBytes: number;
  totalSourceDurationSeconds: number;
  aiRequestCount: number;
  ttsGeneratedSeconds: number;
  renderComputeSeconds: number;
  failedRenderCount: number;
  retriedRenderCount: number;
}

export interface Project {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  status: ProjectStatus;
  targetPlatform: TargetPlatform;
  aspectRatio: AspectRatio;
  targetDurationSeconds: number;
  language: string;
  creativeBrief: string;
  coverAssetId: string | null;
  timelineVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface MediaAsset {
  id: string;
  projectId: string;
  ownerId: string;
  type: MediaType;
  storageObjectPath: string;
  originalFilename: string;
  mimeType: string;
  sha256: string;
  sizeBytes: number;
  durationSeconds: number;
  width: number;
  height: number;
  frameRate: number;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
  thumbnailObjectPath: string | null;
  thumbnailUrl: string | null;
  streamUrl: string;
  processingStatus: ProcessingStatus;
  processingError: string | null;
  originMetadata: {
    source: 'user_upload' | 'gemini_tts' | 'ffmpeg_render' | 'studio_generated';
    voiceName?: string;
    licenseNote?: string;
    renderJobId?: string;
  };
  createdAt: string;
}

export interface SceneItem {
  id: string;
  startSeconds: number;
  endSeconds: number;
  summary: string;
  transcript: string;
  onScreenText: string;
  editorialNotes: string[];
  reviewRequired: boolean;
  confidence: 'high' | 'medium' | 'low';
  keyframeUrl: string | null;
}

export interface SceneAnalysis {
  id: string;
  projectId: string;
  assetId: string;
  analysisVersion: number;
  status: 'processing' | 'completed' | 'failed';
  modelUsed: string;
  fullTranscript: string;
  suggestedTitle: string;
  suggestedDescription: string;
  chapterSuggestions: Array<{ timeSeconds: number; title: string }>;
  scenes: SceneItem[];
  error: string | null;
  createdAt: string;
}

export interface StoryboardItem {
  id: string;
  orderIndex: number;
  sceneId: string | null;
  assetId: string | null;
  startSeconds: number;
  endSeconds: number;
  summary: string;
  narrationScript: string;
  onScreenText: string;
  suggestedGraphic: MotionTemplateId | 'none';
  transition: TransitionType;
  audioCue: string;
  estimatedDurationSeconds: number;
  lockedFields: string[];
  reviewRequired: boolean;
  narrationAssetId: string | null;
  playbackSpeed?: number;
  colorGrade?: ColorGradePreset;
  fitMode?: FitMode;
  letterbox?: boolean;
  vignette?: boolean;
}

export interface Storyboard {
  id: string;
  projectId: string;
  version: number;
  title: string;
  status: 'draft' | 'approved';
  items: StoryboardItem[];
  createdAt: string;
  updatedAt: string;
}

export interface TimelineTrack {
  id: string;
  projectId: string;
  type: TrackType;
  name: string;
  order: number;
  muted: boolean;
  visible: boolean;
}

export interface MotionTemplateParams {
  title: string;
  subtitle: string;
  kicker: string;
  accentColor: string;
  backgroundColor: string;
  textColor: string;
  fontSize: number;
  position: 'center' | 'bottom_left' | 'top_left' | 'bottom_center';
  animation: 'fade' | 'slide_up' | 'scale_in' | 'none';
  metricValue?: string;
  metricUnit?: string;
  metricDelta?: string;
  items?: Array<{ label: string; value: string }>;
  leftLabel?: string;
  rightLabel?: string;
  safeMarginPercent: number;
}

export interface CropInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type CameraMove =
  | 'none'
  | 'push_in'
  | 'pull_out'
  | 'crash_zoom'
  | 'shake'
  | 'whip_pan'
  | 'dutch'
  | 'punch_in'
  | 'track_face'
  | 'punch_in_face';

// Camera language for generated shots (prompt-level), distinct from render-time CameraMove.
export type CameraPreset =
  | 'crash_zoom'
  | 'dolly_in'
  | 'orbit'
  | 'fpv'
  | 'bullet_time'
  | 'low_angle_push'
  | 'handheld'
  | 'eye_macro'
  | 'face_macro';

export interface ShotSpec {
  subject: string;
  wardrobe?: string;
  action?: string;
  camera: CameraPreset;
  aspect: '9:16' | '16:9' | '1:1';
  duration: number;
  seed: number;
}

export interface SpeedRamp {
  atSeconds: number;
  speed: number;
}

export interface ClipProperties {
  volume: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
  transition: TransitionType;
  opacity: number;
  speed?: number;
  speedRamp?: SpeedRamp;
  smoothSlowMo?: boolean;
  fitMode?: FitMode;
  cameraMove?: CameraMove;
  cropInsets?: CropInsets;
  colorGrade?: ColorGradePreset;
  contrast?: number;
  saturation?: number;
  brightness?: number;
  vignette?: boolean;
  filmGrain?: boolean;
  letterbox?: boolean;
  duckMusic?: boolean;
  templateId?: MotionTemplateId;
  templateParams?: MotionTemplateParams;
  subtitleText?: string;
  subtitleStyle?: {
    fontSize: number;
    textColor: string;
    backgroundColor: string;
    position: 'bottom' | 'middle' | 'top';
  };
}

export interface TimelineClip {
  id: string;
  projectId: string;
  trackId: string;
  assetId: string | null;
  label: string;
  startOnTimelineSeconds: number;
  sourceInSeconds: number;
  sourceOutSeconds: number;
  durationSeconds: number;
  properties: ClipProperties;
}

export interface TimelineState {
  projectId: string;
  version: number;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  updatedAt: string;
}

export interface ExportSettings {
  presetId: ExportPresetId;
  width: number;
  height: number;
  aspectRatio: AspectRatio;
  fps: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  burnSubtitles: boolean;
}

export interface VerificationReport {
  exists: boolean;
  fileSizeBytes: number;
  containerFormat: string;
  videoCodec: string;
  audioCodec: string | null;
  width: number;
  height: number;
  durationSeconds: number;
  hasVideoStream: boolean;
  hasAudioStream: boolean;
  verifiedAt: string;
}

export interface RenderJob {
  id: string;
  projectId: string;
  projectTitle?: string;
  ownerId: string;
  timelineVersion: number;
  status: RenderJobStatus;
  progress: number;
  stageMessage: string;
  exportSettings: ExportSettings;
  outputAssetId: string | null;
  downloadUrl: string | null;
  verificationReport: VerificationReport | null;
  error: string | null;
  retryCount: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export type TtsVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export interface MotionTemplateDefinition {
  id: MotionTemplateId;
  name: string;
  category: 'Titles' | 'Data' | 'Narrative' | 'Closing';
  description: string;
  defaultDurationSeconds: number;
  defaultParams: MotionTemplateParams;
}

export interface ServerHealth {
  ok: boolean;
  ffmpegAvailable: boolean;
  ffmpegVersion: string;
  scenedetectAvailable: boolean;
  geminiConfigured: boolean;
  models: {
    analysis: string;
    transcription: string;
    ttsStandard: string;
    ttsExpressive: string;
  };
}

// Fight-edit director output (server/services/gemini.ts#planAthleteEdit).
export interface AthleteEditShot {
  description: string;
  captionLine: string;
  duration: number;
  cameraMove: CameraMove;
  transition: TransitionType;
}

export interface AthleteEditPlan {
  hookText: string;
  hookSeconds: number;
  shots: AthleteEditShot[];
}
