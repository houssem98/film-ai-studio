# AI Video Production Studio — Master Specification for Google AI Studio

> **How to use:** Upload this Markdown file and the accompanying `studio-interface-concept.png` to your Google AI Studio project, then paste the **Kickoff Prompt** at the end into Build Mode. The image is an illustrative design reference, not a screenshot of an existing product.

![Illustrative AI video studio interface](studio-interface-concept.png)

## 1. Product objective

Build a professional AI-assisted video production web application. A user uploads footage, analyzes it, creates an editable storyboard, adds narration and motion graphics, edits a timeline, previews the composition, and exports a real MP4.

The first release must prioritize reliable production from **user-uploaded footage**. AI-generated supplementary video can be added later as an optional capability. The app must remain useful when a generative-video provider is unavailable.

### Core user journey

1. Create a project.
2. Upload video, audio, and image assets.
3. Extract metadata, thumbnails, audio, and scene boundaries.
4. Generate timestamped scene descriptions and transcript.
5. Generate an editable storyboard and narration script.
6. Edit scenes and clips on a multi-track timeline.
7. Add titles, captions, transitions, and motion graphics.
8. Preview the project.
9. Render a complete MP4 in a background worker.
10. Verify, store, and download the export.
11. Reopen the project and continue editing.

**Definition of success:** a real video file is produced and plays correctly. A storyboard, preview, mock render, or success toast is not a final export.

---

## 2. Visual direction and product experience

Create a premium creative workstation, not a generic admin dashboard.

### Layout

- Dark workspace background with restrained blue/teal accents.
- Persistent left navigation.
- Top bar with project name, save status, aspect ratio, and Export.
- Large central video preview.
- Right-side storyboard or contextual inspector.
- Bottom multi-track timeline.
- Responsive layout, prioritizing desktop editing.

### Suggested design tokens

| Token | Value |
|---|---|
| App background | `#0B1020` |
| Main surface | `#11182B` |
| Elevated surface | `#151F35` |
| Borders | `#27334D` |
| Primary text | `#F4F7FF` |
| Secondary text | `#91A2C0` |
| Accent | `#78A9FF` |
| Success | `#47C6A5` |
| Warning | `#F2BE68` |
| Error | `#F07878` |
| Panel radius | 14–18px |

Use accessible contrast, clear focus states, restrained shadows, and consistent spacing. Respect reduced-motion settings.

### Typography

Use a modern sans-serif. Suggested hierarchy:
- Page titles: 26–32px.
- Panel headings: 15–18px.
- Body: 13–15px.
- Metadata: 11–12px.

### Images and visual assets

Use:
- Thumbnails extracted from actual uploaded footage.
- Project covers selected or uploaded by the user.
- Generated supplementary images only when an image-generation provider is configured.
- Licensed stock assets with recorded provenance.

Never use random hotlinked images or imply that an illustrative/generated image is a frame from the user's source video.

### Image-generation prompts for optional in-app asset creation

**Project cover:**  
“Cinematic editorial documentary cover, atmospheric landscape at blue hour, dramatic natural light, sophisticated film still, negative space for title, no typography, no logos, 16:9.”

**Empty state:**  
“Minimal premium creative-studio illustration, floating film frames and subtle timeline, dark navy background, restrained blue and teal accents, clean geometric forms, no words, no logos, 16:9.”

**Chapter background:**  
“Elegant abstract cinematic background, soft directional light, subtle film grain, deep navy and muted steel-blue tones, uncluttered center area for white chapter typography, no text, no logos, 16:9.”

Save generated assets to project storage and record their source/provider and applicable usage terms.

---

## 3. Application pages

Build these real pages with working navigation:

1. **Dashboard** — recent projects, activity, create project.
2. **Projects** — searchable projects, status, last modified.
3. **Media Library** — video, audio, image, and generated assets.
4. **Video Studio** — preview, timeline, tracks, inspector.
5. **Storyboard** — scenes, narration, timing, visual plan.
6. **Templates** — motion graphics template library.
7. **Render Queue** — job status, progress, retry, cancel.
8. **Export History** — completed videos and metadata.
9. **Settings** — account, integrations, storage, usage.

No dead links, decorative controls, or buttons that pretend to work.

---

## 4. Project creation

Collect:
- Project name.
- Optional description.
- Target: YouTube, vertical short, square social, or custom.
- Aspect ratio.
- Target duration.
- Language.
- Optional creative brief.

Persist the project and open its workspace. Users must be able to return after refresh or sign-in.

---

## 5. Media upload and ingestion

Initially support:
- Video: MP4 and MOV.
- Audio: MP3 and WAV.
- Images: PNG, JPG, WebP.

