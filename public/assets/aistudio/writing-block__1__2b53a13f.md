# MASTER EXECUTION PROMPT — BUILD THE COMPLETE AI VIDEO PRODUCTION STUDIO

You are acting as a principal software architect, senior full-stack engineer, AI engineer, video-processing specialist, motion-graphics engineer, and product designer.

Your mission is to BUILD the complete AI Video Production Studio described in the uploaded file:

`AI_VIDEO_PRODUCTION_STUDIO_MASTER_SPEC.md`

Use the uploaded `studio-interface-concept.png` as the visual design reference.

**IMPORTANT: I am not asking for a prototype, a roadmap, a design proposal, or a static dashboard. I want you to implement the actual working application, including its backend, AI integrations, video editor, motion graphics, rendering pipeline, and final MP4 export.**

## 1. Execution rules

1. Inspect the entire existing codebase before changing anything.
2. Preserve existing working functionality and dependencies.
3. Read the complete uploaded master specification.
4. Build all milestones in the specified order.
5. Do not stop after Milestone 1.
6. Do not ask me to approve every implementation step.
7. Make sensible engineering decisions independently.
8. Do not replace actual functionality with mock data.
9. Do not create fake API responses or simulated rendering success.
10. Do not leave buttons, navigation items, or controls nonfunctional.
11. Do not claim something works unless you have tested it.
12. Continue implementing subsequent milestones after each milestone passes its tests.
13. If you encounter a limitation, implement the best real alternative and document the limitation.
14. If credentials or cloud infrastructure are missing, build the integration correctly, identify the exact configuration required, and continue with the other features.
15. Do not remove existing code simply to make implementation easier.

## 2. Required final product

The application must allow a user to:

- Create and manage video projects.
- Upload real video, audio, and image files.
- Extract video metadata and thumbnails.
- Analyze footage with a multimodal AI model.
- Generate timestamped scene breakdowns.
- Generate transcripts where speech exists.
- Generate an editable AI storyboard.
- Generate narration scripts.
- Generate narration audio using a configurable provider.
- Create and edit subtitles.
- Add motion graphics and animated titles.
- Use reusable animation templates.
- Edit footage through a multi-track timeline.
- Trim, reorder, and arrange clips.
- Preview the edited video.
- Mix narration, music, and sound effects.
- Render the complete composition.
- Export an actual MP4.
- Download the final video.
- Reopen projects and continue editing.

The first production workflow must work with uploaded footage even when generative-video services are unavailable.

## 3. Required technology

Use the following architecture, adapting it to the existing project where necessary:

- React + TypeScript frontend.
- Node.js backend.
- Gemini API for video understanding, storyboard generation, and script generation.
- Firebase Authentication.
- Firestore for persistent project data.
- Google Cloud Storage for media assets.
- FFmpeg for video and audio processing.
- PySceneDetect for scene detection.
- Remotion for programmatic motion graphics and video compositions.
- A separate background rendering worker.
- A persistent render-job system with progress tracking.

Keep all API keys and privileged credentials on the server.

Do not place long-running video-rendering operations inside ordinary synchronous API requests.

## 4. Implement every milestone

### Milestone 1 — Complete application foundation
Build the premium dashboard, navigation, authentication, project creation, project management, project workspace, persistent data, and settings.

### Milestone 2 — Real media ingestion
Build real uploads, secure storage, validation, progress, retries, thumbnails, metadata extraction, and media library.

### Milestone 3 — AI video understanding
Integrate the actual AI provider. Analyze real uploaded footage and generate timestamped scene summaries, transcripts where available, and editorial observations.

### Milestone 4 — AI director and storyboard
Generate an editable production plan, scene sequence, narration, titles, transitions, and graphics instructions. Preserve manual edits.

### Milestone 5 — Professional video editor
Implement a working video preview and multi-track timeline with clip selection, trimming, reordering, captions, audio tracks, graphics tracks, autosave, undo, and redo.

