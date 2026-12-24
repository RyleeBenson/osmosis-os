// A secret made fresh each time the server starts, for requests the server makes to itself (app.request) that must be
// told apart from the same request sent by a browser. It never leaves the process, so no client can send it.
export const INTERNAL_TOKEN = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
export const INTERNAL_HEADER = 'x-sr-internal';
export const isInternal = (header: string | undefined) => !!header && header.length === INTERNAL_TOKEN.length && header === INTERNAL_TOKEN;
