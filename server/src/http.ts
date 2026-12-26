import { env } from './env';

export class HttpError extends Error {
  constructor(public status: number, message: string, public fields?: Record<string, string>) {
    super(message);
  }
}
export const bad = (msg: string, fields?: Record<string, string>) => new HttpError(400, msg, fields);
export const notFound = (what: string) => new HttpError(404, `${what} not found`);

type Breaker = { failures: number; openUntil: number };
const breakers = new Map<string, Breaker>();

/**
 * Outbound call with a timeout, plus a circuit breaker per service: after 5 failures in a row
 * calls stop for 30 s so a dead provider cannot tie up the app. Retries belong to the job queue.
 */
export async function callOut(service: string, url: string, init: RequestInit, timeoutMs = 8000) {
  const b = breakers.get(service) ?? { failures: 0, openUntil: 0 };
  breakers.set(service, b);
  if (Date.now() < b.openUntil) throw new HttpError(503, `${service} is not responding, try again in a minute`);
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (res.status >= 500) throw new Error(`${service} answered ${res.status}`);
    b.failures = 0;
    return res;
  } catch (err) {
    if (++b.failures >= 5) {
      b.openUntil = Date.now() + 30_000;
      b.failures = 0;
    }
    throw err;
  }
}
export const publicUrl = (path: string) => env.PUBLIC_URL.replace(/\/$/, '') + path;
