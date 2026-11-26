import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import { config, ensureStorageDirectories } from './config.ts';

let dbInstance: Database.Database | null = null;

export function closeDb(): void {
  dbInstance?.close();
  dbInstance = null;
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  ensureStorageDirectories();
  const db = new Database(config.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      default_voice TEXT NOT NULL DEFAULT 'Kore',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      target_platform TEXT NOT NULL DEFAULT 'youtube',
      aspect_ratio TEXT NOT NULL DEFAULT '16:9',
      target_duration_seconds INTEGER NOT NULL DEFAULT 60,
      language TEXT NOT NULL DEFAULT 'en',
      creative_brief TEXT NOT NULL DEFAULT '',
      cover_asset_id TEXT,
      timeline_version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      storage_object_path TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      duration_seconds REAL NOT NULL DEFAULT 0,
      width INTEGER NOT NULL DEFAULT 0,
      height INTEGER NOT NULL DEFAULT 0,
      frame_rate REAL NOT NULL DEFAULT 0,
      video_codec TEXT,
      audio_codec TEXT,
      has_audio INTEGER NOT NULL DEFAULT 0,
      thumbnail_object_path TEXT,
      processing_status TEXT NOT NULL DEFAULT 'processing',
      processing_error TEXT,
      origin_metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scene_analyses (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
      analysis_version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL,
      model_used TEXT NOT NULL,
      full_transcript TEXT NOT NULL DEFAULT '',
      suggested_title TEXT NOT NULL DEFAULT '',
      suggested_description TEXT NOT NULL DEFAULT '',
      chapter_suggestions TEXT NOT NULL DEFAULT '[]',
      scenes_json TEXT NOT NULL DEFAULT '[]',
      error TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS storyboards (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      version INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      items_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS timelines (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      version INTEGER NOT NULL DEFAULT 1,
      tracks_json TEXT NOT NULL DEFAULT '[]',
      clips_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS render_jobs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      timeline_version INTEGER NOT NULL,
      status TEXT NOT NULL,
      progress INTEGER NOT NULL DEFAULT 0,
      stage_message TEXT NOT NULL DEFAULT 'Queued',
      export_settings_json TEXT NOT NULL,
      output_asset_id TEXT,
      verification_report_json TEXT,
      error TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS generation_jobs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      status TEXT NOT NULL,
      spec_json TEXT NOT NULL,
      cost_usd REAL NOT NULL DEFAULT 0,
      started_at TEXT,
      output_asset_id TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Append-only committed generation spend; survives project/job deletion (no project FK).
    CREATE TABLE IF NOT EXISTS generation_spend (
      job_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      cost_usd REAL NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS usage_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT,
      event_type TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_assets_project ON media_assets(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_analyses_project ON scene_analyses(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_storyboards_project ON storyboards(project_id, version DESC);
    CREATE INDEX IF NOT EXISTS idx_renders_project ON render_jobs(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_renders_status ON render_jobs(status, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_generations_status ON generation_jobs(status, created_at ASC);
  `);

  // generation_jobs predates cost_usd / started_at on DBs created between G2 and K2.
  const genCols = (db.prepare(`PRAGMA table_info(generation_jobs)`).all() as Array<{ name: string }>).map((c) => c.name);
  if (!genCols.includes('cost_usd')) db.exec(`ALTER TABLE generation_jobs ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0`);
  if (!genCols.includes('started_at')) db.exec(`ALTER TABLE generation_jobs ADD COLUMN started_at TEXT`);
  db.exec(
    `INSERT OR IGNORE INTO generation_spend (job_id, owner_id, cost_usd, created_at)
     SELECT id, owner_id, cost_usd, created_at FROM generation_jobs`,
  );

  seedDefaultUser(db);
  dbInstance = db;
  return db;
}

function seedDefaultUser(db: Database.Database): void {
  const existing = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string } | undefined;
  if (existing) return;

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, email, display_name, default_voice, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run('user_studio_default', 'producer@frameforge.studio', 'Studio Producer', 'Kore', now);
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function recordUsageEvent(
  userId: string,
  eventType: 'ai_request' | 'tts_seconds' | 'render_seconds' | 'render_failed' | 'render_retried' | 'generation_seconds',
  amount: number,
  projectId?: string,
  meta: Record<string, unknown> = {},
): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO usage_events (id, user_id, project_id, event_type, amount, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    newId('use'),
    userId,
    projectId ?? null,
    eventType,
    amount,
    JSON.stringify(meta),
    new Date().toISOString(),
  );
}
