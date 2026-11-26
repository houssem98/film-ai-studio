import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Film,
  Lock,
  Mic,
  RefreshCw,
  Sparkles,
  Unlock,
  Volume2,
  Wand2,
} from 'lucide-react';
import { COLOR_GRADE_PRESETS, MOTION_TEMPLATES, SPEED_PRESETS, TTS_VOICES } from '../../constants/templates.ts';
import { api } from '../../services/api.ts';
import type {
  ColorGradePreset,
  FitMode,
  MediaAsset,
  MotionTemplateId,
  Project,
  SceneAnalysis,
  Storyboard,
  StoryboardItem,
  TransitionType,
  TtsVoiceName,
} from '../../types/studio.ts';
import { formatTimecode } from '../../utils/timecode.ts';

interface StoryboardPageProps {
  project: Project | null;
  assets: MediaAsset[];
  analyses: SceneAnalysis[];
  storyboards: Storyboard[];
  defaultVoice: TtsVoiceName;
  onRefreshWorkspace: () => Promise<void>;
  onOpenStudio: () => void;
}

export function StoryboardPage({
  project,
  assets,
  analyses,
  storyboards,
  defaultVoice,
  onRefreshWorkspace,
  onOpenStudio,
}: StoryboardPageProps) {
  const videoAssets = assets.filter((a) => a.type === 'video');
  const [selectedVideoId, setSelectedVideoId] = useState<string>(videoAssets[0]?.id ?? '');
  const [selectedVoice, setSelectedVoice] = useState<TtsVoiceName>(defaultVoice);
  const [selectedStoryboardIdx, setSelectedStoryboardIdx] = useState(0);
  const [items, setItems] = useState<StoryboardItem[]>(storyboards[0]?.items ?? []);
  const [analyzing, setAnalyzing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [regenItemId, setRegenItemId] = useState<string | null>(null);
  const [synthItemId, setSynthItemId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeStoryboard = storyboards[selectedStoryboardIdx] ?? storyboards[0] ?? null;
  const latestAnalysis = analyses.find((a) => a.status === 'completed') ?? analyses[0] ?? null;

  useEffect(() => {
    if (videoAssets.length > 0 && !videoAssets.some((v) => v.id === selectedVideoId)) {
      setSelectedVideoId(videoAssets[0].id);
    }
  }, [videoAssets, selectedVideoId]);

  useEffect(() => {
    if (activeStoryboard) {
      setItems(activeStoryboard.items);
    } else {
      setItems([]);
    }
  }, [activeStoryboard?.id, activeStoryboard?.updatedAt]);

  if (!project) {
    return (
      <div className="mx-auto max-w-4xl p-8">
        <div className="rounded-2xl border border-[#27334D] bg-[#11182B] p-10 text-center">
          <h2 className="font-display text-lg font-semibold text-[#F4F7FF]">
            Select or create a project first
          </h2>
          <p className="mt-1 text-xs text-[#91A2C0]">
            AI scene analysis and director storyboards belong to a project workspace.
          </p>
        </div>
      </div>
    );
  }

  const handleAnalyzeVideo = async () => {
    setAnalyzing(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.analyzeProjectVideo(project.id, selectedVideoId || undefined);
      await onRefreshWorkspace();
      setStatusMsg(
        `Analyzed ${res.analysis.scenes.length} timestamped scenes using ${res.analysis.modelUsed}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Video analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleGenerateStoryboard = async () => {
    setGenerating(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await api.generateStoryboard(project.id, { mode: 'full' });
      setSelectedStoryboardIdx(0);
      await onRefreshWorkspace();
      setStatusMsg('Generated new AI director storyboard version.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Storyboard generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveManualEdits = async (nextItems = items) => {
    setSaving(true);
    setErrorMsg(null);
    try {
      await api.saveStoryboard(project.id, {
        storyboardId: activeStoryboard?.id,
        items: nextItems,
      });
      await onRefreshWorkspace();
      setStatusMsg('Storyboard edits saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save storyboard.');
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerateItem = async (
    itemId: string,
    mode: 'single_scene' | 'narration_only',
  ) => {
    if (!activeStoryboard) return;
    setRegenItemId(itemId);
    setErrorMsg(null);
    try {
      // Save any pending manual edits first so untouched scenes are preserved verbatim
      await api.saveStoryboard(project.id, {
        storyboardId: activeStoryboard.id,
        items,
      });
      await api.generateStoryboard(project.id, {
        mode,
        targetItemId: itemId,
        storyboardId: activeStoryboard.id,
      });
      setSelectedStoryboardIdx(0);
      await onRefreshWorkspace();
      setStatusMsg(
        mode === 'narration_only'
          ? 'Regenerated narration for selected scene while preserving other scenes.'
          : 'Regenerated selected scene while preserving other scenes.',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Scene regeneration failed.');
    } finally {
      setRegenItemId(null);
    }
  };

  const handleSynthesizeItem = async (item: StoryboardItem) => {
    if (!item.narrationScript.trim()) {
      setErrorMsg('Enter a narration script for this scene before synthesizing audio.');
      return;
    }
    setSynthItemId(item.id);
    setErrorMsg(null);
    try {
      await api.synthesizeNarration(project.id, {
        text: item.narrationScript,
        voiceName: selectedVoice,
        storyboardId: activeStoryboard?.id,
        storyboardItemId: item.id,
        label: `Scene_${item.orderIndex + 1}_Narration`,
      });
      await onRefreshWorkspace();
      setStatusMsg(`Synthesized ${selectedVoice} WAV narration for scene ${item.orderIndex + 1}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'TTS narration failed.');
    } finally {
      setSynthItemId(null);
    }
  };

  const handleSyncToTimeline = async () => {
    if (!activeStoryboard) return;
    setSyncing(true);
    setErrorMsg(null);
    try {
      await api.saveStoryboard(project.id, {
        storyboardId: activeStoryboard.id,
        items,
      });
      await api.syncStoryboardToTimeline(project.id, activeStoryboard.id);
      await onRefreshWorkspace();
      onOpenStudio();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to sync storyboard to timeline.');
    } finally {
      setSyncing(false);
    }
  };

  const updateItemField = <K extends keyof StoryboardItem>(
    itemId: string,
    field: K,
    value: StoryboardItem[K],
  ) => {
    setItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, [field]: value } : it)),
    );
  };

  const toggleFieldLock = (itemId: string, field: string) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const set = new Set(it.lockedFields || []);
        if (set.has(field)) set.delete(field);
        else set.add(field);
        return { ...it, lockedFields: Array.from(set) };
      }),
    );
  };

  const moveItem = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    const reindexed = copy.map((it, i) => ({ ...it, orderIndex: i }));
    setItems(reindexed);
  };

  const handleAddBlankScene = () => {
    const lastEnd = items.length > 0 ? items[items.length - 1].endSeconds : 0;
    const nextItem: StoryboardItem = {
      id: `sb_${Date.now()}`,
      orderIndex: items.length,
      sceneId: null,
      assetId: videoAssets[0]?.id ?? null,
      startSeconds: lastEnd,
      endSeconds: lastEnd + 5,
      summary: 'New production scene',
      narrationScript: '',
      onScreenText: '',
      suggestedGraphic: 'none',
      transition: 'cut',
      audioCue: '',
      estimatedDurationSeconds: 5,
      lockedFields: [],
      reviewRequired: false,
      narrationAssetId: null,
    };
    setItems([...items, nextItem]);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      {/* Header & Pipeline Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#27334D] pb-5">
        <div>
          <div className="text-xs text-[#91A2C0]">{project.title}</div>
          <h1 className="mt-0.5 font-display text-2xl font-bold text-[#F4F7FF]">
            AI Analysis & Director Storyboard
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {videoAssets.length > 0 ? (
            <select
              value={selectedVideoId}
              onChange={(e) => setSelectedVideoId(e.target.value)}
              className="rounded-xl border border-[#27334D] bg-[#11182B] px-3 py-2 text-xs text-[#F4F7FF]"
            >
              {videoAssets.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.originalFilename} ({formatTimecode(v.durationSeconds)})
                </option>
              ))}
            </select>
          ) : null}

          <button
            type="button"
            disabled={analyzing || videoAssets.length === 0}
            onClick={handleAnalyzeVideo}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#27334D] bg-[#151F35] px-4 py-2 text-xs font-medium text-[#F4F7FF] hover:bg-[#1E2B48] disabled:opacity-50 whitespace-nowrap"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#78A9FF]" />
            {analyzing ? 'Analyzing Footage...' : 'Analyze Footage'}
          </button>

          <button
            type="button"
            disabled={generating}
            onClick={handleGenerateStoryboard}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#78A9FF] px-4 py-2 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF] disabled:opacity-50 whitespace-nowrap"
          >
            <Wand2 className="h-3.5 w-3.5" />
            {generating ? 'Generating Plan...' : 'Generate AI Storyboard'}
          </button>
        </div>
      </div>

      {statusMsg ? (
        <div className="flex items-center gap-2 rounded-xl border border-[#47C6A5]/40 bg-[#47C6A5]/10 px-4 py-2.5 text-xs text-[#47C6A5]">
          <Check className="h-4 w-4" />
          <span>{statusMsg}</span>
        </div>
      ) : null}
      {errorMsg ? (
        <div className="flex items-center gap-2 rounded-xl border border-[#F07878]/40 bg-[#F07878]/10 px-4 py-2.5 text-xs text-[#F07878]">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {/* Video Scene Breakdown Results */}
      {latestAnalysis ? (
        <section className="space-y-3 rounded-2xl border border-[#27334D] bg-[#11182B] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#27334D] pb-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F4F7FF]">
                Extracted Scene Analysis (v{latestAnalysis.analysisVersion})
              </h2>
              <p className="text-xs text-[#91A2C0]">
                Model: {latestAnalysis.modelUsed} · {latestAnalysis.scenes.length} detected scenes
              </p>
            </div>
            {latestAnalysis.suggestedTitle ? (
              <div className="text-xs text-[#78A9FF]">
                Suggested title: {latestAnalysis.suggestedTitle}
              </div>
            ) : null}
          </div>

          {latestAnalysis.status === 'failed' ? (
            <div className="text-xs text-[#F07878]">{latestAnalysis.error}</div>
          ) : (
            <>
              {latestAnalysis.fullTranscript ? (
                <div className="rounded-xl border border-[#27334D] bg-[#0B1020] p-3.5 text-xs">
                  <div className="font-semibold text-[#78A9FF]">Verified Audio Transcript</div>
                  <p className="mt-1 whitespace-pre-wrap text-[#F4F7FF]">
                    {latestAnalysis.fullTranscript}
                  </p>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {latestAnalysis.scenes.map((sc) => (
                  <div
                    key={sc.id}
                    className="overflow-hidden rounded-xl border border-[#27334D] bg-[#0B1020]"
                  >
                    {sc.keyframeUrl ? (
                      <img
                        src={sc.keyframeUrl}
                        alt={sc.summary}
                        referrerPolicy="no-referrer"
                        className="h-32 w-full object-cover"
                      />
                    ) : null}
                    <div className="p-3 text-xs">
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-[#78A9FF]">
                        <span>
                          {formatTimecode(sc.startSeconds)} – {formatTimecode(sc.endSeconds)}
                        </span>
                        {sc.reviewRequired ? (
                          <span className="text-[#F2BE68]">Review Required</span>
                        ) : (
                          <span className="text-[#47C6A5]">{sc.confidence}</span>
                        )}
                      </div>
                      <div className="mt-1 font-medium text-[#F4F7FF]">{sc.summary}</div>
                      {sc.editorialNotes.length > 0 ? (
                        <div className="mt-1 text-[11px] text-[#91A2C0]">
                          {sc.editorialNotes[0]}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      ) : null}

      {/* Editable Storyboard Deck */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-lg font-semibold text-[#F4F7FF]">
              Director Storyboard
            </h2>
            {storyboards.length > 0 ? (
              <select
                value={selectedStoryboardIdx}
                onChange={(e) => setSelectedStoryboardIdx(Number(e.target.value))}
                className="rounded-xl border border-[#27334D] bg-[#11182B] px-3 py-1.5 font-mono text-xs text-[#F4F7FF]"
              >
                {storyboards.map((sb, idx) => (
                  <option key={sb.id} value={idx}>
                    Version {sb.version} ({sb.items.length} scenes)
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-xl border border-[#27334D] bg-[#11182B] px-2.5 py-1.5 text-xs">
              <Volume2 className="h-3.5 w-3.5 text-[#78A9FF]" />
              <select
                value={selectedVoice}
                onChange={(e) => setSelectedVoice(e.target.value as TtsVoiceName)}
                className="bg-transparent text-xs text-[#F4F7FF] focus:outline-none"
              >
                {TTS_VOICES.map((v) => (
                  <option key={v.name} value={v.name} className="bg-[#11182B]">
                    Voice: {v.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleAddBlankScene}
              className="rounded-xl border border-[#27334D] bg-[#11182B] px-3 py-2 text-xs text-[#F4F7FF] hover:bg-[#151F35]"
            >
              + Add Scene
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSaveManualEdits()}
              className="rounded-xl border border-[#27334D] bg-[#151F35] px-3.5 py-2 text-xs font-medium text-[#F4F7FF] hover:bg-[#1E2B48]"
            >
              {saving ? 'Saving...' : 'Save Storyboard'}
            </button>
            <button
              type="button"
              disabled={syncing || items.length === 0}
              onClick={handleSyncToTimeline}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#47C6A5] px-4 py-2 text-xs font-semibold text-[#0B1020] hover:bg-[#5CD4B5] disabled:opacity-50"
            >
              <Film className="h-3.5 w-3.5" />
              {syncing ? 'Syncing...' : 'Sync to Timeline'}
            </button>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="rounded-2xl border border-[#27334D] bg-[#11182B] px-6 py-12 text-center">
            <h3 className="font-display text-base font-semibold text-[#F4F7FF]">
              No storyboard scenes yet
            </h3>
            <p className="mt-1 text-xs text-[#91A2C0]">
              Upload video and click Analyze Footage first, or generate an AI storyboard directly from your project brief.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((item, idx) => {
              const narAsset = item.narrationAssetId
                ? assets.find((a) => a.id === item.narrationAssetId)
                : null;
              const lockedSet = new Set(item.lockedFields || []);

              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-[#27334D] bg-[#11182B] p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27334D] pb-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#151F35] font-mono text-xs font-bold text-[#78A9FF]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="font-mono text-xs tabular-nums text-[#91A2C0]">
                        {formatTimecode(item.startSeconds)} – {formatTimecode(item.endSeconds)} ·{' '}
                        <span className="text-[#F4F7FF]">{item.estimatedDurationSeconds}s</span>
                        {item.playbackSpeed && item.playbackSpeed !== 1 ? (
                          <span className="text-[#78A9FF]"> · {item.playbackSpeed}x</span>
                        ) : null}
                      </div>
                      {item.reviewRequired ? (
                        <span className="text-xs font-medium text-[#F2BE68]">· Review Needed</span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => moveItem(idx, -1)}
                        disabled={idx === 0}
                        aria-label="Move scene up"
                        className="rounded-lg border border-[#27334D] p-1.5 text-[#91A2C0] hover:text-[#F4F7FF] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveItem(idx, 1)}
                        disabled={idx === items.length - 1}
                        aria-label="Move scene down"
                        className="rounded-lg border border-[#27334D] p-1.5 text-[#91A2C0] hover:text-[#F4F7FF] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={regenItemId === item.id}
                        onClick={() => handleRegenerateItem(item.id, 'narration_only')}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#27334D] px-2.5 py-1.5 text-xs text-[#91A2C0] hover:text-[#F4F7FF]"
                      >
                        <RefreshCw className="h-3 w-3 text-[#78A9FF]" />
                        Regen Narration
                      </button>
                      <button
                        type="button"
                        disabled={regenItemId === item.id}
                        onClick={() => handleRegenerateItem(item.id, 'single_scene')}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#27334D] px-2.5 py-1.5 text-xs text-[#91A2C0] hover:text-[#F4F7FF]"
                      >
                        <Sparkles className="h-3 w-3 text-[#78A9FF]" />
                        Regen Scene
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="space-y-3">
                      <div>
                        <div className="flex items-center justify-between text-xs text-[#91A2C0]">
                          <span>Scene Summary</span>
                          <button
                            type="button"
                            onClick={() => toggleFieldLock(item.id, 'summary')}
                            className="inline-flex items-center gap-1 text-[11px] hover:text-[#F4F7FF]"
                          >
                            {lockedSet.has('summary') ? (
                              <Lock className="h-3 w-3 text-[#F2BE68]" />
                            ) : (
                              <Unlock className="h-3 w-3" />
                            )}
                            {lockedSet.has('summary') ? 'Locked' : 'Lock'}
                          </button>
                        </div>
                        <input
                          type="text"
                          value={item.summary}
                          onChange={(e) => updateItemField(item.id, 'summary', e.target.value)}
                          className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-xs text-[#F4F7FF]"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs text-[#91A2C0]">
                          <span>Narration Script</span>
                          <button
                            type="button"
                            onClick={() => toggleFieldLock(item.id, 'narrationScript')}
                            className="inline-flex items-center gap-1 text-[11px] hover:text-[#F4F7FF]"
                          >
                            {lockedSet.has('narrationScript') ? (
                              <Lock className="h-3 w-3 text-[#F2BE68]" />
                            ) : (
                              <Unlock className="h-3 w-3" />
                            )}
                            {lockedSet.has('narrationScript') ? 'Locked' : 'Lock'}
                          </button>
                        </div>
                        <textarea
                          rows={3}
                          value={item.narrationScript}
                          onChange={(e) =>
                            updateItemField(item.id, 'narrationScript', e.target.value)
                          }
                          className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-xs text-[#F4F7FF]"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          disabled={synthItemId === item.id || !item.narrationScript.trim()}
                          onClick={() => handleSynthesizeItem(item)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#151F35] px-3 py-1.5 text-xs font-medium text-[#78A9FF] hover:bg-[#1E2B48] disabled:opacity-40"
                        >
                          <Mic className="h-3.5 w-3.5" />
                          {synthItemId === item.id
                            ? 'Synthesizing WAV...'
                            : 'Synthesize Narration WAV'}
                        </button>
                        {narAsset ? (
                          <audio src={narAsset.streamUrl} controls className="h-8 max-w-[240px]" />
                        ) : null}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs text-[#91A2C0]">On-Screen Text</label>
                        <input
                          type="text"
                          value={item.onScreenText}
                          onChange={(e) =>
                            updateItemField(item.id, 'onScreenText', e.target.value)
                          }
                          className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-xs text-[#F4F7FF]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs text-[#91A2C0]">Duration (sec)</label>
                        <input
                          type="number"
                          min={0.5}
                          step={0.5}
                          value={item.estimatedDurationSeconds}
                          onChange={(e) =>
                            updateItemField(
                              item.id,
                              'estimatedDurationSeconds',
                              Math.max(0.5, Number(e.target.value) || 1),
                            )
                          }
                          className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 font-mono text-xs tabular-nums text-[#F4F7FF]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs text-[#91A2C0]">Motion Graphic</label>
                        <select
                          value={item.suggestedGraphic}
                          onChange={(e) =>
                            updateItemField(
                              item.id,
                              'suggestedGraphic',
                              e.target.value as MotionTemplateId | 'none',
                            )
                          }
                          className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-xs text-[#F4F7FF]"
                        >
                          <option value="none">None</option>
                          {MOTION_TEMPLATES.map((tpl) => (
                            <option key={tpl.id} value={tpl.id}>
                              {tpl.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs text-[#91A2C0]">Transition</label>
                        <select
                          value={item.transition}
                          onChange={(e) =>
                            updateItemField(
                              item.id,
                              'transition',
                              e.target.value as TransitionType,
                            )
                          }
                          className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-xs text-[#F4F7FF]"
                        >
                          <option value="cut">Hard Cut</option>
                          <option value="crossfade">Crossfade</option>
                          <option value="dip_black">Dip to Black</option>
                          <option value="slide_left">Slide Left</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs text-[#91A2C0]">Playback Speed (Slow-Mo)</label>
                        <select
                          value={String(item.playbackSpeed ?? 1)}
                          onChange={(e) => {
                            const nextSpeed = Number(e.target.value) || 1;
                            const srcSpan = Math.max(0.5, item.endSeconds - item.startSeconds);
                            updateItemField(item.id, 'playbackSpeed', nextSpeed);
                            updateItemField(
                              item.id,
                              'estimatedDurationSeconds',
                              Number((srcSpan / nextSpeed).toFixed(2)),
                            );
                          }}
                          className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 font-mono text-xs text-[#F4F7FF]"
                        >
                          {SPEED_PRESETS.map((sp) => (
                            <option key={sp.value} value={String(sp.value)}>
                              {sp.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs text-[#91A2C0]">Color Grade</label>
                        <select
                          value={item.colorGrade ?? 'cinema_teal_amber'}
                          onChange={(e) =>
                            updateItemField(
                              item.id,
                              'colorGrade',
                              e.target.value as ColorGradePreset,
                            )
                          }
                          className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-xs text-[#F4F7FF]"
                        >
                          {Object.values(COLOR_GRADE_PRESETS).map((cg) => (
                            <option key={cg.id} value={cg.id}>
                              {cg.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs text-[#91A2C0]">Framing & Camera</label>
                        <select
                          value={item.fitMode ?? 'cover'}
                          onChange={(e) =>
                            updateItemField(item.id, 'fitMode', e.target.value as FitMode)
                          }
                          className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-xs text-[#F4F7FF]"
                        >
                          <option value="contain">Fit Original Frame</option>
                          <option value="cover">Fill & Crop Frame</option>
                          <option value="slow_push">Cinematic Slow Push</option>
                        </select>
                      </div>

                      <div className="flex items-end gap-4 pb-1">
                        <label className="inline-flex items-center gap-2 text-xs text-[#91A2C0] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(item.letterbox)}
                            onChange={(e) =>
                              updateItemField(item.id, 'letterbox', e.target.checked)
                            }
                            className="h-3.5 w-3.5 accent-[#78A9FF]"
                          />
                          2.39:1 Bars
                        </label>
                        <label className="inline-flex items-center gap-2 text-xs text-[#91A2C0] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(item.vignette)}
                            onChange={(e) =>
                              updateItemField(item.id, 'vignette', e.target.checked)
                            }
                            className="h-3.5 w-3.5 accent-[#78A9FF]"
                          />
                          Vignette
                        </label>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-xs text-[#91A2C0]">Audio Cue / Music Note</label>
                        <input
                          type="text"
                          value={item.audioCue}
                          onChange={(e) => updateItemField(item.id, 'audioCue', e.target.value)}
                          className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-xs text-[#F4F7FF]"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
