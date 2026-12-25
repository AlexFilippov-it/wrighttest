import { setTimeout, clearTimeout } from 'node:timers';
import type { Response } from 'playwright';
import { projectNegotiatedTls } from './passive-response-metadata';

const LOCAL_METADATA_DEADLINE_MS = 150;
function existing<T>(read: () => Promise<T>): Promise<T | undefined> {
  let timer: number | NodeJS.Timeout;
  const deadline = new Promise<undefined>(resolve => { timer = setTimeout(resolve, LOCAL_METADATA_DEADLINE_MS); });
  return Promise.race([Promise.resolve().then(read).catch(() => undefined), deadline]).finally(() => clearTimeout(timer));
}

/** Local Playwright response getters only. No target traffic, browser storage,
 * body or extra navigation. A missing/timed-out getter proves nothing. */
export async function readPassiveBrowserDetails(
  response: Pick<Response, 'status' | 'headers' | 'headersArray' | 'securityDetails'>,
  secureTransport: boolean, retrieveCookieHeaders: boolean
) {
  const headers: Record<string, string | string[] | undefined> = { ...response.headers() };
  const [detail, full] = await Promise.all([
    secureTransport ? existing(() => response.securityDetails()) : Promise.resolve(undefined),
    retrieveCookieHeaders ? existing(() => response.headersArray()) : Promise.resolve(undefined)
  ]);
  let completeCookieHeaders = false;
  if (Array.isArray(full) && full.length <= 512) {
    // The local API returns separate Set-Cookie entries. Do not retain names
    // or values from other headers, or infer missing entries on partial reads.
    const values: string[] = [];
    let complete = true;
    for (const header of full) {
      if (!header || typeof header.name !== 'string' || typeof header.value !== 'string') { complete = false; break; }
      if (header.name.toLowerCase() !== 'set-cookie') continue;
      if (header.value.length > 4096 || values.length >= 32) { complete = false; break; }
      values.push(header.value);
    }
    if (complete) {
      headers['set-cookie'] = values;
      completeCookieHeaders = true;
    }
  }
  // Browser's securityDetails does not report an authoritative trust result.
  // Never infer trust from the presence of a negotiated connection.
  const tls = detail ? projectNegotiatedTls({
    validFrom: detail.validFrom, validTo: detail.validTo, protocol: detail.protocol
  }) : undefined;
  return { status: response.status(), headers, completeHeaders: false, completeCookieHeaders, ...(tls ? { tls } : {}) };
}
