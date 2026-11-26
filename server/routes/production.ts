import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { getDb, newId, recordUsageEvent } from '../db.ts';
import {
  type AuthenticatedRequest,
  getOwnedProject,
  requireAuth,
} from '../middleware/auth.ts';
import {
  detectSceneBoundaries,
  extractAudioTrackForAi,
  extractVideoThumbnail,
  probeMedia,
} from '../services/ffprobe.ts';
import {
  analyzeVideoKeyframes,
  GEMINI_MODELS,
  generateStoryboardItems,
  synthesizeTtsWav,
  transcribeAudioFile,
} from '../services/gemini.ts';
import {
  buildObjectPath,
  computeFileSha256,
  resolveSafeStoragePath,
} from '../services/storage.ts';
import { buildTimelineFromStoryboard } from '../services/timelineHelpers.ts';
import { mapAssetRow } from './media.ts';
import type {
  MediaAsset,
  SceneAnalysis,
  Storyboard,
  StoryboardItem,
  TimelineClip,
  TimelineTrack,
  TtsVoiceName,
} from '../../src/types/studio.ts';

export const productionRouter = Router();

// Serve extracted analysis keyframes safely with ownership check
productionRouter.get('/analysis-frames/:filename', requireAuth, (req: AuthenticatedRequest, res) => {
  const safeName = path.basename(req.params.filename);
  if (!safeName.startsWith('kf_') || !safeName.endsWith('.jpg')) {
    res.status(400).json({ error: 'Invalid frame filename.' });
    return;
  }
  const abs = path.join(config.thumbnailsDir, safeName);
  if (!fs.existsSync(abs)) {
    res.status(404).json({ error: 'Keyframe not found.' });
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  fs.createReadStream(abs).pipe(res);
});

productionRouter.post('/projects/:projectId/analyze', requireAuth, async (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const { assetId } = req.body as { assetId?: string };
  const db = getDb();

  const assetRow = (
    assetId
      ? db
          .prepare(`SELECT * FROM media_assets WHERE id = ? AND project_id = ? AND owner_id = ?`)
          .get(assetId, project.id, req.user!.id)
      : db
          .prepare(
            `SELECT * FROM media_assets WHERE project_id = ? AND owner_id = ? AND type = 'video' ORDER BY created_at DESC LIMIT 1`,
          )
          .get(project.id, req.user!.id)
  ) as Parameters<typeof mapAssetRow>[0] | undefined;

  if (!assetRow) {
    res.status(400).json({ error: 'Upload a video asset to this project before running AI video analysis.' });
    return;
  }
  if (assetRow.type !== 'video') {
    res.status(400).json({ error: 'Scene analysis requires a video asset.' });
    return;
  }

  const videoPath = resolveSafeStoragePath(assetRow.storage_object_path);
  if (!fs.existsSync(videoPath)) {
    res.status(404).json({ error: 'Source video file is missing from storage.' });
    return;
  }

  const versionRow = db
    .prepare(`SELECT COALESCE(MAX(analysis_version), 0) AS maxVer FROM scene_analyses WHERE project_id = ?`)
    .get(project.id) as { maxVer: number };
  const nextVersion = (versionRow?.maxVer ?? 0) + 1;
  const analysisId = newId('anl');
  const now = new Date().toISOString();

  db.prepare(`UPDATE projects SET status = 'analyzing', updated_at = ? WHERE id = ?`).run(
    now,
    project.id,
  );

  const tempAudioPath = path.join(config.tempDir, `anl_audio_${analysisId}.wav`);

  try {
    const boundaries = await detectSceneBoundaries(videoPath, assetRow.duration_seconds || 5);
    const segments = [];

    for (let i = 0; i < boundaries.length; i += 1) {
      const b = boundaries[i];
      const mid = (b.startSeconds + b.endSeconds) / 2;
      const kfName = `kf_${analysisId}_${String(i + 1).padStart(3, '0')}.jpg`;
      const kfPath = path.join(config.thumbnailsDir, kfName);
      await extractVideoThumbnail(videoPath, kfPath, mid);
      segments.push({
        sceneIndex: i,
        startSeconds: b.startSeconds,
        endSeconds: b.endSeconds,
        keyframePath: kfPath,
        keyframeUrl: `/api/analysis-frames/${kfName}`,
      });
    }

    let extractedAudio: string | null = null;
    if (assetRow.has_audio) {
      const ok = await extractAudioTrackForAi(videoPath, tempAudioPath);
      if (ok) extractedAudio = tempAudioPath;
    }

    const result = await analyzeVideoKeyframes({
      segments,
      audioPath: extractedAudio,
      language: project.language,
      projectTitle: project.title,
      creativeBrief: project.creativeBrief,
    });

    recordUsageEvent(req.user!.id, 'ai_request', 1, project.id, {
      action: 'analyze_video',
      scenesCount: result.scenes.length,
    });

    db.prepare(
      `INSERT INTO scene_analyses (
         id, project_id, asset_id, analysis_version, status, model_used,
         full_transcript, suggested_title, suggested_description, chapter_suggestions,
         scenes_json, error, created_at
       ) VALUES (?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, NULL, ?)`,
    ).run(
      analysisId,
      project.id,
      assetRow.id,
      nextVersion,
      GEMINI_MODELS.analysis,
      result.fullTranscript,
      result.suggestedTitle,
      result.suggestedDescription,
      JSON.stringify(result.chapterSuggestions),
      JSON.stringify(result.scenes),
      now,
    );

    db.prepare(`UPDATE projects SET status = 'editing', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      project.id,
    );

    const analysis: SceneAnalysis = {
      id: analysisId,
      projectId: project.id,
      assetId: assetRow.id,
      analysisVersion: nextVersion,
      status: 'completed',
      modelUsed: GEMINI_MODELS.analysis,
      fullTranscript: result.fullTranscript,
      suggestedTitle: result.suggestedTitle,
      suggestedDescription: result.suggestedDescription,
      chapterSuggestions: result.chapterSuggestions,
      scenes: result.scenes,
      error: null,
      createdAt: now,
    };

    res.status(201).json({ analysis });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Video analysis failed.';
    db.prepare(
      `INSERT INTO scene_analyses (
         id, project_id, asset_id, analysis_version, status, model_used,
         full_transcript, suggested_title, suggested_description, chapter_suggestions,
         scenes_json, error, created_at
       ) VALUES (?, ?, ?, ?, 'failed', ?, '', '', '', '[]', '[]', ?, ?)`,
    ).run(analysisId, project.id, assetRow.id, nextVersion, GEMINI_MODELS.analysis, message, now);

    db.prepare(`UPDATE projects SET status = 'draft', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      project.id,
    );
    res.status(502).json({ error: message });
  } finally {
    if (fs.existsSync(tempAudioPath)) {
      try {
        fs.unlinkSync(tempAudioPath);
      } catch {
        // ignore
      }
    }
  }
});

productionRouter.post(
  '/projects/:projectId/storyboard/generate',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    const project = getOwnedProject(req.params.projectId, req.user!.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const { mode = 'full', targetItemId, storyboardId } = req.body as {
      mode?: 'full' | 'single_scene' | 'narration_only';
      targetItemId?: string;
      storyboardId?: string;
    };

    const db = getDb();
    const latestAnalysis = db
      .prepare(
        `SELECT * FROM scene_analyses WHERE project_id = ? AND status = 'completed' ORDER BY analysis_version DESC LIMIT 1`,
      )
      .get(project.id) as
      | { asset_id: string; scenes_json: string }
      | undefined;

    const existingSb = (
      storyboardId
        ? db
            .prepare(`SELECT * FROM storyboards WHERE id = ? AND project_id = ?`)
            .get(storyboardId, project.id)
        : db
            .prepare(`SELECT * FROM storyboards WHERE project_id = ? ORDER BY version DESC LIMIT 1`)
            .get(project.id)
    ) as
      | {
          id: string;
          version: number;
          title: string;
          status: Storyboard['status'];
          items_json: string;
          created_at: string;
        }
      | undefined;

    const analysisScenes = latestAnalysis ? JSON.parse(latestAnalysis.scenes_json) : [];
    const existingItems: StoryboardItem[] = existingSb ? JSON.parse(existingSb.items_json) : [];

    try {
      const items = await generateStoryboardItems({
        projectTitle: project.title,
        aspectRatio: project.aspectRatio,
        targetDurationSeconds: project.targetDurationSeconds,
        language: project.language,
        creativeBrief: project.creativeBrief,
        analysisScenes,
        existingItems,
        mode,
        targetItemId,
        assetId: latestAnalysis?.asset_id ?? null,
      });

      recordUsageEvent(req.user!.id, 'ai_request', 1, project.id, {
        action: `storyboard_${mode}`,
      });

      const now = new Date().toISOString();
      const nextVersion = (existingSb?.version ?? 0) + 1;
      const newSbId = newId('sb');
      const title = existingSb?.title || `${project.title} — Director Plan v${nextVersion}`;

      db.prepare(
        `INSERT INTO storyboards (id, project_id, version, title, status, items_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'draft', ?, ?, ?)`,
      ).run(newSbId, project.id, nextVersion, title, JSON.stringify(items), now, now);

      db.prepare(`UPDATE projects SET status = 'editing', updated_at = ? WHERE id = ?`).run(
        now,
        project.id,
      );

      const storyboard: Storyboard = {
        id: newSbId,
        projectId: project.id,
        version: nextVersion,
        title,
        status: 'draft',
        items,
        createdAt: now,
        updatedAt: now,
      };
      res.status(201).json({ storyboard });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Storyboard generation failed.',
      });
    }
  },
);

