// The caller's real network address, for rate limits and the audit log (audit 2026-12-11, section 7).
// Ops is not behind Cloudflare: it is served by Azure Container Apps, whose ingress appends the address it saw to
// X-Forwarded-For. Anything to the left of that last entry, and any cf-connecting-ip, came from the client and can say
// anything. server/main.ts takes the rightmost X-Forwarded-For entry, removes whatever the client sent in
// cf-connecting-ip and x-sr-client-ip, and passes the result on in x-sr-client-ip. Only that header is trusted here.
// (Azure: learn.microsoft.com/azure/container-apps/ingress-overview, "X-Forwarded-For", checked 2026-12-11.)
import type { Context } from 'hono';

export const CLIENT_IP_HEADER = 'x-sr-client-ip';

/** From the raw request, on the Node server only: the address Azure's ingress appended (rightmost), or null. */
export function ingressIp(xff: string | null | undefined): string | null {
  const parts = String(xff ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const last = parts[parts.length - 1];
  return last && /^[0-9a-fA-F:.]{2,45}$/.test(last) ? last : null;
}

/** In a route: the trusted address set by server/main.ts. On the old Cloudflare Worker build, Cloudflare's own header. */
export function clientIp(c: Context<any>): string | null {
  return c.req.header(CLIENT_IP_HEADER) || (typeof (globalThis as any).process === 'undefined' ? c.req.header('cf-connecting-ip') || null : null);
}
