declare module '*.css';
declare module '*?worker&url' { const u: string; export default u; }
// Vite's import.meta.glob, declared here instead of vite/client so the worker types stay clean.
interface ImportMeta { glob(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown> }
