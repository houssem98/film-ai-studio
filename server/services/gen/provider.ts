export interface GenSpec {
  prompt: string;
  aspect: '9:16' | '16:9' | '1:1';
  duration: number;
  seed: number;
  refImage?: string; // local file path; required by image-to-video providers
}

export interface GenerationProvider {
  id: string;
  maxPromptChars: number;
  costPerSecondUsd: number;
  submit(spec: GenSpec, outDir: string, signal?: AbortSignal): Promise<{ file: string }>;
}
