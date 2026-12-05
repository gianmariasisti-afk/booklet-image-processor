import sharp from "sharp";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { assertCompleted, getAnthropic, totalTokens } from "./_core/llm";
import { ENV } from "./_core/env";

export const REGION_TYPES = [
  "photo",
  "illustration",
  "diagram",
  "chart",
  "map",
  "table",
  "logo",
  "other",
] as const;
export type RegionType = (typeof REGION_TYPES)[number];

/** A detected region, as fractions (0-1) of the page width and height. */
export interface DetectedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  type: RegionType;
  caption: string;
  confidence: number;
}

export interface PreparedImage {
  /** EXIF-rotated original, used for full-resolution crops. */
  original: Buffer;
  originalWidth: number;
  originalHeight: number;
  /** JPEG sized so the model processes it without resizing, so its pixel coordinates map 1:1. */
  analysis: Buffer;
  analysisWidth: number;
  analysisHeight: number;
}

// Standard vision tier limits. Images within them are not resized by any current model,
// so pixel coordinates returned by the model refer to exactly the image we sent.
const VISION_MAX_EDGE = 1568;
const VISION_MAX_TOKENS = 1568;
const PATCH = 28;

/** Rounds half to even, matching how the API sizes images. */
function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** The largest aspect-preserving size that fits the vision limits without server-side resizing. */
export function fitForVision(
  width: number,
  height: number,
  maxEdge = VISION_MAX_EDGE,
  maxTokens = VISION_MAX_TOKENS
): { width: number; height: number } {
  const fits = (w: number, h: number) =>
    Math.ceil(w / PATCH) * PATCH <= maxEdge &&
    Math.ceil(h / PATCH) * PATCH <= maxEdge &&
    Math.ceil(w / PATCH) * Math.ceil(h / PATCH) <= maxTokens;

  if (fits(width, height)) return { width, height };
  if (height > width) {
    const swapped = fitForVision(height, width, maxEdge, maxTokens);
    return { width: swapped.height, height: swapped.width };
  }
  const aspect = width / height;
  let lo = 1;
  let hi = width;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid, Math.max(roundHalfEven(mid / aspect), 1))) lo = mid;
    else hi = mid;
  }
  return { width: lo, height: Math.max(roundHalfEven(lo / aspect), 1) };
}

/** Validates the upload is a real image and builds the copies the pipeline needs. */
export async function prepareImage(input: Buffer): Promise<PreparedImage> {
  let original: Buffer;
  let info: sharp.OutputInfo;
  try {
    // rotate() with no argument applies the EXIF orientation, so crops match what users see.
    ({ data: original, info } = await sharp(input, { limitInputPixels: 200_000_000 })
      .rotate()
      .toBuffer({ resolveWithObject: true }));
  } catch {
    throw new Error("The file is not a readable JPG, PNG or WebP image");
  }

  const size = fitForVision(info.width, info.height);
  const analysis = await sharp(original)
    .resize(size.width, size.height, { fit: "fill" })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 85 })
    .toBuffer();

  return {
    original,
    originalWidth: info.width,
    originalHeight: info.height,
    analysis,
    analysisWidth: size.width,
    analysisHeight: size.height,
  };
}

const RawRegionSchema = z.object({
  left: z.number().describe("Left edge in pixels"),
  top: z.number().describe("Top edge in pixels"),
  right: z.number().describe("Right edge in pixels"),
  bottom: z.number().describe("Bottom edge in pixels"),
  type: z.enum(REGION_TYPES),
  caption: z
    .string()
    .describe("Caption, title or label printed next to the visual, verbatim; empty string if none"),
  confidence: z.number().describe("Confidence that this is a distinct visual element, 0 to 1"),
});
type RawRegion = z.infer<typeof RawRegionSchema>;

const PageAnalysisSchema = z.object({
  pageText: z.string().describe("All readable text on the page, in reading order"),
  regions: z.array(RawRegionSchema),
});

const MIN_REGION_FRACTION = 0.02; // ignore boxes thinner than 2% of the page
const MIN_CONFIDENCE = 0.3;

/**
 * Converts pixel boxes from the model into clamped page fractions: drops degenerate or
 * low-confidence boxes, sorts in reading order and applies the per-page cap.
 */
export function normalizeRegions(
  raw: RawRegion[],
  imageWidth: number,
  imageHeight: number,
  maxRegions = ENV.maxRegionsPerPage
): DetectedRegion[] {
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  const regions: DetectedRegion[] = [];

  for (const r of raw) {
    if (![r.left, r.top, r.right, r.bottom, r.confidence].every(Number.isFinite)) continue;
    const left = clamp(Math.min(r.left, r.right), imageWidth);
    const right = clamp(Math.max(r.left, r.right), imageWidth);
    const top = clamp(Math.min(r.top, r.bottom), imageHeight);
    const bottom = clamp(Math.max(r.top, r.bottom), imageHeight);

    const region: DetectedRegion = {
      x: left / imageWidth,
      y: top / imageHeight,
      width: (right - left) / imageWidth,
      height: (bottom - top) / imageHeight,
      type: r.type,
      caption: r.caption.trim(),
      confidence: clamp(r.confidence, 1),
    };
    if (region.width < MIN_REGION_FRACTION || region.height < MIN_REGION_FRACTION) continue;
    if (region.confidence < MIN_CONFIDENCE) continue;
    regions.push(region);
  }

  // Reading order: top to bottom, then left to right for boxes on roughly the same row.
  regions.sort((a, b) => (Math.abs(a.y - b.y) > 0.03 ? a.y - b.y : a.x - b.x));
  return regions.slice(0, maxRegions);
}

