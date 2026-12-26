import Redis from 'ioredis';
import { env } from './env';

export const redis = env.REDIS_URL
  ? new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, commandTimeout: 500, enableOfflineQueue: false })
  : null;
redis?.on('error', () => {}); // commands fail on their own; readiness reports it

/** Cache-aside. If Redis is down the request still works, straight from the database. */
export async function cached<T>(key: string, seconds: number, load: () => Promise<T>): Promise<T> {
  if (!redis) return load();
  try {
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit) as T;
  } catch {
    return load();
  }
  const value = await load();
  redis.set(key, JSON.stringify(value), 'EX', seconds).catch(() => {});
  return value;
}
export async function forget(...keys: string[]) {
  await redis?.del(...keys).catch(() => {});
}