Implement:
- Upload progress and cancellation.
- Resumable upload where supported.
- File size and type validation.
- Retry on failure.
- Private object storage.
- Thumbnail extraction.
- Metadata extraction.
- Duplicate detection where practical.

Extract:
- Duration.
- Width and height.
- Frame rate.
- Video codec.
- Audio presence and basic audio metadata.
- Thumbnail path.
- Processing status.

Do not load large source videos entirely into browser memory. Prefer direct/resumable uploads to object storage.

---

## 6. Video analysis

Use a server-side multimodal AI adapter (Gemini or another configured provider) for video understanding and editorial planning.

Use deterministic media tools for:
- Metadata extraction.
- Audio extraction.
- Scene detection.
- Thumbnail generation.
- Timecode calculations.

Analysis output should include:
- Timestamped scene boundaries.
- Short scene summaries.
- Transcript when speech is present.
- Chapter suggestions.
- Editorial notes.
- Suggested title and description.
- Review flags for uncertain observations.

### Accuracy rules

- Do not invent events, quotes, statistics, or dialogue.
- Keep timestamps attached to observations.
- Distinguish visible evidence from model inference.
- Mark uncertain or low-confidence content for human review.
- Do not claim a transcript exists if speech extraction failed.
- Preserve the original transcript for review.

### Example structured output

```json
{
  "projectId": "project_id",
  "assetId": "asset_id",
  "analysisVersion": 1,
  "scenes": [
    {
      "id": "scene_001",
      "startSeconds": 0,
      "endSeconds": 12,
      "summary": "Opening introduction",
      "transcript": "",
      "onScreenText": "Chapter One",
      "editorialNotes": ["Consider an opening title"],
      "reviewRequired": false
    }
  ]
}
```

This is a schema example, not actual analysis. Never return hardcoded sample content as the analysis of a real upload.

---

## 7. AI storyboard and director

Generate an editable storyboard with:
- Scene order.
- Start and end time.
- Scene summary.
- Narration script.
- On-screen text.
- Suggested graphic.
- Transition suggestion.
- Audio cue.
- Estimated duration.
- Review flag when needed.

Users can:
- Edit each field.
- Reorder scenes.
- Regenerate one scene.
- Regenerate narration only.
- Accept or reject suggestions.
- Preserve manual edits.
- Compare storyboard versions.

Do not overwrite unrelated user edits when one scene is regenerated.

---

## 8. Video editor

### Top bar
- Project title.
- Save state: Saving / Saved / Error.
- Undo / Redo.
- Aspect ratio.
- Preview quality.
- Export action.

### Left panel
- Media.
- Scenes.
- Audio.
- Graphics.
- Templates.

### Center
- Video preview.
- Play/pause.
- Timecode and duration.
- Frame stepping where practical.
- Preview quality selector.

### Right inspector
Contextual controls for the selected clip, audio, graphic, subtitle, transition, or project.

### Timeline tracks
- Main video.
- Video overlay.
- Narration.
- Music.
- Sound effects.
- Captions.
- Motion graphics.

### Timeline behavior
- Horizontal scrolling and zoom.
- Playhead and time ruler.
- Clip selection, movement, and trimming.
- Track mute and visibility.
- Snap-to-playhead/clip edge.
- Autosave.
- Undo and redo.
- Accurate time calculations.

Implement a dependable, bounded editing workflow first. Do not claim parity with a full professional non-linear editor.

---

## 9. Motion graphics engine

Use reusable templates with editable parameters. Remotion is the preferred option for React-driven compositions; keep the rendering layer behind an adapter so it can be replaced.

Release 1 templates:
1. Cinematic opening title.
2. Chapter introduction.
3. Lower third.
4. Quote card.
5. Statistics card.
6. Timeline graphic.
7. Split-screen comparison.
8. Subtitle style.
9. End card.
10. Credits.

Each template exposes text, font, size, position, colors, background, duration, entrance/exit animation, and optional media. Respect safe margins for all output aspect ratios.

Graphics must render to actual video frames; a browser-only overlay is not enough for the final export.

---

## 10. Narration and audio

Create a provider-independent text-to-speech adapter.

Features:
- Provider configuration.
- Voice and language selection.
- Voice preview.
- Editable script.
- Generate narration per scene.
- Regenerate one scene only.
- Subtitle generation and editing.
- Music and sound-effect tracks.
- Volume and fades.
- Final audio mix.

Track the origin and license metadata of audio assets. Do not imply generated audio or music is automatically cleared for commercial use.

---

## 11. Rendering and export

Rendering must run in a separate background worker. Never hold a normal API request open for a long render.

### Pipeline

