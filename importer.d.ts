export interface ImportProgressEvent {
  type: "downloaded";
  exercise: string;
  assetId: string;
  downloaded: number;
  total: number;
  bytes: number;
}

export interface ImportExercisesOptions {
  apiKey?: string | null;
  baseUrl?: string;
  dir?: string;
  assetsDir?: string;
  limit?: number;
  slugs?: string[];
  dryRun?: boolean;
  via?: string;
  replaceImport?: boolean;
  cwd?: string;
  fetch?: typeof globalThis.fetch;
  onProgress?: (event: ImportProgressEvent) => void;
}

export interface ImportExercisesResult {
  dryRun: boolean;
  mode: "sample" | "account";
  account: string;
  catalogRevision: string;
  dir: string;
  assetsDir: string;
  exerciseCount: number;
  alreadyPresentCount: number;
  wouldDownloadCount: number;
  bytesToDownload: number;
  downloadedCount: number;
  skippedCount: number;
  bytesDownloaded: number;
}

export declare function resolveApiKey(cwd?: string): { value: string; source: string };
export declare function importExercises(options?: ImportExercisesOptions): Promise<ImportExercisesResult>;
