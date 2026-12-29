// Single capability and tier helper for the /mcp plugin (Rylee, 2026-12-29).
// Keeps hosted SaaS, Free + BYOK, and AGPLv3 self-hosted parity explicit in one place instead of scattering plan checks.
import type { Env } from './env';
import type { Access } from './ops/access';
import type { OwnAiSettings, Grant } from './ops/own-ai';
import { builderOn } from './ops/builder/routes';
import { useDockerRunner } from './ops/builder/computer';
import { socialOf, isGoogleWorkspaceLink } from './ops/social-keep';
import { aiState } from './company-ai';

export interface McpCaps {
  /** Level the current grant effectively holds (within owner role cap). */
  level: Access;
  /** Low-risk batch/direct writes run without waiting for Allow when owner + user both opted in. */
  autoLowRisk: boolean;
  /** File reading, upload tickets, small inline uploads, and signed download links. */
  files: boolean;
  /** Proxy connected outside tools (Cloudflare, GitHub, Linear, Notion, etc.). */
  outside: boolean;
  /** Google Drive/Sheets/Calendar and YouTube stay off on /mcp unless OWN_AI_GOOGLE_TOOLS=on. */
  googleOutside: boolean;
  /** Deterministic $0 specs: Claude writes ViewSpec/CalcSpec/PageDef/Alert/Ad directly and OSMOSIS checks + saves them. */
  directSpecs: boolean;
  /** OSMOSIS/BYOK AI drafting routes (free when the company uses its own key or self-hosts). */
  aiDraft: boolean;
  aiMode: 'ours' | 'own' | 'local' | 'none';
  /** Full custom apps / websites / films work on any API key with either a local Docker runner (BUILDER_DOCKER_IMAGE) or cloud sandbox. */
  builder: boolean;
  builderRunner: 'docker' | 'azure' | 'none';
  builderWhy: string;
  /** Max items accepted in a single prepare_batch call. */
  batchLimit: number;
  /** Is this a Free account on hosted SaaS (still limited by 1 GB storage and no Service Road-funded cloud sandbox)? */
  isFreeHosted: boolean;
}

/** True when a connected outside link belongs to Google Drive/Sheets/Calendar, Analytics/Search Console, Gmail, or YouTube.
 *  Checks name/host directly too because askLinks() omits known/tools fields. */
export function isGoogleOrYouTubeLink(l: { known?: string; name?: string; host?: string; kind?: string; tools?: string }): boolean {
  const base = { known: l.known ?? '', name: l.name ?? '', host: l.host ?? '', kind: l.kind ?? 'api', tools: l.tools ?? '' };
  const hay = `${base.known} ${base.name} ${base.host}`;
  return socialOf(base) === 'youtube'
    || isGoogleWorkspaceLink(base)
    || /(you ?tube|google|googleapis\.com|gstatic\.com|gmail|gdrive|gcal|search console)/i.test(hay);
}

export const googleOutsideOpen = (env: Env) => env.OWN_AI_GOOGLE_TOOLS === 'on';

/** Compute effective capabilities for this request's grant, company settings, role, and hosting mode. */
export async function mcpCaps(
  env: Env,
  tenant: any,
  settings: OwnAiSettings,
  grant: Grant,
  level: Access,
  role: string,
): Promise<McpCaps> {
  const ai = await aiState(env, tenant.company.id).catch(() => ({ mode: 'ours' as const, free: false, provider: '' as const, problem: '' }));
  const bOn = builderOn(env, tenant);
  const runner: 'docker' | 'azure' | 'none' = !bOn ? 'none' : useDockerRunner(env) ? 'docker' : 'azure';
  const builderWhy = role !== 'owner'
    ? 'Only a company owner can plan, change, or publish custom apps and websites.'
    : tenant.free && !useDockerRunner(env)
      ? 'Full custom app builds work with any OpenAI or Anthropic key when you run a local Docker build runner (BUILDER_DOCKER_IMAGE) or use a hosted plan with Service Road’s build computer. Direct dashboards, calculators, pages, alerts, and ad drafts still work here at $0 in OSMOSIS AI credits.'
      : !bOn
        ? 'No build runner is configured on this server yet. Set BUILDER_DOCKER_IMAGE for local Docker builds, or configure Azure sandboxes.'
        : !settings.builderEnabled
          ? 'An owner turned custom app building off for connected AI apps in Connections.'
          : '';
  return {
    level,
    autoLowRisk: level !== 'look' && settings.autoLowRisk && !!grant.auto_low_risk,
    files: settings.filesEnabled,
    outside: settings.outsideEnabled,
    googleOutside: googleOutsideOpen(env),
    directSpecs: true,
    aiDraft: ai.mode !== 'none',
    aiMode: ai.mode,
    builder: role === 'owner' && settings.builderEnabled && bOn,
    builderRunner: runner,
    builderWhy,
    batchLimit: Math.max(1, Math.min(200, Number(settings.batchLimit) || 50)),
    isFreeHosted: ai.free,
  };
}

/** Kinds that qualify as low-risk reversible Tier 1 writes when opt-in auto-approve is turned on.
 *  Deletes, removals, cancellations, merges, retiring, money (invoices/POs/orders), list buttons (can make POs),
 *  external publishing, and AI-credit spend are NEVER in this set. */
export const LOW_RISK_KINDS = new Set([
  'add_record',
  'add_records',
  'change_record',
  'change_records',
  'add_list',
  'add_columns',
  'add_follow_up',
  'change_follow_up',
  'save_prompt',
  'add_customer',
  'change_customer',
  'add_contact',
  'change_contact',
  'add_deal',
  'add_quote',
  'add_comment',
  'add_folder',
  'move_or_rename_file',
  'save_ad_manual',
  'add_site',
  'add_supplier',
  'change_supplier',
  'add_equipment',
  'add_price_item',
  'change_price_item',
]);

export function isLowRiskChange(kind: string, body?: Record<string, any>): boolean {
  if (kind === 'change_deal' && body?.stage !== 'won' && body?.stage !== 'lost') return true;
  if (kind === 'change_unit' && body?.status !== 'retired') return true;
  if (kind === 'change_person' && body?.status !== 'inactive') return true;
  if (kind === 'change_list' && body?.visibility !== 'shared') return true;
  return LOW_RISK_KINDS.has(kind);
}