```text
Export requested
    ↓
Validate project and timeline
    ↓
Create persistent render job
    ↓
Queue job
    ↓
Fetch authorized source assets
    ↓
Render video clips and graphics
    ↓
Mix narration, music, and effects
    ↓
Encode MP4
    ↓
Verify output
    ↓
Upload final file to private storage
    ↓
Mark complete and provide authorized download
```

### Export presets

| Preset | Dimensions | Ratio |
|---|---:|---:|
| YouTube HD | 1920×1080 | 16:9 |
| Vertical social | 1080×1920 | 9:16 |
| Square social | 1080×1080 | 1:1 |
| UHD master | 3840×2160 | 16:9 |

UHD export is conditional on worker capacity and source quality.

### Job states

`queued`, `validating`, `preparing_assets`, `rendering`, `mixing_audio`, `encoding`, `verifying`, `uploading`, `completed`, `failed`, `cancelled`.

Persist job ID, project ID, owner ID, timeline version, export settings, progress, current stage, timestamps, error details, and output asset ID.

Implement retry-safe execution, cancellation, worker timeouts, structured logs, progress updates, output verification, temporary-file cleanup, and concurrency limits.

A job is complete only after the output file exists and has passed verification.

---

## 12. Recommended architecture

Adapt to the existing repository. Do not replace working code without a reason.

| Layer | Recommended technology |
|---|---|
| Frontend | React + TypeScript |
| Styling | Existing system or Tailwind CSS |
| Backend | Node.js |
| AI | Gemini API through server-side adapter |
| Database | Firestore |
| Authentication | Firebase Authentication |
| Storage | Google Cloud Storage |
| Media processing | FFmpeg |
| Scene detection | PySceneDetect |
| Motion graphics | Remotion |
| Background worker | Cloud Run worker or equivalent |
| Job tracking | Persistent job records + queue adapter |
| Monitoring | Structured logs and error reporting |

Suggested modules:

```text
src/
  app/
  components/
    dashboard/
    editor/
    timeline/
    storyboard/
    media/
    render/
    graphics/
  features/
    projects/
    uploads/
    analysis/
    storyboard/
    editing/
    narration/
    exports/
  services/
    api/
    auth/
    storage/
    ai/
    media/
    rendering/
  types/
  utils/

server/
  routes/
  middleware/
  services/
  workers/
  queues/
  providers/
  validation/

render-worker/
  compositions/
  templates/
  ffmpeg/
  jobs/

tests/
  unit/
  integration/
  e2e/
```

Do not add extra infrastructure until the first end-to-end workflow works.

---

## 13. Data model

Create typed, validated records.

### User
`id`, `email`, `displayName`, `createdAt`.

### Project
`id`, `ownerId`, `title`, `description`, `status`, `targetPlatform`, `aspectRatio`, `targetDurationSeconds`, `language`, `createdAt`, `updatedAt`.

### MediaAsset
`id`, `projectId`, `ownerId`, `type`, `storageObjectPath`, `originalFilename`, `mimeType`, `sizeBytes`, `durationSeconds`, `width`, `height`, `frameRate`, `thumbnailObjectPath`, `processingStatus`, `createdAt`.

### Scene
`id`, `projectId`, `assetId`, `startSeconds`, `endSeconds`, `summary`, `transcript`, `editorialNotes`, `reviewRequired`, `analysisVersion`.

### Storyboard
`id`, `projectId`, `version`, `title`, `status`, `createdAt`, `updatedAt`.

### TimelineTrack
`id`, `projectId`, `type`, `name`, `order`, `muted`, `visible`.

### TimelineClip
`id`, `projectId`, `trackId`, `assetId`, `startOnTimelineSeconds`, `sourceInSeconds`, `sourceOutSeconds`, `durationSeconds`, `properties`.

### RenderJob
`id`, `projectId`, `ownerId`, `timelineVersion`, `status`, `progress`, `exportSettings`, `outputAssetId`, `error`, `createdAt`, `updatedAt`.

Enforce ownership server-side on every project, asset, and render operation.

---

## 14. API contracts

Implement typed, validated operations:
- Create/list/get/update/delete project.
- Create upload session and complete upload.
- Get asset metadata.
- Request analysis and get analysis status.
- Generate/update storyboard.
- Update timeline.
- Create render job.
- Get render status.
- Cancel render.
- List exports.
- Get authorized download link.

Never trust a client-supplied project ID or storage path without checking ownership.

---

## 15. Security and privacy

- Keep API keys and privileged credentials server-side.
- Use private object storage.
- Use short-lived signed URLs where appropriate.
- Validate file type, size, and content where practical.
- Prevent path traversal.
- Check ownership on every operation.
- Avoid logging secrets or private media contents.
- Support project and asset deletion.
- Set retention rules for temporary render files.
- Protect worker endpoints.
- Add rate limits and quotas.