const ANALYSIS_PROMPT = `You are digitising a scanned booklet page for an archive.

1. Transcribe all readable text on the page in reading order.
2. Find every distinct visual element: photographs, illustrations, diagrams, charts, maps, tables and logos. Ignore plain body text, page numbers, decorative rules and background textures. Treat a figure and its sub-panels as one element unless the panels have separate captions.

For each element give a tight bounding box in absolute pixel coordinates of this image (origin at the top-left; the image is {W}x{H} pixels). Include the whole visual but not its caption. Copy the caption or label printed next to it, if any.`;

export interface PageAnalysis {
  pageText: string;
  regions: DetectedRegion[];
  tokens: number;
}

/** One vision call that returns the page text and the visual regions on it. */
export async function analyzePage(image: PreparedImage): Promise<PageAnalysis> {
  const response = await getAnthropic().messages.parse({
    model: ENV.anthropicModel,
    max_tokens: 16000,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: "image/jpeg", data: image.analysis.toString("base64") },
          },
          {
            type: "text",
            text: ANALYSIS_PROMPT.replace("{W}", String(image.analysisWidth)).replace(
              "{H}",
              String(image.analysisHeight)
            ),
          },
        ],
      },
    ],
    output_config: { format: zodOutputFormat(PageAnalysisSchema) },
  });

  assertCompleted(response, "analyse the page");
  const parsed = response.parsed_output;
  if (!parsed) throw new Error("Page analysis returned no structured result");

  return {
    pageText: parsed.pageText.trim(),
    regions: normalizeRegions(parsed.regions, image.analysisWidth, image.analysisHeight),
    tokens: totalTokens(response.usage),
  };
}

/** Padding added around each crop, as a fraction of the region size, to avoid clipping edges. */
const CROP_PADDING = 0.03;

export async function cropImageRegion(
  original: Buffer,
  originalWidth: number,
  originalHeight: number,
  region: Pick<DetectedRegion, "x" | "y" | "width" | "height">
): Promise<Buffer> {
  const padX = region.width * CROP_PADDING;
  const padY = region.height * CROP_PADDING;
  const left = Math.max(0, Math.floor((region.x - padX) * originalWidth));
  const top = Math.max(0, Math.floor((region.y - padY) * originalHeight));
  const right = Math.min(originalWidth, Math.ceil((region.x + region.width + padX) * originalWidth));
  const bottom = Math.min(originalHeight, Math.ceil((region.y + region.height + padY) * originalHeight));

  if (right - left < 1 || bottom - top < 1) {
    throw new Error("Invalid crop dimensions");
  }

  return sharp(original)
    .extract({ left, top, width: right - left, height: bottom - top })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92 })
    .toBuffer();
}

const DESCRIBE_SYSTEM = `You write archival descriptions of visual elements cropped from scanned booklet pages. Be specific about subjects, people, objects, setting, any visible text or numbers, colours and composition, and explain what the element shows in the context of the page. Write two to four short paragraphs of plain prose: no headings, lists or markdown. Do not speculate about identities that the page does not state.`;

export interface RegionDescription {
  description: string;
  model: string;
  tokens: number;
}

/**
 * Describes one cropped region. The page image and text come first and carry a cache
 * breakpoint, so the calls for the other regions on the same page reuse the cached prefix.
 */
export async function describeRegion(
  page: PreparedImage,
  pageText: string,
  crop: Buffer,
  region: DetectedRegion
): Promise<RegionDescription> {
  const meta = await sharp(crop).metadata();
  const cropSize = fitForVision(meta.width ?? 1, meta.height ?? 1);
  const cropForModel = await sharp(crop)
    .resize(cropSize.width, cropSize.height, { fit: "fill" })
    .jpeg({ quality: 90 })
    .toBuffer();

  const details = [
    `Element type: ${region.type}`,
    region.caption ? `Printed caption: ${region.caption}` : "No printed caption.",
  ].join("\n");

  const response = await getAnthropic().messages.create({
    model: ENV.anthropicModel,
    max_tokens: 16000,
    system: DESCRIBE_SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "The full page:" },
          {
            type: "image",
            source: { type: "base64", media_type: "image/jpeg", data: page.analysis.toString("base64") },
          },
          {
            type: "text",
            text: pageText ? `Text on the page:\n${pageText}` : "The page has no readable text.",
            cache_control: { type: "ephemeral" },
          },
          { type: "text", text: "The element to describe, cropped from that page:" },
          {
            type: "image",
            source: { type: "base64", media_type: "image/jpeg", data: cropForModel.toString("base64") },
          },
          { type: "text", text: `${details}\n\nDescribe this element.` },
        ],
      },
    ],
  });

  assertCompleted(response, "describe the image");
  const description = response.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();
  if (!description) throw new Error("The model returned an empty description");

  return { description, model: response.model, tokens: totalTokens(response.usage) };
}
