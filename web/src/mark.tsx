// The OSMOSIS mark and wordmark, drawn from 31-brand/logos/osmosis (build.py there is the source). Colour follows the text.
import { AGENT, PRODUCT } from '../../worker/src/brand';

const OUT = 'M90.61 34.41A43.5 43.5 0 1 1 65.59 9.39', IN = 'M28.66 52.62A21.5 21.5 0 1 1 47.38 71.34';

/** The open ring with a smaller one inside. `busy`: OSMO is working, so the rings turn. */
export function Mark({ size = 40, busy = false }: { size?: number; busy?: boolean }) {
  return <svg className={`mark${busy ? ' busy' : ''}`} viewBox="0 0 100 100" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={13} aria-hidden="true"><path d={OUT} /><path d={IN} /></svg>;
}
/** OSMO beside its own messages. */
export const Avatar = () => <span className="osmo" role="img" aria-label={AGENT}><svg viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth={16} aria-hidden="true"><path d="M62.28 9.84A42 42 0 1 0 90.16 37.72" /><circle cx="50" cy="50" r="15" fill="currentColor" stroke="none" /></svg></span>;
/** Behind the sign-in pages: the same mark, very large and faint. */
export const BigMark = () => <svg className="lines" viewBox="0 0 100 100" fill="none" stroke="#fff" strokeWidth={13} aria-hidden="true"><path d={OUT} /><path d={IN} /></svg>;
export const Wordmark = ({ height = 20 }: { height?: number }) => <img className="wordmark" src="/wordmark.svg" alt={PRODUCT} height={height} />;
