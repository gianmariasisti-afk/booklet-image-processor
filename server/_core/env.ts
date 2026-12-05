import fs from "node:fs";
import path from "node:path";

// Load .env directly, filling variables that are missing or empty in the shell
// (some shells export ANTHROPIC_API_KEY="" which dotenv would not override).
function loadEnvFile() {
  try {
    const content = fs.readFileSync(path.resolve(process.cwd(), ".env"), "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const value = trimmed
        .slice(eqIdx + 1)
        .trim()
        .replace(/^(['"])(.*)\1$/, "$2");
      if (key && !process.env[key]) process.env[key] = value;
    }
  } catch {
    // No .env file: rely on the real environment.
  }
}

loadEnvFile();

const DEFAULT_SECRET = "dev-secret-change-in-production";
const isProduction = process.env.NODE_ENV === "production";

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const ENV = {
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? "",
  /** Model used for page analysis and descriptions. */
  anthropicModel: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
  cookieSecret: process.env.JWT_SECRET || DEFAULT_SECRET,
  isProduction,
  databaseUrl: process.env.DATABASE_URL || "./data/app.db",
  uploadsDir: process.env.UPLOADS_DIR || "./uploads",
  port: intFromEnv("PORT", 3000),
  /**
   * The only sign-in method is a shared local "dev" account. It is on by default in
   * development and must be switched on explicitly in production.
   */
  allowDevLogin: process.env.ALLOW_DEV_LOGIN
    ? process.env.ALLOW_DEV_LOGIN === "true"
    : !isProduction,
  /** Uploads processed at the same time, and regions described at the same time per upload. */
  maxConcurrentUploads: intFromEnv("MAX_CONCURRENT_UPLOADS", 2),
  maxConcurrentRegions: intFromEnv("MAX_CONCURRENT_REGIONS", 3),
  /** Upper bound on regions processed per page, to cap API spend on noisy detections. */
  maxRegionsPerPage: intFromEnv("MAX_REGIONS_PER_PAGE", 24),
};

export function assertProductionConfig() {
  if (!ENV.isProduction) return;
  if (ENV.cookieSecret === DEFAULT_SECRET || ENV.cookieSecret.length < 32) {
    throw new Error("JWT_SECRET must be set to a random string of at least 32 characters in production");
  }
  if (!ENV.anthropicApiKey) {
    throw new Error("ANTHROPIC_API_KEY must be set in production");
  }
}
