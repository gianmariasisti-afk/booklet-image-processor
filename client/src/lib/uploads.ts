export type UploadStatus = "pending" | "processing" | "completed" | "failed";

export function isActive(status: UploadStatus) {
  return status === "pending" || status === "processing";
}

/** Human-readable stage for an upload, derived from its status and counters. */
export function describeStage(upload: {
  processingStatus: UploadStatus;
  totalImagesDetected: number | null;
  totalImagesProcessed: number | null;
}): string {
  const detected = upload.totalImagesDetected ?? 0;
  const processed = upload.totalImagesProcessed ?? 0;
  switch (upload.processingStatus) {
    case "pending":
      return "Queued";
    case "processing":
      return detected === 0 ? "Reading the page" : `Describing images ${processed}/${detected}`;
    case "completed":
      return detected === 0 ? "No images found" : `${detected} image${detected === 1 ? "" : "s"}`;
    case "failed":
      return "Failed";
  }
}

export function progressPercent(upload: {
  processingStatus: UploadStatus;
  totalImagesDetected: number | null;
  totalImagesProcessed: number | null;
}): number {
  if (upload.processingStatus === "completed") return 100;
  if (upload.processingStatus !== "processing") return 0;
  const detected = upload.totalImagesDetected ?? 0;
  // Page analysis is the first ~20% of the work; region descriptions are the rest.
  if (detected === 0) return 10;
  return Math.round(20 + ((upload.totalImagesProcessed ?? 0) / detected) * 80);
}

export function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}
