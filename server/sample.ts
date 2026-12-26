// The made-up company a new server opens with, so the first screen is not empty: Fairmeasure Instruments, with its jobs,
// quotes, invoices, rentals and lists. Anyone can look around it at /try without signing in and without changing anything.
// The first person to sign in is made its owner, so they can try saving too. SAMPLE_COMPANY=off leaves it out.
import { ensureServiceDemo } from '../worker/src/ops/service-demo';
import { moneySlot } from '../worker/src/ops/currency-scope';

export async function openSample(env: any) {
  if (process.env.SAMPLE_COMPANY === 'off') return;
  const t = Date.now();
  // A sample that won't load must never keep the server from opening.
  try { const r = await moneySlot(() => ensureServiceDemo(env)); if (r.made) console.log(`Loaded the sample company in ${((Date.now() - t) / 1000).toFixed(1)} s`); }
  catch (e: any) { console.error(`The sample company didn't load (the rest works): ${e?.message ?? e}`); }
}
