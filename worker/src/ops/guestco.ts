// No imports on purpose: guest.ts loads this early, and pulling demo.ts in there broke the app's import order.
/** The company /try opens and the guest demo's samples follow: the one marked guestDemo, else the first presentation
 *  company. */
export function guestCompany<T extends { settings?: string | null }>(rows: T[]): T | undefined {
  const s = (r: T) => { try { return JSON.parse(r.settings || '{}'); } catch { return {}; } };
  return rows.find(r => s(r).presentation === true && s(r).guestDemo === true) ?? rows.find(r => s(r).presentation === true);
}

