import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import fs from 'node:fs';
import { config } from '../config.ts';
import { logEvent } from '../logger.ts';
import { FIGHT_EDIT_TEMPLATE } from '../../src/constants/templates.ts';
import type {
  AspectRatio,
  CameraMove,
  ColorGradePreset,
  FitMode,
  MotionTemplateId,
  SceneItem,
  StoryboardItem,
  TransitionType,
  TtsVoiceName,
} from '../../src/types/studio.ts';

export const GEMINI_MODELS = {
  analysis: 'gemini-4-hydrogen',
  transcription: 'gemini-3.5-transcribe',
  ttsStandard: 'gemini-3.8-flash-lite-tts',
  ttsExpressive: 'gemini-3.8-flash-tts',
} as const;

function getClient(): GoogleGenAI {
  if (!config.geminiApiKey || config.geminiApiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets to enable AI analysis, storyboarding, and narration synthesis.',
    );
  }
  return new GoogleGenAI({
    apiKey: config.geminiApiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function withRetry<T>(label: string, fn: () => Promise<T>, maxAttempts = 4): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const retryable =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('UNAVAILABLE');
      if (!retryable || attempt === maxAttempts) {
        throw err;
      }
      const delayMs = 900 * 2 ** (attempt - 1) + Math.round(Math.random() * 350);
      logEvent('warn', 'gemini_retry', { label, attempt, delayMs, message: msg });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function transcribeAudioFile(
  audioPath: string,
  mimeType = 'audio/wav',
): Promise<string> {
  const ai = getClient();
  const bytes = fs.readFileSync(audioPath);
  if (bytes.byteLength === 0) return '';

  const base64Audio = bytes.toString('base64');
  const contents = {
    parts: [
      {
        inlineData: {
          mimeType,
          data: base64Audio,
        },
      },
      {
        text: 'Transcribe any spoken words verbatim. If there is only ambient noise, music, or silence with no speech, respond with exactly: [NO_SPEECH]. Do not invent dialogue.',
      },
    ],
  };

  return withRetry('transcribe_audio', async () => {
    let text = '';
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODELS.transcription,
        contents,
      });
      text = (response.text ?? '').trim();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('404') || msg.includes('NOT_FOUND')) {
        logEvent('warn', 'transcribe_model_fallback', { primary: GEMINI_MODELS.transcription });
        const fallback = await ai.models.generateContent({
          model: GEMINI_MODELS.analysis,
          contents,
          config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
        });
        text = (fallback.text ?? '').trim();
      } else {
        throw err;
      }
    }
    if (text === '[NO_SPEECH]') return '';
    return text;
  });
}

export interface KeyframeSegmentInput {
  sceneIndex: number;
  startSeconds: number;
  endSeconds: number;
  keyframePath: string;
  keyframeUrl: string | null;
}

export interface AnalyzedVideoResult {
  fullTranscript: string;
  suggestedTitle: string;
  suggestedDescription: string;
  chapterSuggestions: Array<{ timeSeconds: number; title: string }>;
  scenes: SceneItem[];
}

