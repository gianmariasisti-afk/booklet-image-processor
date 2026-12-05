import {
  createCroppedImage,
  createDescription,
  deleteUploadResults,
  getUploadById,
  getUploadIdsByStatus,
  incrementImagesProcessed,
  updateCroppedImageStatus,
  updateUpload,
} from "./db";
import { analyzePage, cropImageRegion, describeRegion, prepareImage, type DetectedRegion, type PreparedImage } from "./imageProcessing";
import { storageDelete, storagePut, storageReadBuffer } from "./storage";
import { notifyOwner } from "./_core/notification";
import { ENV } from "./_core/env";

/** Runs at most `limit` async tasks at once. */
export function createLimiter(limit: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    if (active >= limit) return;
    const run = queue.shift();
    if (run) {
      active++;
      run();
    }
  };
  return function schedule<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      queue.push(() => {
        task()
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
      });
      next();
    });
  };
}

const uploadLimiter = createLimiter(ENV.maxConcurrentUploads);
const inFlight = new Map<number, Promise<void>>();

/**
 * Queues an upload for processing. Returns the existing job if it is already queued or
 * running, so double clicks and retries never process the same upload twice.
 */
export function enqueueUpload(uploadId: number): Promise<void> {
  const existing = inFlight.get(uploadId);
  if (existing) return existing;
  const job = uploadLimiter(() => processUpload(uploadId)).finally(() => inFlight.delete(uploadId));
  inFlight.set(uploadId, job);
  return job;
}

export function isUploadInFlight(uploadId: number): boolean {
  return inFlight.has(uploadId);
}

/** Waits for every queued job; used for graceful shutdown and tests. */
export async function drainQueue(): Promise<void> {
  await Promise.allSettled(Array.from(inFlight.values()));
}

/**
 * Jobs live in memory, so a restart loses them. Re-queue anything left pending or
 * processing by the previous run.
 */
export function resumeInterruptedUploads(): number {
  const ids = getUploadIdsByStatus(["pending", "processing"]);
  for (const id of ids) {
    enqueueUpload(id).catch((err) => console.error(`[Processing] Resume of ${id} failed:`, err));
  }
  return ids.length;
}

async function processRegion(
  uploadId: number,
  userId: number,
  page: PreparedImage,
  pageText: string,
  region: DetectedRegion,
  index: number
): Promise<boolean> {
  try {
    return await cropAndDescribe(uploadId, userId, page, pageText, region, index);
  } finally {
    incrementImagesProcessed(uploadId);
  }
}

async function cropAndDescribe(
  uploadId: number,
  userId: number,
  page: PreparedImage,
  pageText: string,
  region: DetectedRegion,
  index: number
): Promise<boolean> {
  const crop = await cropImageRegion(page.original, page.originalWidth, page.originalHeight, region);
  const stored = await storagePut(`${userId}/crops/${uploadId}`, `${index + 1}-${region.type}.jpg`, crop);
  const croppedImageId = createCroppedImage({
    uploadId,
    croppedImageUrl: stored.url,
    croppedImageKey: stored.key,
    detectionConfidence: region.confidence.toFixed(2),
    regionCoordinates: { x: region.x, y: region.y, width: region.width, height: region.height },
    imageType: region.type,
  });

  try {
    const result = await describeRegion(page, pageText, crop, region);
    createDescription({
      croppedImageId,
      uploadId,
      description: result.description,
      contextSummary: region.caption || null,
      generationModel: result.model,
      generationTokens: result.tokens,
    });
    updateCroppedImageStatus(croppedImageId, "described");
    return true;
  } catch (error) {
    // Keep the crop: it is still useful without a description.
    console.error(`[Processing] Describing region ${index + 1} of upload ${uploadId} failed:`, error);
    updateCroppedImageStatus(croppedImageId, "failed");
    return false;
  }
}

export async function processUpload(uploadId: number): Promise<void> {
  const upload = getUploadById(uploadId);
  if (!upload) return;

  try {
    // Start from a clean slate so a resumed or retried job never duplicates crops.
    await storageDelete(deleteUploadResults(uploadId));
    updateUpload(uploadId, {
      processingStatus: "processing",
      totalImagesDetected: 0,
      totalImagesProcessed: 0,
      errorMessage: null,
    });

    const page = await prepareImage(await storageReadBuffer(upload.originalImageKey));
    const analysis = await analyzePage(page);
    console.log(`[Processing] Upload ${uploadId}: ${analysis.regions.length} regions`);
    updateUpload(uploadId, {
      pageText: analysis.pageText,
      totalImagesDetected: analysis.regions.length,
    });

    const regionLimiter = createLimiter(ENV.maxConcurrentRegions);
    const results = await Promise.allSettled(
      analysis.regions.map((region, index) =>
        regionLimiter(() => processRegion(uploadId, upload.userId, page, analysis.pageText, region, index))
      )
    );
    const described = results.filter((r) => r.status === "fulfilled" && r.value).length;
    const failed = results.length - described;
    for (const r of results) {
      if (r.status === "rejected") console.error(`[Processing] Region failed in upload ${uploadId}:`, r.reason);
    }

    if (results.length > 0 && described === 0) {
      throw new Error("None of the detected images could be processed");
    }

    updateUpload(uploadId, {
      processingStatus: "completed",
      errorMessage: failed > 0 ? `${failed} of ${results.length} images could not be fully processed` : null,
    });

    await notifyOwner({
      title: "Booklet processing complete",
      content: `"${upload.fileName}": ${described} of ${results.length} images described.`,
    });
  } catch (error) {
    console.error(`[Processing] Upload ${uploadId} failed:`, error);
    updateUpload(uploadId, {
      processingStatus: "failed",
      errorMessage: error instanceof Error ? error.message : "Unknown error",
    });
  }
}
