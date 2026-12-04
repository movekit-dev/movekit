import {
  checkCoverage,
  createExerciseMediaResolver,
  createMoveKitClient,
  exerciseUrl,
  fetchCatalog,
  getExercise,
  getOpenApiSpec,
  links,
  listExercises,
  MoveKitError,
  type CoverageResult,
  type DeliveryListResponse,
  type Exercise,
  type ExerciseListItem,
  type ExerciseListResponse,
  type ResolvedExerciseMedia,
} from "../index.js";
import {
  importExercises,
  syncHostedExercises,
  type ImportExercisesResult,
  type SyncHostedResult,
} from "../importer.js";

async function typeCheckDemo() {
  const url: string = exerciseUrl("barbell-bench-press");
  const docsUrl: string = links.docs;
  void url;
  void docsUrl;

  const client = createMoveKitClient({ apiKey: null });
  const list: ExerciseListResponse = await client.listExercises({ q: "squat", muscle: "Quadriceps", access: "all", limit: 10 });
  const first: ExerciseListItem | undefined = list.data[0];
  if (first && first.access === "licensed") {
    const assets = first.assets;
    const deliveries: DeliveryListResponse = await client.getDownloadUrls(first);
    if (deliveries.data[0]) {
      const bytes: Uint8Array = await client.downloadDelivery(deliveries.data[0]);
      void bytes;
    }
    void assets;
  }

  const exRes = await getExercise("75", { apiKey: null });
  const ex: Exercise = exRes.data;
  void ex;

  const cov: CoverageResult = await checkCoverage(["Bench Press", "Pull Ups"], { apiKey: null });
  void cov.matchedCount;

  const cat = await fetchCatalog();
  void cat.count;

  const spec = await getOpenApiSpec();
  void spec;

  const listTop = await listExercises({ limit: 1 }, { apiKey: null });
  void listTop;

  const imp: ImportExercisesResult = await importExercises({ dryRun: true });
  void imp.wouldDownloadCount;

  const synced: SyncHostedResult = await syncHostedExercises({ apiKey: "mk_live_x", dryRun: true, csv: true });
  void synced.csvPath;

  const embeds = await client.listEmbeds({ limit: 50, include: "metadata" });
  void embeds.data[0]?.id;

  const resolver = createExerciseMediaResolver({ mode: "preview", catalog: cat });
  const media: ResolvedExerciseMedia = resolver.resolve("barbell-bench-press");
  void media.videoUrl;

  try {
    await client.getUsage();
  } catch (err) {
    if (err instanceof MoveKitError) {
      const retry: number | null = err.retryAfter;
      const purchaseUrl: string | undefined = err.purchase?.exerciseUrl;
      void retry;
      void purchaseUrl;
    }
  }
}

void typeCheckDemo;
