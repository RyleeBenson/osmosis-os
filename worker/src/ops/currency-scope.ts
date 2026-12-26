// On the server, which company's money is being written. Every request and every scheduled job starts with an empty slot
// (index.ts), and whatever opens a company fills it in: tenantMiddleware, openCompany, tenantFor and the few jobs that read the
// companies table themselves. Everything after that reads it through currency.ts, so no formatter has to be handed the currency.
// One that runs before a company is open can't guess: tests stop there, and the live app says so in its log.
// A slot is about one company at a time: a job that goes through companies does them one after another.
import { AsyncLocalStorage } from 'node:async_hooks';
import { currencyOf, HOME, moneyFrom } from './currency';

const scope = new AsyncLocalStorage<{ code?: string }>();
let told = 0;
moneyFrom(() => {
  const s = scope.getStore(); if (s?.code) return s.code;
  const e = new Error('An amount was written without saying whose money it is (moneyIs)');
  if (process.env.NODE_ENV === 'test') throw e;
  if (Date.now() - told > 60_000) { told = Date.now(); console.error(JSON.stringify({ level: 'error', at: 'currency', message: e.message, stack: e.stack?.split('\n').slice(2, 6).join(' ') })); }
  return HOME;
});
const read = (settings: unknown): any => { if (typeof settings !== 'string') return settings; try { return JSON.parse(settings || '{}'); } catch { return {}; } };
/** One request or one scheduled job. */
export const moneySlot = <T>(work: () => T): T => scope.run({}, work);
/** From here on it is this company's money. Takes its settings, as saved or already read. */
export const moneyIs = (settings: unknown) => { const s = scope.getStore(); if (s) s.code = currencyOf(read(settings)); };
/** Just this piece of work is about this company's money. */
export const inMoneyOf = <T>(settings: unknown, work: () => T): T => scope.run({ code: currencyOf(read(settings)) }, work);