---

## 16. Cost controls

Track:
- Storage bytes.
- Source duration.
- AI requests and estimated usage.
- Generated speech duration.
- Render duration.
- Export resolution.
- Worker compute time.
- Failed and retried jobs.

Implement maximum upload size, maximum project duration, per-user render concurrency, queueing, usage display, configurable quotas, and admin-visible failures. Do not promise unlimited processing.

---

## 17. Testing and definition of done

### Project management
- Create, edit, reopen, delete.
- Verify persistence after refresh.
- Verify user ownership.

### Upload
- Upload a valid real video.
- Reject unsupported files.
- Show progress.
- Recover from failure.
- Generate real metadata and thumbnail.

### Analysis
- Analyze a real upload.
- Return timestamped scenes.
- Handle provider errors honestly.
- Never fabricate analysis.

### Storyboard
- Generate from analysis.
- Edit a scene.
- Regenerate one scene.
- Preserve unrelated edits.

### Timeline
- Add clips and tracks.
- Move and trim clips.
- Edit graphics and text.
- Save and reopen.
- Verify time calculations.

### Rendering
- Render a short real project.
- Verify MP4 container.
- Verify dimensions and duration.
- Verify audio when expected.
- Check synchronization.
- Play the exported file.
- Retry a failed job safely.

### End-to-end acceptance test
A user uploads a short video, analyzes it, creates a storyboard, edits the timeline, renders a real MP4, downloads it, and reopens the project. Every stage must use real functionality.

---

## 18. Implementation phases

### Milestone 1 — Foundation
Inspect repository, build navigation/dashboard, project creation/list/workspace, typed models, persistence, loading/error/empty states.

**Done when:** a user can create and reopen a persistent project.

### Milestone 2 — Upload
Implement private storage, upload progress, validation, metadata, thumbnails, media library.

**Done when:** a real video can be uploaded and inspected.

### Milestone 3 — Analysis
Integrate AI provider, scene breakdown, transcript, timestamps, status and error handling.

**Done when:** real footage produces reviewable scene data.

### Milestone 4 — Storyboard
Generate and edit scenes, script, timing, versioning, partial regeneration.

**Done when:** storyboard changes persist.

### Milestone 5 — Timeline
Implement preview, tracks, clip trimming/reordering, captions, graphics, autosave, undo/redo.

**Done when:** a valid edit can be saved and reopened.

### Milestone 6 — Motion graphics
Integrate Remotion, templates, editable parameters, preview and composition tests.

**Done when:** graphics render into actual video frames.

### Milestone 7 — Audio
Integrate TTS adapter, narration, subtitles, music/effects, mixing.

**Done when:** audio tracks can be previewed and included in rendering.

### Milestone 8 — Rendering
Implement worker, queue, FFmpeg pipeline, MP4 output, verification, secure export.

**Done when:** a real final video is downloadable.

### Milestone 9 — Production hardening
Security review, quotas, monitoring, failure recovery, concurrency tests, deployment documentation.

**Done when:** expected failures do not lose projects or falsely report success.

---

## 19. What not to do

- Do not build a static dashboard and call it an editor.
- Do not hardcode fake AI analysis.
- Do not label a preview as a final export.
- Do not send entire large videos to a model unnecessarily.
- Do not expose API keys in frontend code.
- Do not render long videos in a synchronous API request.
- Do not regenerate the whole project when one scene changes.
- Do not rely on random remote image URLs.
- Do not claim commercial licensing without checking asset terms.
- Do not build advanced generative video before upload, editing, and export work.

---

# 20. Kickoff prompt — paste this into Google AI Studio Build Mode

Read the entire uploaded `AI_VIDEO_PRODUCTION_STUDIO_MASTER_SPEC.md` and use `studio-interface-concept.png` as the visual reference.

Act as a principal engineer and implement **Milestone 1 only**.

1. Inspect the existing project and preserve useful working code.
2. Build the premium responsive dashboard, project list, create-project flow, and project workspace shell.
3. Establish typed project models and real persistence.
4. Implement working navigation, buttons, loading states, empty states, and errors.
5. Use the supplied image as a design reference, not as a background screenshot.
6. Do not implement fake upload, AI analysis, or rendering features in this milestone.
7. Run the application and available tests. Fix failures before reporting completion.

At the end, report:
- Files created and modified.
- Features actually working.
- Features still incomplete or mocked.
- Required environment variables and cloud setup.
- Commands used to test.
- Actual test results.
- The exact next milestone.

Do not stop at a plan. Implement Milestone 1 in the existing project.
