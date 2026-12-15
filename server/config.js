// Upstash Redis settings. Vercel's Upstash integration sets KV_REST_API_*; Upstash's own console shows UPSTASH_REDIS_REST_*.
const env = process.env;

export const redis = {
  url: env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '',
  token: env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '',
};

/** Games, tasks and photos live in Upstash Redis instead of DATA_DIR. */
export const useRedis = Boolean(redis.url && redis.token);

export const onVercel = Boolean(env.VERCEL);
