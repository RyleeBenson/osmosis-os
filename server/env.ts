// Builds the same env the Cloudflare Worker had (bindings, endpoints, secrets from the environment) for Node on Azure.
// Shared by the web server (server/main.ts) and the scheduled-job runner (server/jobs.ts).
import fs from 'node:fs';
import path from 'node:path';
import { PgD1 } from '../worker/src/db/pg';
import { provisionSchema, dropSchema } from './schema';

export function buildEnv() {
  const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`Missing env ${k}`); return v; };
  const dbUrl = need('DATABASE_URL');
  // The address people open. Links in emails, sign-in cookies and the addresses other services call back all follow it.
  const app = (process.env.APP_URL || `http://localhost:${process.env.PORT || 8080}`).replace(/\/$/, '');
  const db = new PgD1(dbUrl);
  // Companies approved at sign-up: one small pool per company schema, made on first use.
  const schemaPools = new Map<string, PgD1>();
  const schemaDb = (schema: string) => {
    let d = schemaPools.get(schema);
    if (!d) { d = new PgD1(dbUrl, { schema, max: 3 }); schemaPools.set(schema, d); }
    return d as any;
  };
  const root = path.resolve(process.env.STATIC_DIR ?? 'dist/client');
  const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

  // Same behaviour as Cloudflare's asset binding with single-page-application fallback.
  const ASSETS = {
    async fetch(req: Request) {
      const url = new URL(req.url);
      let file = path.join(root, decodeURIComponent(url.pathname));
      if (!file.startsWith(root)) return new Response('Not found', { status: 404 });
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        // A build file that isn't here (an older or newer version's) is missing, not the app's page kept for a year.
        if (url.pathname.startsWith('/assets/')) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
        file = path.join(root, 'index.html');
      }
      const ext = path.extname(file);
      const immutable = url.pathname.startsWith('/assets/');
      return new Response(fs.readFileSync(file), { headers: { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', ...(ext === '.html' ? { 'x-robots-tag': 'noindex' } : {}) } });
    },
  };

  const env: any = {
    DB: db, ASSETS,
    schemaDb, provisionSchema: (schema: string) => provisionSchema(db, schema),
    dropSchema: async (schema: string) => { const d = schemaPools.get(schema); schemaPools.delete(schema); await d?.pool.end().catch(() => {}); await dropSchema(db, schema); },
    // Second company database (the public demo company). Each company's companies.db_binding names its binding.
    ...(process.env.DEMO_DATABASE_URL ? { DEMO: new PgD1(process.env.DEMO_DATABASE_URL) } : {}),
    APP_URL: app,
    MAIL_FROM: process.env.MAIL_FROM ?? '',
    ACS_ENDPOINT: process.env.ACS_ENDPOINT ?? '',
    AI_ENDPOINT: process.env.AI_ENDPOINT ?? '',
    AI_OPENAI_ENDPOINT: process.env.AI_OPENAI_ENDPOINT ?? '',
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY ?? '',
    // Each is optional: without it that part is off and the rest works (email.ts, company-ai.ts, maps.ts).
    ACS_KEY: process.env.ACS_KEY ?? '', AI_KEY: process.env.AI_KEY ?? '', MAPS_KEY: process.env.MAPS_KEY ?? '', MAPS_URL: process.env.MAPS_URL,
    VAPID_PRIVATE_JWK: process.env.VAPID_PRIVATE_JWK ?? '', ADMIN_CONTACT: process.env.ADMIN_CONTACT ?? '',
    ...Object.fromEntries(['SHARED_APPS', 'SHARED_YOUTUBE_ID', 'SHARED_YOUTUBE_SECRET', 'GOOGLE_AGENT_ID', 'GOOGLE_AGENT_SECRET', 'GMAIL_AGENT', 'GMAIL_SIGNIN', 'SHARED_GCAL_ID', 'SHARED_GCAL_SECRET', 'SHARED_TIKTOK_ID', 'SHARED_TIKTOK_SECRET', 'SHARED_META_ID', 'SHARED_META_SECRET', 'SHARED_CLOUDFLARE_ID', 'SHARED_CLOUDFLARE_SECRET', 'SEAT_MODELS', 'OLLAMA_MODEL', 'OLLAMA_URL', 'OLLAMA_CONTEXT', 'MCP_REGISTRY_TEST', 'AI_OVERFLOW', 'AI_LEAD', 'BUILDER_MODEL', 'BUILD_TOP', 'BUILD_CREW', 'BUILDER_GROUP', 'BUILDER_RUNNER', 'BUILDER_DOCKER_IMAGE', 'BUILDER_DOCKER_BIN', 'WEBSITE_COMPANIES', 'SITE_DOMAINS', 'PASSWORDS_COMPANIES', 'PASSWORDS_FILL_COMPANIES', 'SIGNUP_COUNTS', 'GOOGLE_AI_ID', 'GOOGLE_AI_SECRET_HASH', 'GOOGLE_AI_REDIRECTS', 'OPENAI_APPS_WORD', 'GOOGLE_APPS_WORDS', 'STRIPE_WEBHOOK_BILLING', 'BILLING_LIVE_FROM', 'BILLING_ENFORCE', 'HALF_OFF_UNTIL', 'SIGNUP_DONE_URL', 'TRIAL_AI_USD', 'TRIAL_BUILD_CAD', 'FX_URL', 'SIGNUP_DAILY', 'BUILDER_IMAGE', 'BUILDER_REGION', 'BUILDER_TOKEN', 'BUILDER_CLIENT_ID', 'BUILDER_COMPANIES', 'OWN_AI_COMPANIES', 'OWN_AI_GOOGLE_TOOLS', 'LIVE_BROWSER_COMPANIES', 'AI_KEY_COMPANIES', 'FREE_ACCOUNTS', 'IDENTITY_ENDPOINT', 'IDENTITY_HEADER', 'ACS_SMS_FROM', 'ACS_SMS_ENDPOINT', 'ACS_SMS_KEY', 'SMSGATE_USER', 'SMSGATE_PASS', 'SMSGATE_URL', 'SMSGATE_SIGNING_KEY', 'SMS_WEBHOOK_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_NUMBER', 'TWILIO_FORWARD_TO', 'TWILIO_DEFAULT_COMPANY', 'TWILIO_GREETING', 'TWILIO_TEXTING', 'TWILIO_API_URL', 'MS_CLIENT_ID', 'MS_CLIENT_SECRET', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'MAIL_TOKEN_KEY', 'OUTSIDE_TEST_ORIGIN', 'OUTSIDE_TEST_KNOWN', 'OUTSIDE_TEST_CARD', 'MAIL_SEND', 'MAIL_INBOUND_KEY', 'MAIL_INBOUND_DOMAIN', 'TWILIO_RECEPTIONIST', 'TWILIO_RECEPTIONIST_OPENING', 'TWILIO_RECEPTIONIST_WHO', 'SANDBOX_DAILY', 'REALTIME_ENDPOINT', 'REALTIME_KEY', 'REALTIME_DEPLOYMENT', 'AIRCALL_API_ID', 'AIRCALL_API_TOKEN', 'AIRCALL_NUMBER_ID', 'AIRCALL_NUMBER', 'AIRCALL_WEBHOOK_TOKEN', 'AIRCALL_DEFAULT_COMPANY', 'AIRCALL_TEXTING', 'AIRCALL_API_URL', 'BLOB_SAS_URL', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_CONNECT', 'STRIPE_WEBHOOK_ACCOUNTS', 'STRIPE_LIVE', 'STRIPE_API_BASE'].map(k => [k, process.env[k]])),
    PUBLIC_URL: process.env.PUBLIC_URL || app,
    // On your own server every workspace may add its own AI key and let its people link their own AI.
    AI_KEY_COMPANIES: process.env.AI_KEY_COMPANIES || 'all', OWN_AI_COMPANIES: process.env.OWN_AI_COMPANIES || 'all',
  };
  return env;
}
