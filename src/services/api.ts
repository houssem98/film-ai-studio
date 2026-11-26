import type {
  ExportPresetId,
  MediaAsset,
  Project,
  RenderJob,
  SceneAnalysis,
  ServerHealth,
  Storyboard,
  StoryboardItem,
  TimelineClip,
  TimelineState,
  TimelineTrack,
  TtsVoiceName,
  UsageStats,
  User,
  UserQuotas,
} from '../types/studio.ts';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { error: text || `Request failed with status ${res.status}` };
  }

  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string' && data.error
        ? data.error
        : `Request failed (${res.status})`,
    );
  }
  return data as T;
}

export interface ProjectWorkspaceData {
  project: Project;
  timeline: TimelineState;
  assets: MediaAsset[];
  analyses: SceneAnalysis[];
  storyboards: Storyboard[];
  renderJobs: RenderJob[];
}

export const api = {
  getHealth(): Promise<ServerHealth> {
    return requestJson<ServerHealth>('/api/health');
  },

  getAccount(): Promise<{ user: User; quotas: UserQuotas; usage: UsageStats }> {
    return requestJson('/api/auth/me');
  },

  updateProfile(payload: { displayName?: string; defaultVoice?: TtsVoiceName }): Promise<{ user: User }> {
    return requestJson('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  switchAccount(payload: { email: string; displayName?: string }): Promise<{ user: User }> {
    return requestJson('/api/auth/switch', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listProjects(params?: { search?: string; status?: string }): Promise<{ projects: Project[] }> {
    const q = new URLSearchParams();
    if (params?.search) q.set('search', params.search);
    if (params?.status && params.status !== 'all') q.set('status', params.status);
    const qs = q.toString();
    return requestJson(`/api/projects${qs ? `?${qs}` : ''}`);
  },

  createProject(payload: {
    title: string;
    description?: string;
    targetPlatform?: Project['targetPlatform'];
    aspectRatio?: Project['aspectRatio'];
    targetDurationSeconds?: number;
    language?: string;
    creativeBrief?: string;
  }): Promise<{ project: Project }> {
    return requestJson('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getProjectWorkspace(projectId: string): Promise<ProjectWorkspaceData> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}`);
  },

  updateProject(projectId: string, payload: Partial<Project>): Promise<{ project: Project }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteProject(projectId: string): Promise<{ deleted: boolean }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    });
  },

  listMedia(params?: { projectId?: string; type?: string }): Promise<{ assets: MediaAsset[] }> {
    const q = new URLSearchParams();
    if (params?.projectId) q.set('projectId', params.projectId);
    if (params?.type && params.type !== 'all') q.set('type', params.type);
    const qs = q.toString();
    return requestJson(`/api/media${qs ? `?${qs}` : ''}`);
  },

  uploadMediaWithProgress(
    projectId: string,
    file: File,
    onProgress: (percent: number) => void,
  ): { promise: Promise<{ asset: MediaAsset; duplicate: boolean }>; abort: () => void } {
    const xhr = new XMLHttpRequest();
    const promise = new Promise<{ asset: MediaAsset; duplicate: boolean }>((resolve, reject) => {
      const formData = new FormData();
      formData.append('file', file);

      xhr.open('POST', `/api/projects/${encodeURIComponent(projectId)}/media/upload`, true);
      xhr.withCredentials = true;

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
        }
      };

      xhr.onload = () => {
        onProgress(100);
        try {
          const parsed = JSON.parse(xhr.responseText || '{}') as {
            asset?: MediaAsset;
            duplicate?: boolean;
            error?: string;
          };
          if (xhr.status >= 200 && xhr.status < 300 && parsed.asset) {
            resolve({ asset: parsed.asset, duplicate: Boolean(parsed.duplicate) });
          } else {
            reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
          }
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      };

      xhr.onerror = () => reject(new Error('Network error while uploading media.'));
      xhr.onabort = () => reject(new Error('Upload cancelled.'));
      xhr.send(formData);
    });

    return {
      promise,
      abort: () => xhr.abort(),
    };
  },

  deleteMedia(assetId: string): Promise<{ deleted: boolean }> {
    return requestJson(`/api/media/${encodeURIComponent(assetId)}`, {
      method: 'DELETE',
    });
  },

  detectAssetCrop(
    projectId: string,
    assetId: string,
  ): Promise<{ cropInsets: { top: number; right: number; bottom: number; left: number } }> {
    return requestJson(
      `/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(assetId)}/detect-crop`,
      { method: 'POST', body: JSON.stringify({}) },
    );
  },

  analyzeProjectVideo(projectId: string, assetId?: string): Promise<{ analysis: SceneAnalysis }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/analyze`, {
      method: 'POST',
      body: JSON.stringify({ assetId }),
    });
  },

  transcribeAsset(
    projectId: string,
    assetId: string,
  ): Promise<{ transcript: string; note?: string }> {
    return requestJson(
      `/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(assetId)}/transcribe`,
      { method: 'POST', body: JSON.stringify({}) },
    );
  },

  generateStoryboard(
    projectId: string,
    payload: {
      mode?: 'full' | 'single_scene' | 'narration_only';
      targetItemId?: string;
      storyboardId?: string;
    },
  ): Promise<{ storyboard: Storyboard }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/storyboard/generate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveStoryboard(
    projectId: string,
    payload: {
      storyboardId?: string;
      title?: string;
      status?: Storyboard['status'];
      items: StoryboardItem[];
    },
  ): Promise<{ storyboard: Storyboard }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/storyboard`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  syncStoryboardToTimeline(
    projectId: string,
    storyboardId?: string,
  ): Promise<{ timeline: TimelineState }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/storyboard/sync-timeline`, {
      method: 'POST',
      body: JSON.stringify({ storyboardId }),
    });
  },

  saveTimeline(
    projectId: string,
    payload: { tracks: TimelineTrack[]; clips: TimelineClip[] },
  ): Promise<{ timeline: TimelineState }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/timeline`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  synthesizeNarration(
    projectId: string,
    payload: {
      text: string;
      voiceName?: TtsVoiceName;
      style?: string;
      expressive?: boolean;
      storyboardId?: string;
      storyboardItemId?: string;
      label?: string;
    },
  ): Promise<{ asset: MediaAsset }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/narration/synthesize`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  previewVoice(payload: {
    voiceName: TtsVoiceName;
    sampleText?: string;
  }): Promise<{ mimeType: string; base64Audio: string }> {
    return requestJson('/api/narration/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listRenders(projectId?: string): Promise<{ renderJobs: RenderJob[] }> {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return requestJson(`/api/renders${qs}`);
  },

  startRender(
    projectId: string,
    payload: { presetId: ExportPresetId; burnSubtitles: boolean },
  ): Promise<{ renderJob: RenderJob }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/renders`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getRenderJob(jobId: string): Promise<{ renderJob: RenderJob }> {
    return requestJson(`/api/renders/${encodeURIComponent(jobId)}`);
  },

  cancelRenderJob(jobId: string): Promise<{ renderJob: RenderJob }> {
    return requestJson(`/api/renders/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
    });
  },

  retryRenderJob(jobId: string): Promise<{ renderJob: RenderJob }> {
    return requestJson(`/api/renders/${encodeURIComponent(jobId)}/retry`, {
      method: 'POST',
    });
  },

  listExports(): Promise<{ exports: Array<{ renderJob: RenderJob; asset: MediaAsset | null }> }> {
    return requestJson('/api/exports');
  },
};