### Milestone 6 — Motion graphics engine
Integrate Remotion and implement real animated title sequences, lower thirds, chapter cards, statistics cards, timelines, split screens, subtitles, and closing credits.

### Milestone 7 — Audio production
Implement configurable text-to-speech, voice previews, narration, subtitle editing, music, sound effects, volume controls, fades, and audio mixing.

### Milestone 8 — Real rendering and export
Build a separate rendering worker using FFmpeg and Remotion. Combine the timeline, original footage, transitions, graphics, narration, subtitles, and audio into a final MP4.

Support:
- 16:9 landscape.
- 9:16 vertical.
- 1:1 square.
- 1080p.
- 4K when infrastructure supports it.

Implement render progress, error handling, retries, cancellation, output verification, secure storage, and download links.

### Milestone 9 — Production hardening
Implement ownership checks, private storage, quotas, upload limits, render concurrency controls, structured logs, monitoring, error recovery, and automated tests.

## 5. Non-negotiable rendering requirement

The final video must be a real playable MP4 file.

The rendering pipeline must:

1. Validate the project.
2. Load its saved timeline.
3. Retrieve authorized source assets.
4. Process and trim footage.
5. Render motion graphics.
6. Apply transitions.
7. Add narration.
8. Add subtitles.
9. Mix music and sound effects.
10. Encode the final video.
11. Verify the resulting file.
12. Upload the export to private storage.
13. Make the final video available for authorized download.

A preview is not an export.

A storyboard is not an export.

A fake progress bar is not rendering.

Only mark a render complete when the actual output file exists and passes verification.

## 6. Quality requirements

The application must have:

- Premium, consistent UI.
- Functional navigation.
- Responsive layouts.
- Persistent projects.
- Real backend integrations.
- Typed API contracts.
- Secure API-key management.
- Proper error handling.
- Loading and empty states.
- Background processing.
- Real video exports.
- Automated tests.
- No hardcoded sample content presented as real user results.

## 7. Autonomous execution strategy

Work through the milestones sequentially.

For each milestone:

1. Inspect the relevant existing code.
2. Implement the functionality.
3. Connect the required backend services.
4. Add error handling.
5. Run the application.
6. Run relevant unit and integration tests.
7. Fix failures.
8. Verify the actual user workflow.
9. Update the project documentation.
10. Move to the next milestone.

Do not stop merely because the frontend looks complete.

Do not stop after writing code without running tests.

Do not stop because one optional provider is unavailable. Implement a provider adapter and continue.

If you reach a platform, execution-time, or context limitation, save your progress, update a `BUILD_STATUS.md` file with completed work, remaining work, errors, and exact next steps, and resume from that file in the next execution.

## 8. Playwright end-to-end verification

Where Playwright is available, create and execute tests for:

- Creating a project.
- Uploading a real sample video.
- Opening the project.
- Viewing extracted metadata.
- Running AI analysis.
- Generating a storyboard.
- Editing timeline clips.
- Saving changes.
- Starting a render.
- Tracking render progress.
- Downloading the resulting MP4.
- Verifying the output file.

Use a short permitted test video for the initial end-to-end test.

Do not report a test as passed unless it was actually executed.

## 9. Final delivery requirements

When implementation is complete, provide:

1. Full application architecture.
2. List of implemented features.
3. Files and modules created or modified.
4. Database structure.
5. API endpoints.
6. Configured AI and media providers.
7. Required environment variables.
8. Deployment instructions.
9. Automated test results.
10. Known limitations.
11. Features that still require credentials or external infrastructure.
12. Evidence that a real video was rendered and exported.

## 10. Start execution now

Read the uploaded master specification and design reference.

Inspect the current repository.

Then begin implementation immediately.

**Do not respond with another roadmap. Do not merely generate a beautiful UI. Build the actual application, complete all milestones in sequence, run the tests, and deliver the working video-production system.**