export async function analyzeVideoKeyframes(params: {
  segments: KeyframeSegmentInput[];
  audioPath: string | null;
  language: string;
  projectTitle: string;
  creativeBrief: string;
}): Promise<AnalyzedVideoResult> {
  const ai = getClient();

  let fullTranscript = '';
  let transcriptNote = 'No audio stream detected in source footage.';
  if (params.audioPath && fs.existsSync(params.audioPath)) {
    try {
      fullTranscript = await transcribeAudioFile(params.audioPath, 'audio/wav');
      transcriptNote = fullTranscript
        ? `Extracted speech transcript:\n"""\n${fullTranscript}\n"""`
        : 'Audio stream analyzed: no clear spoken dialogue detected.';
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      transcriptNote = `Audio transcription unavailable (${msg}). Do NOT invent dialogue.`;
    }
  }

  const parts: Array<
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
  > = [];

  parts.push({
    text: [
      `You are an objective editorial video analyst for FrameForge Studio.`,
      `Project title: ${params.projectTitle}`,
      `Language: ${params.language}`,
      params.creativeBrief ? `Creative brief: ${params.creativeBrief}` : '',
      transcriptNote,
      `Below are ${params.segments.length} keyframes extracted at exact deterministic timestamps from the uploaded video.`,
      `Rules:`,
      `1. Describe ONLY what is visually verifiable in each keyframe or stated in the verified transcript.`,
      `2. Do NOT invent events, quotes, statistics, or unseen people/objects.`,
      `3. Keep timestamps attached exactly as supplied.`,
      `4. Set reviewRequired=true and confidence="low" whenever motion/speech between keyframes is uncertain.`,
      `5. Return one entry per supplied scene segment index.`,
    ]
      .filter(Boolean)
      .join('\n'),
  });

  for (const seg of params.segments) {
    parts.push({
      text: `Segment index ${seg.sceneIndex}: startSeconds=${seg.startSeconds}, endSeconds=${seg.endSeconds}`,
    });
    if (fs.existsSync(seg.keyframePath)) {
      parts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: fs.readFileSync(seg.keyframePath).toString('base64'),
        },
      });
    }
  }

  const raw = await withRetry('analyze_video_keyframes', async () => {
    const response = await ai.models.generateContent({
      model: GEMINI_MODELS.analysis,
      contents: { parts },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestedTitle: { type: Type.STRING },
            suggestedDescription: { type: Type.STRING },
            chapterSuggestions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  timeSeconds: { type: Type.NUMBER },
                  title: { type: Type.STRING },
                },
                required: ['timeSeconds', 'title'],
              },
            },
            scenes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  sceneIndex: { type: Type.INTEGER },
                  summary: { type: Type.STRING },
                  transcript: { type: Type.STRING },
                  onScreenText: { type: Type.STRING },
                  editorialNotes: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  reviewRequired: { type: Type.BOOLEAN },
                  confidence: { type: Type.STRING },
                },
                required: [
                  'sceneIndex',
                  'summary',
                  'transcript',
                  'onScreenText',
                  'editorialNotes',
                  'reviewRequired',
                  'confidence',
                ],
              },
            },
          },
          required: ['suggestedTitle', 'suggestedDescription', 'chapterSuggestions', 'scenes'],
        },
      },
    });
    return JSON.parse((response.text ?? '{}').trim()) as {
      suggestedTitle: string;
      suggestedDescription: string;
      chapterSuggestions: Array<{ timeSeconds: number; title: string }>;
      scenes: Array<{
        sceneIndex: number;
        summary: string;
        transcript: string;
        onScreenText: string;
        editorialNotes: string[];
        reviewRequired: boolean;
        confidence: string;
      }>;
    };
  });

  const scenes: SceneItem[] = params.segments.map((seg) => {
    const found = raw.scenes?.find((s) => s.sceneIndex === seg.sceneIndex);
    const conf =
      found?.confidence === 'high' || found?.confidence === 'low' ? found.confidence : 'medium';
    return {
      id: `scene_${String(seg.sceneIndex + 1).padStart(3, '0')}`,
      startSeconds: seg.startSeconds,
      endSeconds: seg.endSeconds,
      summary: found?.summary || `Visual segment ${seg.sceneIndex + 1}`,
      transcript: found?.transcript || '',
      onScreenText: found?.onScreenText || '',
      editorialNotes: Array.isArray(found?.editorialNotes) ? found.editorialNotes : [],
      reviewRequired: Boolean(found?.reviewRequired ?? false),
      confidence: conf,
      keyframeUrl: seg.keyframeUrl,
    };
  });

  return {
    fullTranscript,
    suggestedTitle: raw.suggestedTitle || params.projectTitle,
    suggestedDescription: raw.suggestedDescription || '',
    chapterSuggestions: Array.isArray(raw.chapterSuggestions) ? raw.chapterSuggestions : [],
    scenes,
  };
}

