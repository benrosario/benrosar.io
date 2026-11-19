// The original Next/Node comparison runtime has no analytics storage.
// vite.config.ts replaces this module with the native Cloudflare implementation.
export const env: Partial<Cloudflare.Env> = {};
