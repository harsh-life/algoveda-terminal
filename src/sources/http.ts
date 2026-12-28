// Shared plumbing for everything fetched over the network: timeout, in-memory cache and a health record.
// Online data is only ever held in memory. It is never written into the price folders, so nothing here
// reaches the forecaster's training data.

export const UA = "Mozilla/5.0 (compatible; Algoveda)";

export const offline = () => process.env.ALGOVEDA_OFFLINE === "1";

export interface Health { name: string; ok: boolean; at: string; detail: string }
const health = new Map<string, Health>();
export const healthList = () => [...health.values()].sort((a, b) => a.name.localeCompare(b.name));

const cache = new Map<string, { until: number; value: Promise<unknown> }>();

/** Runs `load` at most once per `seconds` for a key. Failures are not cached and are reported, never hidden. */
export async function cached<T>(source: string, key: string, seconds: number, load: () => Promise<T>): Promise<T> {
  if (offline()) throw new Error(`${source}: offline mode is on (ALGOVEDA_OFFLINE)`);
  const id = `${source}|${key}`;
  const hit = cache.get(id);
  if (hit && hit.until > Date.now()) return hit.value as Promise<T>;
  if (cache.size > 500) cache.clear();
  const value = load().then(
    (v) => { health.set(source, { name: source, ok: true, at: new Date().toISOString(), detail: "" }); return v; },
    (e: unknown) => {
      cache.delete(id);
      const err = e as Error & { cause?: { code?: string } };
      const detail = err.name === "TimeoutError" ? "no answer in time" : (err.cause?.code ?? err.message);
      health.set(source, { name: source, ok: false, at: new Date().toISOString(), detail });
      throw new Error(`${source}: ${detail}`);
    },
  );
  cache.set(id, { until: Date.now() + seconds * 1000, value });
  return value;
}

export async function request(url: string, init: RequestInit = {}, timeout = 20_000): Promise<Response> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout), headers: { "User-Agent": UA, ...(init.headers as Record<string, string> | undefined) } });
  if (!res.ok) { await res.body?.cancel(); throw new Error(res.status === 429 ? "too many requests, try again shortly" : `HTTP ${res.status}`); }
  return res;
}

export const getText = (source: string, url: string, seconds: number) => cached(source, url, seconds, async () => (await request(url)).text());
export const getJson = <T>(source: string, url: string, seconds: number) => cached(source, url, seconds, async () => (await request(url)).json() as Promise<T>);