export async function generateStoryboardItems(params: {
  projectTitle: string;
  aspectRatio: AspectRatio;
  targetDurationSeconds: number;
  language: string;
  creativeBrief: string;
  analysisScenes: SceneItem[];
  existingItems: StoryboardItem[];
  mode: 'full' | 'single_scene' | 'narration_only';
  targetItemId?: string;
  assetId?: string | null;
}): Promise<StoryboardItem[]> {
  const ai = getClient();

  const validTemplates = [
    'none',
    'opening_title',
    'chapter_intro',
    'lower_third',
    'quote_card',
    'stats_card',
    'timeline_graphic',
    'split_screen',
    'subtitle_style',
    'end_card',
    'credits',
  ];
  const validTransitions = ['cut', 'crossfade', 'dip_black', 'slide_left'];
  const validColorGrades: ColorGradePreset[] = [
    'natural',
    'cinema_teal_amber',
    'fight_night_grit',
    'noir_bw',
    'golden_hour',
    'vivid_broadcast',
  ];
  const validFitModes: FitMode[] = ['contain', 'cover', 'slow_push'];

  if (params.mode !== 'full' && params.targetItemId) {
    const target = params.existingItems.find((item) => item.id === params.targetItemId);
    if (!target) {
      throw new Error('Target storyboard scene not found.');
    }

    const prompt =
      params.mode === 'narration_only'
        ? `Regenerate ONLY a concise, natural voiceover narrationScript (matching ~${target.estimatedDurationSeconds}s speaking pace) for this single video scene. Do not invent facts.\nProject: ${params.projectTitle}\nLanguage: ${params.language}\nScene summary: ${target.summary}\nOn-screen text: ${target.onScreenText}\nBrief: ${params.creativeBrief}`
        : `Regenerate this single storyboard scene plan while keeping its exact timing (${target.startSeconds}s to ${target.endSeconds}s).\nProject: ${params.projectTitle}\nLanguage: ${params.language}\nExisting summary: ${target.summary}\nBrief: ${params.creativeBrief}\nValid suggestedGraphic values: ${validTemplates.join(', ')}\nValid transition values: ${validTransitions.join(', ')}\nValid colorGrade values: ${validColorGrades.join(', ')}\nValid fitMode values: ${validFitModes.join(', ')}`;

    const updated = await withRetry('regenerate_single_storyboard', async () => {
      const response = await ai.models.generateContent({
        model: GEMINI_MODELS.analysis,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              narrationScript: { type: Type.STRING },
              onScreenText: { type: Type.STRING },
              suggestedGraphic: { type: Type.STRING },
              transition: { type: Type.STRING },
              audioCue: { type: Type.STRING },
              playbackSpeed: { type: Type.NUMBER },
              colorGrade: { type: Type.STRING },
              fitMode: { type: Type.STRING },
              letterbox: { type: Type.BOOLEAN },
              vignette: { type: Type.BOOLEAN },
              reviewRequired: { type: Type.BOOLEAN },
            },
            required: [
              'summary',
              'narrationScript',
              'onScreenText',
              'suggestedGraphic',
              'transition',
              'audioCue',
              'playbackSpeed',
              'colorGrade',
              'fitMode',
              'letterbox',
              'vignette',
              'reviewRequired',
            ],
          },
        },
      });
      return JSON.parse((response.text ?? '{}').trim()) as {
        summary: string;
        narrationScript: string;
        onScreenText: string;
        suggestedGraphic: string;
        transition: string;
        audioCue: string;
        playbackSpeed: number;
        colorGrade: string;
        fitMode: string;
        letterbox: boolean;
        vignette: boolean;
        reviewRequired: boolean;
      };
    });

    return params.existingItems.map((item) => {
      if (item.id !== params.targetItemId) {
        // Strictly preserve all other scenes untouched
        return item;
      }
      if (params.mode === 'narration_only') {
        return {
          ...item,
          narrationScript: updated.narrationScript || item.narrationScript,
        };
      }
      const locked = new Set(item.lockedFields || []);
      const safeSpeed = Math.min(2, Math.max(0.25, Number(updated.playbackSpeed) || 1));
      return {
        ...item,
        summary: locked.has('summary') ? item.summary : updated.summary || item.summary,
        narrationScript: locked.has('narrationScript')
          ? item.narrationScript
          : updated.narrationScript || item.narrationScript,
        onScreenText: locked.has('onScreenText')
          ? item.onScreenText
          : updated.onScreenText ?? item.onScreenText,
        suggestedGraphic: validTemplates.includes(updated.suggestedGraphic)
          ? (updated.suggestedGraphic as MotionTemplateId | 'none')
          : item.suggestedGraphic,
        transition: validTransitions.includes(updated.transition)
          ? (updated.transition as TransitionType)
          : item.transition,
        audioCue: updated.audioCue || item.audioCue,
        playbackSpeed: Number(safeSpeed.toFixed(2)),
        colorGrade: validColorGrades.includes(updated.colorGrade as ColorGradePreset)
          ? (updated.colorGrade as ColorGradePreset)
          : item.colorGrade,
        fitMode: validFitModes.includes(updated.fitMode as FitMode)
          ? (updated.fitMode as FitMode)
          : item.fitMode,
        letterbox: Boolean(updated.letterbox),
        vignette: Boolean(updated.vignette),
        reviewRequired: Boolean(updated.reviewRequired),
      };
    });
  }

  // Full storyboard generation anchored on real analysis scenes (or project brief if none yet)
  const sourceContext =
    params.analysisScenes.length > 0
      ? params.analysisScenes
          .map(
            (s, idx) =>
              `${idx + 1}. [${s.startSeconds}s - ${s.endSeconds}s] Summary: ${s.summary}. Transcript: ${s.transcript || 'none'}. Notes: ${s.editorialNotes.join('; ')}`,
          )
          .join('\n')
      : `No video analysis scenes yet. Create a 4-beat production storyboard totaling ~${params.targetDurationSeconds}s.`;

  const prompt = [
    `You are a Cinematic AI Video Director creating a production storyboard for FrameForge.`,
    `Project: ${params.projectTitle}`,
    `Aspect ratio: ${params.aspectRatio}`,
    `Target duration: ${params.targetDurationSeconds}s`,
    `Language: ${params.language}`,
    params.creativeBrief ? `Creative brief: ${params.creativeBrief}` : '',
    `Source scenes:\n${sourceContext}`,
    `Valid suggestedGraphic values: ${validTemplates.join(', ')}`,
    `Valid transition values: ${validTransitions.join(', ')}`,
    `Valid colorGrade values: ${validColorGrades.join(', ')}`,
    `Valid fitMode values: ${validFitModes.join(', ')}`,
    `Directorial guidance:`,
    `- For high-impact action, combat, sports, or dramatic climax moments, use slow-motion playbackSpeed (e.g. 0.5 or 0.4) and transitions like crossfade or dip_black.`,
    `- For normal setup/dialogue scenes use playbackSpeed 1.0 (or 1.25–1.5 for fast montage beats).`,
    `- Choose a cohesive cinematic colorGrade (e.g. fight_night_grit or cinema_teal_amber for intense/dramatic footage), fitMode ("cover" or "slow_push"), and set letterbox/vignette when cinematic framing fits.`,
    `- Keep narration concise so speaking pace fits each scene's duration (~2.2 words/sec).`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const generated = await withRetry('generate_full_storyboard', async () => {
    const response = await ai.models.generateContent({
      model: GEMINI_MODELS.analysis,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              startSeconds: { type: Type.NUMBER },
              endSeconds: { type: Type.NUMBER },
              summary: { type: Type.STRING },
              narrationScript: { type: Type.STRING },
              onScreenText: { type: Type.STRING },
              suggestedGraphic: { type: Type.STRING },
              transition: { type: Type.STRING },
              audioCue: { type: Type.STRING },
              playbackSpeed: { type: Type.NUMBER },
              colorGrade: { type: Type.STRING },
              fitMode: { type: Type.STRING },
              letterbox: { type: Type.BOOLEAN },
              vignette: { type: Type.BOOLEAN },
              reviewRequired: { type: Type.BOOLEAN },
            },
            required: [
              'startSeconds',
              'endSeconds',
              'summary',
              'narrationScript',
              'onScreenText',
              'suggestedGraphic',
              'transition',
              'audioCue',
              'playbackSpeed',
              'colorGrade',
              'fitMode',
              'letterbox',
              'vignette',
              'reviewRequired',
            ],
          },
        },
      },
    });
    return JSON.parse((response.text ?? '[]').trim()) as Array<{
      startSeconds: number;
      endSeconds: number;
      summary: string;
      narrationScript: string;
      onScreenText: string;
      suggestedGraphic: string;
      transition: string;
      audioCue: string;
      playbackSpeed: number;
      colorGrade: string;
      fitMode: string;
      letterbox: boolean;
      vignette: boolean;
      reviewRequired: boolean;
    }>;
  });

  return generated.map((item, idx) => {
    const matchedAnalysis = params.analysisScenes[idx];
    const start = matchedAnalysis ? matchedAnalysis.startSeconds : Math.max(0, Number(item.startSeconds) || 0);
    const end = matchedAnalysis
      ? matchedAnalysis.endSeconds
      : Math.max(start + 2, Number(item.endSeconds) || start + 6);
    const safeSpeed = Math.min(2, Math.max(0.25, Number(item.playbackSpeed) || 1));
    const baseSrcDur = Math.max(0.5, end - start);
    const estDur = Number((baseSrcDur / safeSpeed).toFixed(2));

    return {
      id: `sb_${String(idx + 1).padStart(3, '0')}`,
      orderIndex: idx,
      sceneId: matchedAnalysis?.id ?? null,
      assetId: params.assetId ?? null,
      startSeconds: Number(start.toFixed(2)),
      endSeconds: Number(end.toFixed(2)),
      summary: item.summary || `Scene ${idx + 1}`,
      narrationScript: item.narrationScript || '',
      onScreenText: item.onScreenText || '',
      suggestedGraphic: validTemplates.includes(item.suggestedGraphic)
        ? (item.suggestedGraphic as MotionTemplateId | 'none')
        : idx === 0
          ? 'opening_title'
          : 'none',
      transition: validTransitions.includes(item.transition)
        ? (item.transition as TransitionType)
        : 'cut',
      audioCue: item.audioCue || 'Subtle ambient underscore',
      estimatedDurationSeconds: estDur,
      lockedFields: [],
      reviewRequired: Boolean(item.reviewRequired),
      narrationAssetId: null,
      playbackSpeed: Number(safeSpeed.toFixed(2)),
      colorGrade: validColorGrades.includes(item.colorGrade as ColorGradePreset)
        ? (item.colorGrade as ColorGradePreset)
        : 'cinema_teal_amber',
      fitMode: validFitModes.includes(item.fitMode as FitMode)
        ? (item.fitMode as FitMode)
        : 'cover',
      letterbox: Boolean(item.letterbox),
      vignette: Boolean(item.vignette),
    };
  });
}

