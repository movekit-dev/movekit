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
  includeSample?: boolean;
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

export interface SyncHostedOptions {
  apiKey?: string | null;
  baseUrl?: string;
  dir?: string;
  csv?: boolean | string;
  limit?: number;
  slugs?: string[];
  dryRun?: boolean;
  via?: string;
  cwd?: string;
  fetch?: typeof globalThis.fetch;
}

export interface SyncHostedResult {
  dryRun: boolean;
  mode: "hosted";
  account: string;
  catalogRevision: string;
  dir: string;
  exerciseCount: number;
  csvPath: string | null;
}

export declare function resolveApiKey(cwd?: string): { value: string; source: string };
export declare function importExercises(options?: ImportExercisesOptions): Promise<ImportExercisesResult>;
export declare function syncHostedExercises(options?: SyncHostedOptions): Promise<SyncHostedResult>;
