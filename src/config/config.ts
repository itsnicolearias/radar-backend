import dotenv from "dotenv";

if (process.env.NODE_ENV === "test") {
  dotenv.config({ path: ".env.test" });
} else {
  dotenv.config();
}

function positiveEnvInteger(value: string | undefined, fallback: number, max: number) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number <= max ? number : fallback;
}

export const config = {
  env: process.env.NODE_ENV || "development",
  isProd: process.env.NODE_ENV === "production",
  port: Number.parseInt(process.env.PORT!),
  url: process.env.URL || `http://localhost:${process.env.PORT}`,

  presenceTtlSeconds: positiveEnvInteger(process.env.RADAR_PRESENCE_TTL_SECONDS,300,3600),
  presenceRenewSeconds: positiveEnvInteger(process.env.RADAR_PRESENCE_RENEW_SECONDS,60,1800),

  // Database
  dbUrl: process.env.DATABASE_URL || "",
  dbTestUrl: process.env.DATABASE_TEST_URL || "",

  googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || "",

  // JWT
  jwtSecret: process.env.JWT_SECRET || "",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",

  get radarAllowUnverifiedUsers() {
    return process.env.RADAR_ALLOW_UNVERIFIED_USERS === "true";
  },

  get eventAdminUserIds() {
    return (process.env.RADAR_EVENT_ADMIN_USER_IDS ?? "").split(",")
      .map((id) => id.trim().toLowerCase())
      .filter(Boolean);
  },

  // Encryption
  encryptionKey: process.env.ENCRYPTION_KEY || "",

  // AWS S3
  awsRegion: process.env.AWS_REGION || "",
  awsAccessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
  awsSecretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
  awsS3Bucket: process.env.AWS_S3_BUCKET || "",

  // Image storage
  imageStorageProvider: process.env.IMAGE_STORAGE_PROVIDER || "cloudinary",
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY || "",
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET || "",

  // Geocoding
  geocodingProvider: process.env.GEOCODING_PROVIDER || "geoapify",
  geoapifyApiKey: process.env.GEOAPIFY_API_KEY?.trim() || "",
  geoapifyBaseUrl: process.env.GEOAPIFY_BASE_URL || "https://api.geoapify.com/v1",
  geocodingDailyLimit: positiveEnvInteger(process.env.GEOCODING_DAILY_LIMIT, 2000, 3000),
  geocodingRequestsPerSecond: positiveEnvInteger(process.env.GEOCODING_REQUESTS_PER_SECOND, 4, 5),
  geocodingTimeoutMs: positiveEnvInteger(process.env.GEOCODING_TIMEOUT_MS, 5000, 10000),
  georefEnabled: process.env.GEOREF_ENABLED === "true",
  georefTimeoutMs: positiveEnvInteger(process.env.GEOREF_TIMEOUT_MS, 3000, 10000),
  georefRequestsPerMinute: positiveEnvInteger(process.env.GEOREF_REQUESTS_PER_MINUTE, 60, 600),

  // Municipal event imports
  eventImportAutoPublishSources: process.env.EVENT_IMPORT_AUTO_PUBLISH_SOURCES?.trim() ?? "",
  eventImportCategoryMap: process.env.EVENT_IMPORT_CATEGORY_MAP?.trim() ?? "",
  eventImportSourcesEnabled: process.env.EVENT_IMPORT_SOURCES_ENABLED === "true",
  eventImportScheduleEnabled: process.env.EVENT_IMPORT_CRON_ENABLED !== "true" && process.env.EVENT_IMPORT_SCHEDULE_ENABLED === "true",
  eventImportIntervalMinutes: positiveEnvInteger(process.env.EVENT_IMPORT_INTERVAL_MINUTES, 1440, 10080),
  eventImportAgendaUrl: process.env.EVENT_IMPORT_AGENDA_URL?.trim() || undefined,
  eventImportCapitalCulturalUrl: process.env.EVENT_IMPORT_CAPITAL_CULTURAL_URL?.trim() || undefined,
  eventImportAgendaPages: positiveEnvInteger(process.env.EVENT_IMPORT_AGENDA_PAGES, 3, 10),

  // Redis
  redisUrl: process.env.REDIS_URL || "",

  // Email
  emailHost: process.env.EMAIL_HOST || "",
  emailPort: Number.parseInt(process.env.EMAIL_PORT || ""),
  emailUser: process.env.EMAIL_USER || "",
  emailPass: process.env.EMAIL_PASSWORD || "",
  emailFrom: process.env.EMAIL_FROM || "",

  clientUrl: process.env.CLIENT_URL || "http://localhost:3000",
}
