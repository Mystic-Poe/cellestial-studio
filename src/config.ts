// Public identifiers only. Nothing secret ever goes in this file.

// Turnstile widget "cellestial-contact-form". Public by design: it ships in the
// page HTML. PUBLIC_TURNSTILE_SITE_KEY overrides it, e.g. with Cloudflare's
// always-pass test key 1x00000000000000000000AA for local work.
export const TURNSTILE_SITE_KEY: string =
	import.meta.env.PUBLIC_TURNSTILE_SITE_KEY ?? '0x4AAAAAAGAXa00iSv2HhMz-';

// The Google review link lives in review-link.ts, so the onboard Worker can
// read it too (this file uses Astro's import.meta.env, which a Worker lacks).
export { REVIEW_LINK } from './review-link.ts';
