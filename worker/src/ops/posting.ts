// OSS edition stub: social posting workflows are part of OSMOSIS Cloud.
export const POST_MS = 210_000;
export interface Source { name: string; mime: string; size: number; part: (from: number, to: number) => Promise<AsyncIterable<Uint8Array>> }
export interface Going { via: any; name: string; args: any; file?: Source; base: string; app: string; key: (again?: boolean) => Promise<string>; test?: string; ms?: number }
export async function sourceOf(_env: any, _db: any, _ref: string, _name: string): Promise<Source> { throw new Error('Social posting is part of OSMOSIS Cloud.'); }
export async function fileFor(_c: any, _want: unknown, _any = false): Promise<{ id: string; name: string; ref: string }> { throw new Error('Social posting is part of OSMOSIS Cloud.'); }
export function readPost(_via: any, a: any) { return a; }
export async function preparePost(_c: any, _via: any, _put: any, raw: any) { return raw; }
export async function stillTheirs(_c: any, _via: any, _a: any): Promise<Source | undefined> { return undefined; }
export async function stillThere(_c: any, _a: any): Promise<Source> { throw new Error('Social posting is part of OSMOSIS Cloud.'); }
export async function post(_g: Going): Promise<Record<string, unknown>> { throw new Error('Social posting is part of OSMOSIS Cloud.'); }