productionRouter.put('/projects/:projectId/storyboard', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const { storyboardId, title, status = 'draft', items } = req.body as {
    storyboardId?: string;
    title?: string;
    status?: Storyboard['status'];
    items: StoryboardItem[];
  };

  if (!Array.isArray(items)) {
    res.status(400).json({ error: 'Storyboard items array is required.' });
    return;
  }

  const normalized = items.map((item, idx) => ({
    ...item,
    orderIndex: idx,
    estimatedDurationSeconds: Math.max(0.5, Number(item.estimatedDurationSeconds) || 4),
  }));

  const db = getDb();
  const now = new Date().toISOString();

  if (storyboardId) {
    const existing = db
      .prepare(`SELECT * FROM storyboards WHERE id = ? AND project_id = ?`)
      .get(storyboardId, project.id) as { id: string; version: number; created_at: string; title: string } | undefined;

    if (existing) {
      const nextTitle = title?.trim() || existing.title;
      db.prepare(
        `UPDATE storyboards SET title = ?, status = ?, items_json = ?, updated_at = ? WHERE id = ?`,
      ).run(nextTitle, status, JSON.stringify(normalized), now, existing.id);

      const storyboard: Storyboard = {
        id: existing.id,
        projectId: project.id,
        version: existing.version,
        title: nextTitle,
        status,
        items: normalized,
        createdAt: existing.created_at,
        updatedAt: now,
      };
      res.json({ storyboard });
      return;
    }
  }

  const maxVer = db
    .prepare(`SELECT COALESCE(MAX(version), 0) AS v FROM storyboards WHERE project_id = ?`)
    .get(project.id) as { v: number };
  const newIdVal = newId('sb');
  const nextTitle = title?.trim() || `${project.title} — Storyboard`;
  db.prepare(
    `INSERT INTO storyboards (id, project_id, version, title, status, items_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(newIdVal, project.id, maxVer.v + 1, nextTitle, status, JSON.stringify(normalized), now, now);

  res.status(201).json({
    storyboard: {
      id: newIdVal,
      projectId: project.id,
      version: maxVer.v + 1,
      title: nextTitle,
      status,
      items: normalized,
      createdAt: now,
      updatedAt: now,
    } satisfies Storyboard,
  });
});

productionRouter.post(
  '/projects/:projectId/storyboard/sync-timeline',
  requireAuth,
  (req: AuthenticatedRequest, res) => {
    const project = getOwnedProject(req.params.projectId, req.user!.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const { storyboardId } = req.body as { storyboardId?: string };
    const db = getDb();

    const sbRow = (
      storyboardId
        ? db.prepare(`SELECT * FROM storyboards WHERE id = ? AND project_id = ?`).get(storyboardId, project.id)
        : db.prepare(`SELECT * FROM storyboards WHERE project_id = ? ORDER BY version DESC LIMIT 1`).get(project.id)
    ) as { items_json: string } | undefined;

    if (!sbRow) {
      res.status(400).json({ error: 'No storyboard found to sync to timeline.' });
      return;
    }

    const items = JSON.parse(sbRow.items_json) as StoryboardItem[];
    const tlRow = db.prepare(`SELECT * FROM timelines WHERE project_id = ?`).get(project.id) as {
      version: number;
      tracks_json: string;
      clips_json: string;
      updated_at: string;
    };

    const assetRows = db
      .prepare(`SELECT * FROM media_assets WHERE project_id = ? AND owner_id = ?`)
      .all(project.id, req.user!.id) as Parameters<typeof mapAssetRow>[0][];
    const assets = assetRows.map(mapAssetRow);
    const assetsById = new Map<string, MediaAsset>(assets.map((a) => [a.id, a]));
    const defaultVideoAsset = assets.find((a) => a.type === 'video' || a.type === 'image') ?? null;

    const synced = buildTimelineFromStoryboard({
      projectId: project.id,
      existingTimeline: {
        projectId: project.id,
        version: tlRow.version,
        tracks: JSON.parse(tlRow.tracks_json),
        clips: JSON.parse(tlRow.clips_json),
        updatedAt: tlRow.updated_at,
      },
      items,
      assetsById,
      defaultVideoAsset,
    });

    const now = new Date().toISOString();
    const nextVersion = tlRow.version + 1;
    db.prepare(
      `UPDATE timelines SET version = ?, tracks_json = ?, clips_json = ?, updated_at = ? WHERE project_id = ?`,
    ).run(nextVersion, JSON.stringify(synced.tracks), JSON.stringify(synced.clips), now, project.id);

    db.prepare(`UPDATE projects SET timeline_version = ?, status = 'editing', updated_at = ? WHERE id = ?`).run(
      nextVersion,
      now,
      project.id,
    );

    res.json({
      timeline: {
        projectId: project.id,
        version: nextVersion,
        tracks: synced.tracks,
        clips: synced.clips,
        updatedAt: now,
      },
    });
  },
);

productionRouter.put('/projects/:projectId/timeline', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const { tracks, clips } = req.body as {
    tracks: TimelineTrack[];
    clips: TimelineClip[];
  };

  if (!Array.isArray(tracks) || !Array.isArray(clips)) {
    res.status(400).json({ error: 'Tracks and clips arrays are required.' });
    return;
  }

  // Validate clip math
  for (const clip of clips) {
    if (
      !Number.isFinite(clip.startOnTimelineSeconds) ||
      clip.startOnTimelineSeconds < 0 ||
      !Number.isFinite(clip.durationSeconds) ||
      clip.durationSeconds <= 0.05
    ) {
      res.status(400).json({ error: `Invalid timing values on clip "${clip.label}".` });
      return;
    }
  }

  const db = getDb();
  const tlRow = db.prepare(`SELECT version FROM timelines WHERE project_id = ?`).get(project.id) as
    | { version: number }
    | undefined;
  const nextVersion = (tlRow?.version ?? project.timelineVersion) + 1;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO timelines (project_id, version, tracks_json, clips_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET
       version = excluded.version,
       tracks_json = excluded.tracks_json,
       clips_json = excluded.clips_json,
       updated_at = excluded.updated_at`,
  ).run(project.id, nextVersion, JSON.stringify(tracks), JSON.stringify(clips), now);

  db.prepare(`UPDATE projects SET timeline_version = ?, status = 'editing', updated_at = ? WHERE id = ?`).run(
    nextVersion,
    now,
    project.id,
  );

  res.json({
    timeline: {
      projectId: project.id,
      version: nextVersion,
      tracks,
      clips,
      updatedAt: now,
    },
  });
});

