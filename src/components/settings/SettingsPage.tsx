import { useState } from 'react';
import { CheckCircle2, UserCheck, Volume2 } from 'lucide-react';
import { TTS_VOICES } from '../../constants/templates.ts';
import { api } from '../../services/api.ts';
import type {
  ServerHealth,
  TtsVoiceName,
  UsageStats,
  User,
  UserQuotas,
} from '../../types/studio.ts';
import { formatBytes, formatDurationCompact } from '../../utils/timecode.ts';

interface SettingsPageProps {
  user: User | null;
  quotas: UserQuotas | null;
  usage: UsageStats | null;
  health: ServerHealth | null;
  onRefreshAccount: () => Promise<void>;
}

export function SettingsPage({
  user,
  quotas,
  usage,
  health,
  onRefreshAccount,
}: SettingsPageProps) {
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [defaultVoice, setDefaultVoice] = useState<TtsVoiceName>(user?.defaultVoice || 'Kore');
  const [savingProfile, setSavingProfile] = useState(false);
  const [switchEmail, setSwitchEmail] = useState('');
  const [switchName, setSwitchName] = useState('');
  const [switching, setSwitching] = useState(false);
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setMessage(null);
    setError(null);
    try {
      await api.updateProfile({ displayName, defaultVoice });
      await onRefreshAccount();
      setMessage('Workspace profile updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSwitchAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!switchEmail.trim()) return;
    setSwitching(true);
    setMessage(null);
    setError(null);
    try {
      await api.switchAccount({ email: switchEmail.trim(), displayName: switchName.trim() });
      setSwitchEmail('');
      setSwitchName('');
      await onRefreshAccount();
      setMessage('Switched active studio workspace account.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch account.');
    } finally {
      setSwitching(false);
    }
  };

  const handlePreviewVoice = async () => {
    setPreviewingVoice(true);
    setError(null);
    try {
      const res = await api.previewVoice({ voiceName: defaultVoice });
      const audio = new Audio(`data:${res.mimeType};base64,${res.base64Audio}`);
      await audio.play();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice preview failed.');
    } finally {
      setPreviewingVoice(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6 lg:p-8">
      <div className="border-b border-[#27334D] pb-5">
        <h1 className="font-display text-2xl font-bold text-[#F4F7FF]">Settings & Quotas</h1>
        <p className="mt-1 text-sm text-[#91A2C0]">
          Workspace profile, narration defaults, server capabilities, and storage/compute limits.
        </p>
      </div>

      {message ? (
        <div className="rounded-xl border border-[#47C6A5]/40 bg-[#47C6A5]/10 px-4 py-2.5 text-xs text-[#47C6A5]">
          {message}
        </div>
      ) : null}
      {error ? (
        <div className="rounded-xl border border-[#F07878]/40 bg-[#F07878]/10 px-4 py-2.5 text-xs text-[#F07878]">
          {error}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Profile & TTS defaults */}
        <form
          onSubmit={handleSaveProfile}
          className="space-y-4 rounded-2xl border border-[#27334D] bg-[#11182B] p-5"
        >
          <h2 className="font-display text-base font-semibold text-[#F4F7FF]">
            Producer Profile & Voice
          </h2>
          <div>
            <div className="text-xs text-[#91A2C0]">Active Account Email</div>
            <div className="mt-1 font-mono text-xs text-[#F4F7FF]">{user?.email || '—'}</div>
          </div>
          <div>
            <label className="block text-xs text-[#91A2C0]">Display Name</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-sm text-[#F4F7FF]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#91A2C0]">Default Narration Voice</label>
            <div className="mt-1 flex items-center gap-2">
              <select
                value={defaultVoice}
                onChange={(e) => setDefaultVoice(e.target.value as TtsVoiceName)}
                className="flex-1 rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-sm text-[#F4F7FF]"
              >
                {TTS_VOICES.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.label} — {v.character}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={previewingVoice}
                onClick={handlePreviewVoice}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#27334D] bg-[#151F35] px-3 py-2 text-xs font-medium text-[#F4F7FF] hover:bg-[#1E2B48]"
              >
                <Volume2 className="h-3.5 w-3.5 text-[#78A9FF]" />
                {previewingVoice ? 'Playing...' : 'Preview'}
              </button>
            </div>
          </div>
          <button
            type="submit"
            disabled={savingProfile}
            className="rounded-xl bg-[#78A9FF] px-4 py-2 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF]"
          >
            {savingProfile ? 'Saving...' : 'Save Preferences'}
          </button>
        </form>

        {/* Account switcher / ownership isolation */}
        <form
          onSubmit={handleSwitchAccount}
          className="space-y-4 rounded-2xl border border-[#27334D] bg-[#11182B] p-5"
        >
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-[#78A9FF]" />
            <h2 className="font-display text-base font-semibold text-[#F4F7FF]">
              Switch or Create Workspace User
            </h2>
          </div>
          <p className="text-xs text-[#91A2C0]">
            Projects, private uploads, and exported MP4s are strictly scoped to the active workspace session.
          </p>
          <div>
            <label className="block text-xs text-[#91A2C0]">Email Address</label>
            <input
              type="email"
              required
              value={switchEmail}
              onChange={(e) => setSwitchEmail(e.target.value)}
              placeholder="editor@studio.org"
              className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-sm text-[#F4F7FF]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#91A2C0]">Display Name (for new account)</label>
            <input
              type="text"
              value={switchName}
              onChange={(e) => setSwitchName(e.target.value)}
              placeholder="Lead Editor"
              className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-sm text-[#F4F7FF]"
            />
          </div>
          <button
            type="submit"
            disabled={switching}
            className="rounded-xl border border-[#27334D] bg-[#151F35] px-4 py-2 text-xs font-medium text-[#F4F7FF] hover:bg-[#1E2B48]"
          >
            {switching ? 'Switching...' : 'Switch Session'}
          </button>
        </form>
      </div>

      {/* Server capabilities & Usage quotas */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-3 rounded-2xl border border-[#27334D] bg-[#11182B] p-5">
          <h2 className="font-display text-base font-semibold text-[#F4F7FF]">
            Server Pipeline Capabilities
          </h2>
          <div className="divide-y divide-[#27334D] text-xs">
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#91A2C0]">FFmpeg Media Engine</span>
              <span className="inline-flex items-center gap-1.5 font-mono text-[#47C6A5]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {health?.ffmpegAvailable ? `Active (${health.ffmpegVersion})` : 'Unavailable'}
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#91A2C0]">Server AI Provider (Gemini)</span>
              <span
                className={`font-mono ${
                  health?.geminiConfigured ? 'text-[#47C6A5]' : 'text-[#F2BE68]'
                }`}
              >
                {health?.geminiConfigured ? 'Configured in Server Env' : 'Configure in Secrets Panel'}
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#91A2C0]">Multimodal & Director Model</span>
              <span className="font-mono text-[#F4F7FF]">{health?.models.analysis || 'gemini-4-hydrogen'}</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#91A2C0]">Speech Transcription & TTS</span>
              <span className="font-mono text-[#F4F7FF]">
                {health?.models.transcription || 'gemini-3.5-transcribe'} · {health?.models.ttsStandard || 'gemini-3.8-flash-lite-tts'}
              </span>
            </div>
          </div>
        </div>

        <div className="space-y-3 rounded-2xl border border-[#27334D] bg-[#11182B] p-5">
          <h2 className="font-display text-base font-semibold text-[#F4F7FF]">
            Usage & Quota Telemetry
          </h2>
          <div className="divide-y divide-[#27334D] text-xs">
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#91A2C0]">Private Vault Storage</span>
              <span className="font-mono tabular-nums text-[#F4F7FF]">
                {usage ? formatBytes(usage.storageBytes) : '0 B'} /{' '}
                {quotas ? formatBytes(quotas.maxStorageBytes) : '10 GB'}
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#91A2C0]">Ingested Source Duration</span>
              <span className="font-mono tabular-nums text-[#F4F7FF]">
                {usage ? formatDurationCompact(usage.totalSourceDurationSeconds) : '0m 00s'}
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#91A2C0]">AI Requests / TTS Synthesized</span>
              <span className="font-mono tabular-nums text-[#F4F7FF]">
                {usage?.aiRequestCount ?? 0} calls · {usage?.ttsGeneratedSeconds ?? 0}s audio
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#91A2C0]">Render Compute / Retries</span>
              <span className="font-mono tabular-nums text-[#F4F7FF]">
                {usage?.renderComputeSeconds ?? 0}s · {usage?.retriedRenderCount ?? 0} retries ·{' '}
                {usage?.failedRenderCount ?? 0} failed
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