export async function synthesizeTtsWav(params: {
  text: string;
  voiceName: TtsVoiceName;
  style?: string;
  expressive?: boolean;
}): Promise<Buffer> {
  const ai = getClient();
  const model = params.expressive ? GEMINI_MODELS.ttsExpressive : GEMINI_MODELS.ttsStandard;

  return withRetry('synthesize_tts', async () => {
    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: params.text.trim(),
              speechMetadata: params.style ? { style: params.style } : undefined,
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: params.voiceName,
            },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      throw new Error('TTS model returned an empty audio payload.');
    }
    return Buffer.from(base64Audio, 'base64');
  });
}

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

// Director mode for the fight_edit template. The model only proposes; everything is clamped to the template.
export async function planAthleteEdit(
  params: { fighterName: string; brief: string; language: string },
  ai: Pick<GoogleGenAI, 'models'> = getClient(),
): Promise<AthleteEditPlan> {
  const t = FIGHT_EDIT_TEMPLATE;
  const prompt = `You direct a ${t.totalSeconds}s vertical MMA cinematic athlete edit for ${params.fighterName}.
Brief: ${params.brief}
Language for hookText and captionLine: ${params.language}
Return hookText (opening line over the ${t.hookSeconds}s hook clip) and ${t.minShots}-${t.maxShots} hero shots, 2-4s each, following roughly: ${t.shotList.join(' → ')}.
Each shot: description, captionLine (max ${t.maxCaptionWords} words), duration (seconds), cameraMove (${t.cameraMoves.join(', ')}), transition into the next shot (${t.transitions.join(', ')}).`;

  const raw = await withRetry('athlete_edit', async () => {
    const response = await ai.models.generateContent({
      model: GEMINI_MODELS.analysis,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            hookText: { type: Type.STRING },
            shots: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  description: { type: Type.STRING },
                  captionLine: { type: Type.STRING },
                  duration: { type: Type.NUMBER },
                  cameraMove: { type: Type.STRING },
                  transition: { type: Type.STRING },
                },
                required: ['description', 'captionLine', 'duration', 'cameraMove', 'transition'],
              },
            },
          },
          required: ['hookText', 'shots'],
        },
      },
    });
    return JSON.parse((response.text ?? '{}').trim()) as { hookText?: unknown; shots?: Array<Record<string, unknown>> };
  });

  const shots = (raw.shots ?? []).slice(0, t.maxShots);
  if (shots.length < t.minShots) {
    throw new Error(`Director returned ${shots.length} shots; the fight edit needs ${t.minShots}-${t.maxShots}.`);
  }
  // Model durations are relative weights (clamped to 2-4s), scaled to fill the edit after the hook.
  const weights = shots.map((s) => Math.min(4, Math.max(2, Number(s.duration) || 3)));
  const scale = (t.totalSeconds - t.hookSeconds) / weights.reduce((a, b) => a + b, 0);
  const pick = <T,>(value: unknown, allowed: T[], fallback: T) => (allowed.includes(value as T) ? (value as T) : fallback);

  return {
    hookText: String(raw.hookText ?? '').trim() || params.fighterName,
    hookSeconds: t.hookSeconds,
    shots: shots.map((s, i) => ({
      description: String(s.description ?? ''),
      captionLine: String(s.captionLine ?? '').split(/\s+/).filter(Boolean).slice(0, t.maxCaptionWords).join(' '),
      duration: weights[i] * scale,
      cameraMove: pick(s.cameraMove, t.cameraMoves, t.defaultCameraMove),
      transition: pick(s.transition, t.transitions, t.defaultTransition),
    })),
  };
}
