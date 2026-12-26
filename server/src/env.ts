import { z } from 'zod';

const opt = z.string().default('');
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  PUBLIC_URL: z.string().default('http://localhost:3000'),
  DATABASE_ADMIN_URL: opt, // migrations only
  DATABASE_APP_URL: z.string(), // RLS enforced
  DATABASE_SYS_URL: z.string(), // bypasses RLS
  DB_POOL: z.coerce.number().default(10),
  REDIS_URL: opt,
  ENCRYPTION_KEY: z.string().min(32),
  VAPID_PUBLIC: opt,
  VAPID_PRIVATE: opt,
  VAPID_SUBJECT: z.string().default('https://localhost'),
  WA_APP_SECRET: opt,
  WA_VERIFY_TOKEN: opt,
  WA_API: z.string().default('https://graph.facebook.com/v23.0'),
  RAZORPAY_API: z.string().default('https://api.razorpay.com/v1'),
  SENTRY_DSN: opt,
  APP_DIST: z.string().default('../app/dist'),
  RELEASE: z.string().default('dev'),
});
export const env = schema.parse(process.env);
export const isProd = env.NODE_ENV === 'production';
if (isProd && !env.REDIS_URL) throw new Error('REDIS_URL is required in production');
