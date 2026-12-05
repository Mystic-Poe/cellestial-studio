// A client's star on the homepage sky.
//
// Creating a client (not a test one) lights the next empty star for every
// visitor, as if they had claimed it: the first figure of the flight that
// still has an empty star, and the first empty star in it. The star's words
// are what Gabriel typed for it, or, if he typed nothing, the client's own
// "What you do" answer once their intake is in. When their site is live the
// star carries its address, and the sky shows the site.
//
// The stars live in the contact Worker's store (workers/contact, STARS:
// one record each, star:slot-N). Both Workers are bound to it. Nothing here
// can cost a save: a store that fails leaves the client record as it was.

import { CONSTELLATIONS } from '../../../src/content/constellations.ts';
import { type ClientRow, type D1, takenSlots, updateClient } from './store.ts';

/** The part of a KV namespace this needs. */
export interface StarsKV {
	get(key: string): Promise<string | null>;
	put(key: string, value: string): Promise<void>;
	delete(key: string): Promise<void>;
	list(options: { prefix: string }): Promise<{ keys: { name: string }[] }>;
}

export interface StarEnv {
	STARS?: StarsKV;
}

/** One client's star, as the contact Worker reads it. Approved: Gabriel wrote or accepted it. */
interface ClientStar {
	ask: string;
	at: string;
	approved: true;
	client: string;
	url?: string;
}

const PREFIX = 'star:';

/** The next empty star: figures in flight order, stars in the figure's own order. */
export function nextSlot(taken: ReadonlySet<string>): string | null {
	for (const figure of CONSTELLATIONS) {
		for (const star of figure.stars) {
			if (star.slot && !taken.has(star.slot)) return star.slot;
		}
	}
	return null;
}

/** What the star says. */
export const starText = (c: ClientRow): string =>
	c.star_ask || (c.intake_at !== null ? c.intake.about : '');

/** The site the star shows: only once it is live. */
export const starUrl = (c: ClientRow): string => (c.stage === 'live' ? c.live_url : '');

async function read(kv: StarsKV, slot: string): Promise<Partial<ClientStar> | null> {
	try {
		const v = JSON.parse((await kv.get(PREFIX + slot)) ?? 'null');
		return v && typeof v === 'object' ? (v as Partial<ClientStar>) : null;
	} catch {
		return null;
	}
}

/** Empty the client's star, if it is still theirs. */
export async function dropStar(kv: StarsKV | undefined, c: ClientRow): Promise<void> {
	if (!kv || !c.star_slot) return;
	try {
		if ((await read(kv, c.star_slot))?.client === c.id) await kv.delete(PREFIX + c.star_slot);
	} catch {
		// The star stays lit; the owner can take it back from the sky's own store.
	}
}

/**
 * Make the sky agree with the client record. A test client has no star. With
 * `assign`, a client that has none is given the next empty one. Returns the
 * record as it now stands.
 */
export async function syncStar(
	kv: StarsKV | undefined,
	db: D1,
	c: ClientRow,
	opts: { assign?: boolean } = {},
): Promise<ClientRow> {
	if (!kv) return c;
	try {
		if (c.mode === 'test') {
			if (!c.star_slot) return c;
			await dropStar(kv, c);
			return (await updateClient(db, c.id, { star_slot: null })) ?? c;
		}

		let slot = c.star_slot;
		let held: Partial<ClientStar> | null = null;
		if (slot) {
			held = await read(kv, slot);
			// Somebody else's by now: never written over.
			if (held && held.client !== c.id) return c;
		} else {
			if (!opts.assign) return c;
			// The store's own list can lag a write by a minute; the client table cannot.
			const { keys } = await kv.list({ prefix: PREFIX });
			const taken = new Set(keys.map((k) => k.name.slice(PREFIX.length)));
			for (const s of await takenSlots(db)) taken.add(s);
			slot = nextSlot(taken);
			if (!slot) return c;
		}

		const url = starUrl(c);
		const next: ClientStar = {
			ask: starText(c),
			at: typeof held?.at === 'string' ? held.at : new Date().toISOString(),
			approved: true,
			client: c.id,
			...(url ? { url } : {}),
		};
		const same =
			held !== null &&
			held.ask === next.ask &&
			held.approved === true &&
			(held.url ?? '') === (next.url ?? '');
		if (!same) await kv.put(PREFIX + slot, JSON.stringify(next));
		if (slot === c.star_slot) return c;
		return (await updateClient(db, c.id, { star_slot: slot })) ?? c;
	} catch {
		return c;
	}
}
