export interface GenSpec {
  prompt: string;
  aspect: '9:16' | '16:9' | '1:1';
  duration: number;
  seed: number;
  refImage?: string; // local file path, server-resolved only; required by image-to-video providers
  refImageAssetId?: string;
}

export interface GenerationProvider {
  id: string;
  maxPromptChars: number;
  costPerSecondUsd: number;
  // Seconds the provider will bill for this spec (e.g. Veo's 4 s minimum); default spec.duration.
  billedSeconds?(spec: GenSpec): number;
  submit(spec: GenSpec, outDir: string, signal?: AbortSignal): Promise<{ file: string }>;
}