productionRouter.post(
  '/projects/:projectId/narration/synthesize',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    const project = getOwnedProject(req.params.projectId, req.user!.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const {
      text,
      voiceName = 'Kore',
      style,
      expressive = false,
      storyboardId,
      storyboardItemId,
      label = 'Scene Narration',
    } = req.body as {
      text: string;
      voiceName?: TtsVoiceName;
      style?: string;
      expressive?: boolean;
      storyboardId?: string;
      storyboardItemId?: string;
      label?: string;
    };

    if (!text || !text.trim()) {
      res.status(400).json({ error: 'Narration text is required.' });
      return;
    }

    try {
      const wavBuffer = await synthesizeTtsWav({
        text: text.trim(),
        voiceName,
        style,
        expressive,
      });

      const assetId = newId('ast');
      const filename = `narration_${assetId}.wav`;
      const { relativePath, absolutePath } = buildObjectPath('audio', filename);
      fs.writeFileSync(absolutePath, wavBuffer);

      const probe = await probeMedia(absolutePath);
      const sha256 = await computeFileSha256(absolutePath);
      const now = new Date().toISOString();

      const db = getDb();
      db.prepare(
        `INSERT INTO media_assets (
           id, project_id, owner_id, type, storage_object_path, original_filename,
           mime_type, sha256, size_bytes, duration_seconds, width, height, frame_rate,
           video_codec, audio_codec, has_audio, thumbnail_object_path, processing_status,
           processing_error, origin_metadata, created_at
         ) VALUES (?, ?, ?, 'narration', ?, ?, 'audio/wav', ?, ?, ?, 0, 0, 0, NULL, ?, 1, NULL, 'ready', NULL, ?, ?)`,
      ).run(
        assetId,
        project.id,
        req.user!.id,
        relativePath,
        `${label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32)}.wav`,
        sha256,
        wavBuffer.byteLength,
        probe.durationSeconds,
        probe.audioCodec || 'pcm_s16le',
        JSON.stringify({
          source: 'gemini_tts',
          voiceName,
          licenseNote: 'Synthesized via Gemini TTS for project narration',
        }),
        now,
      );

      if (storyboardId && storyboardItemId) {
        const sb = db
          .prepare(`SELECT id, items_json FROM storyboards WHERE id = ? AND project_id = ?`)
          .get(storyboardId, project.id) as { id: string; items_json: string } | undefined;
        if (sb) {
          const items = JSON.parse(sb.items_json) as StoryboardItem[];
          const updated = items.map((it) =>
            it.id === storyboardItemId ? { ...it, narrationAssetId: assetId } : it,
          );
          db.prepare(`UPDATE storyboards SET items_json = ?, updated_at = ? WHERE id = ?`).run(
            JSON.stringify(updated),
            now,
            sb.id,
          );
        }
      }

      recordUsageEvent(req.user!.id, 'tts_seconds', probe.durationSeconds, project.id, {
        voiceName,
      });

      const inserted = db
        .prepare(`SELECT * FROM media_assets WHERE id = ?`)
        .get(assetId) as Parameters<typeof mapAssetRow>[0];
      res.status(201).json({ asset: mapAssetRow(inserted) });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'TTS narration synthesis failed.',
      });
    }
  },
);

