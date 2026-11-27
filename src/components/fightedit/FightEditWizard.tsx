import { useState } from 'react';
import type { AthleteEditPlan } from '../../types/studio.ts';
import { fightShotSpecs } from '../../utils/fightEdit.ts';

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
const post = <T,>(url: string, body: unknown) => call<T>(url, { method: 'POST', body: JSON.stringify(body) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function upload(projectId: string, file: File): Promise<string> {
  const form = new FormData();
  form.append('file', file);
  return (await call<{ asset: { id: string } }>(`/api/projects/${projectId}/media/upload`, { method: 'POST', body: form })).asset.id;
}

type Step = 'input' | 'planned' | 'generated' | 'done';

export function FightEditWizard() {
  const [name, setName] = useState('');
  const [brief, setBrief] = useState('');
  const [language, setLanguage] = useState('en');
  const [wardrobe, setWardrobe] = useState('black fight shorts, taped hands');
  const [files, setFiles] = useState<{ photo?: File; hook?: File; music?: File }>({});
  const [step, setStep] = useState<Step>('input');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [ids, setIds] = useState<{ project: string; photo: string; hook: string; music: string } | null>(null);
  const [plan, setPlan] = useState<AthleteEditPlan | null>(null);
  const [shotAssetIds, setShotAssetIds] = useState<string[]>([]);
  const [downloadUrl, setDownloadUrl] = useState('');

  const run = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const makePlan = run(async () => {
    if (!files.photo || !files.hook || !files.music) throw new Error('Add a fighter photo, a hook clip and a music track.');
    setStatus('Creating project and uploading media…');
    const { project } = await post<{ project: { id: string } }>('/api/projects', {
      title: `${name} — Fight Edit`,
      aspectRatio: '9:16',
      targetPlatform: 'vertical_short',
      targetDurationSeconds: 37,
    });
    const photo = await upload(project.id, files.photo);
    const hook = await upload(project.id, files.hook);
    const music = await upload(project.id, files.music);
    setIds({ project: project.id, photo, hook, music });
    setStatus('Director is writing the shot list…');
    setPlan((await post<{ plan: AthleteEditPlan }>(`/api/projects/${project.id}/fight-edit/plan`, { fighterName: name, brief, language })).plan);
    setStatus('');
    setStep('planned');
  });

  const generate = run(async () => {
    const { jobs } = await post<{ jobs: Array<{ id: string }> }>(`/api/projects/${ids!.project}/character-shots`, {
      character: { wardrobe, refImageAssetId: ids!.photo },
      shots: fightShotSpecs(plan!, `${name}, MMA fighter`),
    });
    const out: string[] = [];
    for (const [i, { id }] of jobs.entries()) {
      for (;;) {
        setStatus(`Generating shot ${i + 1} of ${jobs.length}…`);
        const { job } = await call<{ job: { status: string; assetId: string | null; error: string | null } }>(`/api/generations/${id}`);
        if (job.status === 'completed') {
          out.push(job.assetId!);
          break;
        }
        if (job.status === 'failed' || job.status === 'cancelled') throw new Error(job.error || `Shot ${i + 1} ${job.status}.`);
        await sleep(1000);
      }
    }
    setShotAssetIds(out);
    setStatus('');
    setStep('generated');
  });

  const render = run(async () => {
    setStatus('Assembling the timeline on the beat…');
    await post(`/api/projects/${ids!.project}/fight-edit/assemble`, { plan, hookAssetId: ids!.hook, musicAssetId: ids!.music, shotAssetIds });
    const { renderJob } = await post<{ renderJob: { id: string } }>(`/api/projects/${ids!.project}/renders`, {
      presetId: 'vertical_social',
      burnSubtitles: false,
    });
    for (;;) {
      const { renderJob: job } = await call<{ renderJob: { status: string; progress: number; error: string | null; downloadUrl: string | null } }>(
        `/api/renders/${renderJob.id}`,
      );
      if (job.status === 'completed') {
        setDownloadUrl(job.downloadUrl!);
        break;
      }
      if (job.status === 'failed' || job.status === 'cancelled') throw new Error(job.error || `Render ${job.status}.`);
      setStatus(`Rendering 1080×1920… ${Math.round(job.progress ?? 0)}%`);
      await sleep(1500);
    }
    setStatus('');
    setStep('done');
  });

  const field = 'w-full rounded-lg border border-white/10 bg-slate-900/70 px-3 py-2 text-sm text-slate-100';
  const button = 'rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-40';
  const fileInput = (key: 'photo' | 'hook' | 'music', label: string, accept: string) => (
    <label className="block text-xs text-slate-400">
      {label}
      <input
        id={`fe-${key}`}
        type="file"
        accept={accept}
        className="mt-1 block w-full text-sm text-slate-200"
        onChange={(e) => setFiles((f) => ({ ...f, [key]: e.target.files?.[0] }))}
      />
    </label>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6 text-slate-100">
      <header>
        <h1 className="text-2xl font-semibold">Fight Edit</h1>
        <p className="text-sm text-slate-400">Photo, hook clip and music in — a 37 s vertical cinematic athlete edit out.</p>
      </header>

      <section className="space-y-3 rounded-xl border border-white/10 p-4">
        <h2 className="font-medium">1 · Fighter and media</h2>
        <input id="fe-name" className={field} placeholder="Fighter name" value={name} onChange={(e) => setName(e.target.value)} />
        <textarea id="fe-brief" className={field} rows={3} placeholder="Brief (story, mood, fight)" value={brief} onChange={(e) => setBrief(e.target.value)} />
        <div className="grid gap-3 sm:grid-cols-2">
          <select id="fe-language" className={field} value={language} onChange={(e) => setLanguage(e.target.value)}>
            <option value="en">English captions</option>
            <option value="ar">Arabic captions</option>
            <option value="fr">French captions</option>
          </select>
          <input id="fe-wardrobe" className={field} placeholder="Wardrobe" value={wardrobe} onChange={(e) => setWardrobe(e.target.value)} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {fileInput('photo', 'Fighter photo', 'image/png,image/jpeg,image/webp')}
          {fileInput('hook', 'Hook clip (0–3 s)', 'video/mp4,video/quicktime')}
          {fileInput('music', 'Music', 'audio/mpeg,audio/wav')}
        </div>
        <button id="fe-plan" className={button} disabled={busy || !name || !brief || step !== 'input'} onClick={makePlan}>
          Write the shot list
        </button>
      </section>

      {plan ? (
        <section className="space-y-3 rounded-xl border border-white/10 p-4">
          <h2 className="font-medium">2 · Shot list</h2>
          <p className="text-sm italic text-slate-300">Hook: “{plan.hookText}”</p>
          <ol id="fe-shots" className="space-y-1 text-sm">
            {plan.shots.map((s, i) => (
              <li key={i} className="flex justify-between gap-4 border-b border-white/5 py-1">
                <span>
                  {i + 1}. {s.captionLine}
                </span>
                <span className="text-slate-400">
                  {s.duration.toFixed(1)} s · {s.cameraMove} · {s.transition}
                </span>
              </li>
            ))}
          </ol>
          <button id="fe-generate" className={button} disabled={busy || step !== 'planned'} onClick={generate}>
            Generate hero shots
          </button>
        </section>
      ) : null}

      {step === 'generated' || step === 'done' ? (
        <section className="space-y-3 rounded-xl border border-white/10 p-4">
          <h2 className="font-medium">3 · Assemble and render</h2>
          <button id="fe-render" className={button} disabled={busy || step !== 'generated'} onClick={render}>
            Cut on the beat and render
          </button>
          {downloadUrl ? (
            <a id="fe-download" className="ml-3 text-sm font-semibold text-amber-300 underline" href={downloadUrl}>
              Download MP4
            </a>
          ) : null}
        </section>
      ) : null}

      <p id="fe-status" className="text-sm text-slate-400">
        {status}
      </p>
      {error ? (
        <p id="fe-error" className="text-sm text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
