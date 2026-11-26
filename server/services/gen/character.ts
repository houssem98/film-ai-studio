import { getDb } from '../../db.ts';
import { resolveSafeStoragePath } from '../storage.ts';
import type { ShotSpec } from '../../../src/types/studio.ts';
import { buildShotPrompt } from './cameraPrompts.ts';
import type { GenSpec } from './provider.ts';

export interface CharacterProfile {
  description?: string;
  wardrobe: string;
  refImageAssetId: string;
}

// Ref image comes only from an image asset the owner holds — never a client-supplied path.
export function resolveCharacterImage(ownerId: string, assetId: string): string | null {
  const row = getDb()
    .prepare(`SELECT storage_object_path FROM media_assets WHERE id = ? AND owner_id = ? AND type = 'image'`)
    .get(assetId, ownerId) as { storage_object_path: string } | undefined;
  return row ? resolveSafeStoragePath(row.storage_object_path) : null;
}

export function buildCharacterShots(profile: CharacterProfile, refImage: string, shots: ShotSpec[], maxPromptChars: number): GenSpec[] {
  return shots.map((shot) => ({
    prompt: buildShotPrompt(
      {
        ...shot,
        subject: profile.description ? `${profile.description}, ${shot.subject}` : shot.subject,
        wardrobe: profile.wardrobe,
      },
      maxPromptChars,
    ),
    aspect: shot.aspect,
    duration: shot.duration,
    seed: shot.seed,
    refImage,
    refImageAssetId: profile.refImageAssetId,
  }));
}
