export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_URL: string;              // every page a person opens
  MAIL_FROM: string;            // the address emails come from
  ACS_ENDPOINT: string;         // https://<name>.communication.azure.com
  AI_ENDPOINT: string;          // https://<name>.services.ai.azure.com
  AI_OPENAI_ENDPOINT: string;   // https://<name>.openai.azure.com
  VAPID_PUBLIC_KEY: string;
  // secrets
  ACS_KEY: string;
  AI_KEY: string;
  /** A model on this server's own computer (company-ai.ts localAi). The model's name switches it on. */
  OLLAMA_MODEL?: string; OLLAMA_URL?: string; OLLAMA_CONTEXT?: string;
  AI_OVERFLOW?: string;         // "off" stops sending a full model's requests to its US data zone copy (ai.ts OVERFLOW)
  AI_SEARCH?: string;           // "claude" puts web search back on Claude's own search tool first (ai.ts searchLead)
  AI_OLDER?: string;            // "off" skips the older OpenAI models between the lead and Claude (ai.ts OLDER)
  AI_LEAD?: string;             // "claude" puts the Claude models back in front (ai.ts LEAD); unset = the OpenAI models lead
  BUILD_TOP?: string;           // 'plan': building stops at the person's own plan; anything else: our best model on every plan (ops/models.ts)
  BUILDER_MODEL?: string;       // which model builds tools, when not the lead (Astra)
  SEAT_MODELS?: string;         // which model a seat answers on, when not the usual one: "staff:<deployment>" (ops/seats.ts)
  MAPS_KEY: string;
  MAPS_URL?: string;   // tests only: a stand-in for Azure Maps' address search
  VAPID_PRIVATE_JWK: string;
  ADMIN_CONTACT: string;
  // Texts (optional; without either provider, texts are logged, not sent).
  ACS_SMS_FROM?: string;        // Azure: the toll-free number (+18885551234) on an ACS resource in a pay-as-you-go subscription
  ACS_SMS_ENDPOINT?: string;    // that resource's endpoint (defaults to ACS_ENDPOINT)
  ACS_SMS_KEY?: string;         // that resource's access key (defaults to ACS_KEY)
  SMSGATE_USER?: string;        // Android phone gateway (SMS Gateway for Android, sms-gate.app): username and password from the app
  SMSGATE_PASS?: string;
  SMSGATE_URL?: string;         // defaults to https://api.sms-gate.app/3rdparty/v1
  SMSGATE_SIGNING_KEY?: string; // the app's webhook signing key
  SMS_WEBHOOK_KEY?: string;     // shared secret in the Azure Event Grid webhook URL (?key=)
  AIRCALL_API_ID?: string;      // Aircall API key (Dashboard > Integrations > API keys): the id
  AIRCALL_API_TOKEN?: string;   // …and its token (shown once)
  AIRCALL_NUMBER_ID?: string;   // the Aircall number's id (the digits in its dashboard URL)
  AIRCALL_NUMBER?: string;      // that number as people see it, for the Texts page
  AIRCALL_WEBHOOK_TOKEN?: string; // the token Aircall gave when the webhook was created; checked on every event
  AIRCALL_API_URL?: string;     // only for tests: a stand-in for https://api.aircall.io/v1
  AIRCALL_TEXTING?: string;     // '1' once the number is registered for texting; until then no "Text them back" box
  TWILIO_ACCOUNT_SID?: string;   // Twilio: the company phone line (calls, voicemail, texts). Used before Aircall when set.
  TWILIO_AUTH_TOKEN?: string;    // signs webhooks and authorises the REST API
  TWILIO_NUMBER?: string;        // the line, E.164 (+15551234567)
  TWILIO_FORWARD_TO?: string;    // rings this number first (office or a scheduler cell); empty = straight to voicemail
  TWILIO_DEFAULT_COMPANY?: string; // company that gets calls and texts from numbers we have never seen
  TWILIO_GREETING?: string;      // voicemail greeting, spoken
  TWILIO_API_URL?: string;       // only for tests: a local stand-in that serves MMS media
  OWN_PHONE?: string;      // set per request (phonelines.ts accountEnv): the company whose own Twilio account these TWILIO_* values are
  OWN_PHONE_ID?: string;   // that account's id in our webhook addresses
  TWILIO_TEXTING?: string;       // '1' once texting from the line is proven; until then no "Text them back" box
  PUBLIC_URL?: string;           // the address other services call back, when it isn't APP_URL (registered with Google, Microsoft, Stripe, Twilio)
  TWILIO_RECEPTIONIST?: string;  // 'shared' = the AI takes a message after the ring-out; anything else = plain voicemail
  TWILIO_RECEPTIONIST_OPENING?: string; // fixed first words, spoken before the AI joins
  TWILIO_RECEPTIONIST_WHO?: string;     // who calls back, in the closing line ("Someone" unless set)
  LINE_WRITEUPS?: string;        // '1' when the dialled line's owner turned call write-ups on (phonelines.ts)
  REALTIME_ENDPOINT?: string;    // Azure OpenAI resource for the realtime voice model, https://<name>.cognitiveservices.azure.com
  REALTIME_KEY?: string;         // its key
  LINE_COMPANY?: string;         // set per call by phonelines.ts: the dialled line's company (never set in config)
  LINE_COMPANY_NAME?: string;    // set per call: that company's name, for an own line
  LINE_INDUSTRY?: string;        // set per call: the line company's kind of work (an own line only)
  LINE_FACTS?: string;           // set per call: what an own line's assistant may tell callers
  REALTIME_DEPLOYMENT?: string;  // deployment name
  MS_CLIENT_ID?: string;         // the Microsoft Entra app (multi-tenant, Mail.Read delegated)
  MS_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;     // Google Cloud OAuth client (gmail.readonly, Testing until verified)
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_AGENT_ID?: string;      // the same project's client marked as an AI agent: linked Drive, Sheets and Calendar only
  GOOGLE_AGENT_SECRET?: string;
  // This server's own app at each service people sign in to with one press (worker/src/ops/shared-apps.ts).
  SHARED_APPS?: string;          // who gets each one, and the off switch: "meta=<company id> youtube=*"; unset: nobody
  SHARED_YOUTUBE_ID?: string;
  SHARED_YOUTUBE_SECRET?: string; SHARED_GCAL_ID?: string; SHARED_GCAL_SECRET?: string;
  SHARED_TIKTOK_ID?: string;
  SHARED_TIKTOK_SECRET?: string;
  SHARED_META_ID?: string;
  SHARED_META_SECRET?: string;
  MAIL_TOKEN_KEY?: string;       // base64 32 bytes: encrypts stored mail refresh tokens and signs OAuth state
  MAIL_SEND?: string;            // providers whose mailboxes may turn on replies, e.g. "google,m365"; unset: replies show nowhere
  MAIL_INBOUND_KEY?: string;     // shared with whatever posts forwarded mail here
  MAIL_INBOUND_DOMAIN?: string;  // the domain forwarding addresses are on
  AIRCALL_DEFAULT_COMPANY?: string;
  // Online payments (Stripe Connect, worker/src/ops/payments.ts). Test keys only unless STRIPE_LIVE=1.
  STRIPE_SECRET_KEY?: string;     // restricted platform key
  STRIPE_WEBHOOK_CONNECT?: string; // signing secret of /api/stripe/connect (snapshot events from connected accounts)
  STRIPE_WEBHOOK_ACCOUNTS?: string; // signing secret of /api/stripe/accounts (thin v2 account events)
  STRIPE_WEBHOOK_BILLING?: string; // signing secret of /api/stripe/billing (the server owner's own account)
  BILLING_LIVE_FROM?: string;     // the day live seat billing opened: workspaces with no card stay open until then
  SIGNUP_DONE_URL?: string;       // page Stripe sends a new paying owner to first; it must forward to APP_URL/?signup=paid (unset: straight to the app)
  HALF_OFF_UNTIL?: string;        // an ISO time: sign-ups after it pay full price from the first month (unset: the offer runs on)
  BILLING_ENFORCE?: string;       // tests only: lock unpaid workspaces without a live key
  TRIAL_AI_USD?: string;          // what the AI may cost in a workspace with no card (default 100)
  TRIAL_BUILD_CAD?: string;       // custom building in the free days, Canadian dollars (default 5)
  FX_URL?: string;                // tests only: a stand-in for the Bank of Canada's rate
  SIGNUP_DAILY?: string;          // set only to hold sign-ups back: past this many in a day (0: all of them) they wait for a person
  STRIPE_LIVE?: string;           // '1' allows a live key
  STRIPE_API_BASE?: string;       // only for tests: a local stand-in for https://api.stripe.com // company id that gets calls from numbers we have never texted or spoken to
  // The builder agent (ops/builder): sealed computers in Azure OR a local Docker image for self-hosted / BYOK runners.
  BUILDER_GROUP?: string; BUILDER_IMAGE?: string; BUILDER_REGION?: string; BUILDER_CLIENT_ID?: string; BUILDER_COMPANIES?: string;
  BUILDER_RUNNER?: string;        // 'docker' | 'azure' (auto-detects Azure when configured, else Docker when BUILDER_DOCKER_IMAGE is set)
  BUILDER_DOCKER_IMAGE?: string;  // local Docker image built from builder/Dockerfile (runs with --network=none, --cap-drop=ALL, non-root user)
  BUILDER_DOCKER_BIN?: string;    // optional path to docker binary (default 'docker')
  BUILD_CREW?: string; BUILDER_LEAD?: string; AI_DRAW?: string;
  AI_KEY_COMPANIES?: string;      // a company's own OpenAI or Anthropic key (ops/ai-key): who may add one, by id, or 'all'; left out, only free accounts
  FREE_ACCOUNTS?: string;         // 'on': the sign-up page offers a free account with no card (signup.ts, ops/free.ts); left out, it doesn't
  SIGNUP_COUNTS?: string;         // 'on': daily totals of how many sign-ups reach each step, no names (signup-counts.ts)
  WEBSITE_COMPANIES?: string;     // building websites (ops/builder/siteson): 'all' or comma-separated company IDs
  SITE_DOMAINS?: string;          // custom domains for websites (ops/builder/domain)
  SHARED_CLOUDFLARE_ID?: string; SHARED_CLOUDFLARE_SECRET?: string;
  GMAIL_AGENT?: string; GMAIL_SIGNIN?: string;
  PASSWORDS_COMPANIES?: string;   // shared team passwords (ops/passwords): 'all' or company IDs
  PASSWORDS_FILL_COMPANIES?: string;
  LIVE_BROWSER_COMPANIES?: string; // the live browser (ops/livebrowser): the companies it is on for, by id, or 'all'; left out, nobody
  GOOGLE_AI_ID?: string; GOOGLE_AI_SECRET_HASH?: string; GOOGLE_AI_REDIRECTS?: string;
  OPENAI_APPS_WORD?: string; GOOGLE_APPS_WORDS?: string;
  OWN_AI_COMPANIES?: string;      // people's own AI (ops/own-ai): the companies it is open to, by id, or 'all'; left out, nobody
  OWN_AI_GOOGLE_TOOLS?: string;   // 'on' to allow proxying Google Drive/Sheets/Calendar & YouTube via /mcp
  BUILDER_TOKEN?: string;         // only for running it from a Mac
  IDENTITY_ENDPOINT?: string; IDENTITY_HEADER?: string; // given by Azure to the app's own identity
  // Companies created by sign-up approval live in their own Postgres schema (Node/Azure only; see server/env.ts).
  schemaDb?: (schema: string) => D1Database;
  provisionSchema?: (schema: string) => Promise<void>;
  dropSchema?: (schema: string) => Promise<void>;   // a company leaving: its schema and every table in it, for good
  BLOB_SAS_URL?: string;       // optional: Azure Blob container URL + SAS for photos; without it photos stay in Postgres        // mailto: used in VAPID claims
}

export interface User { id: string; email: string; name: string; company: string; phone: string; role: string; is_test?: number; kind?: string; username?: string | null; profile?: string }