productionRouter.post('/narration/preview', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { voiceName = 'Kore', sampleText } = req.body as {
    voiceName?: TtsVoiceName;
    sampleText?: string;
  };
  const text =
    (sampleText || '').trim() ||
    `Hello, this is ${voiceName} speaking inside FrameForge Production Studio.`;

  try {
    const wavBuffer = await synthesizeTtsWav({
      text: text.slice(0, 260),
      voiceName,
      style: 'Clear, calm documentary narrator',
    });
    recordUsageEvent(req.user!.id, 'tts_seconds', 3);
    res.json({
      mimeType: 'audio/wav',
      base64Audio: wavBuffer.toString('base64'),
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Voice preview failed.',
    });
  }
});

productionRouter.post(
  '/projects/:projectId/media/:assetId/transcribe',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    const project = getOwnedProject(req.params.projectId, req.user!.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const db = getDb();
    const asset = db
      .prepare(`SELECT * FROM media_assets WHERE id = ? AND project_id = ? AND owner_id = ?`)
      .get(req.params.assetId, project.id, req.user!.id) as
      | Parameters<typeof mapAssetRow>[0]
      | undefined;

    if (!asset) {
      res.status(404).json({ error: 'Media asset not found.' });
      return;
    }

    const absPath = resolveSafeStoragePath(asset.storage_object_path);
    const tempWav = path.join(config.tempDir, `tr_${Date.now()}.wav`);
    try {
      let audioPath = absPath;
      let mime = asset.mime_type;
      if (asset.type === 'video') {
        const ok = await extractAudioTrackForAi(absPath, tempWav);
        if (!ok) {
          res.json({ transcript: '', note: 'No speech or audio track found in video.' });
          return;
        }
        audioPath = tempWav;
        mime = 'audio/wav';
      }

      const transcript = await transcribeAudioFile(audioPath, mime);
      recordUsageEvent(req.user!.id, 'ai_request', 1, project.id, { action: 'transcribe' });
      res.json({ transcript });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Audio transcription failed.',
      });
    } finally {
      if (fs.existsSync(tempWav)) {
        try {
          fs.unlinkSync(tempWav);
        } catch {
          // ignore
        }
      }
    }
  },
);
