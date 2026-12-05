// A client's star on the homepage sky. Run: node workers/onboard/test/star.test.mjs
// Both Workers are run against one store, as they are bound to one in production.
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUD, accessToken, certs, TEAM } from './access-token.mjs';
import { fakeD1 } from './fake-d1.mjs';
import { fakeR2 } from './fake-r2.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const worker = (await import(resolve(here, '../src/index.ts'))).default;
const contact = (await import(resolve(here, '../../contact/src/index.ts'))).default;
const { nextSlot } = await import(resolve(here, '../src/star.ts'));
const { CONSTELLATIONS } = await import(resolve(here, '../../../src/content/constellations.ts'));

globalThis.fetch = async (url) => {
	if (String(url).endsWith('/cdn-cgi/access/certs')) return Response.json(certs);
	return new Response('{}', { status: 500 });
};

const fakeKV = ({ fail = false } = {}) => {
	const items = new Map();
	let writes = 0;
	return {
		items,
		writes: () => writes,
		get: async (k) => items.get(k) ?? null,
		put: async (k, v) => {
			if (fail) throw new Error('KV is down');
			writes++;
			items.set(k, v);
		},
		delete: async (k) => {
			items.delete(k);
		},
		list: async ({ prefix }) => ({
			keys: [...items.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
		}),
	};
};

const ORIGIN = 'https://cellestialstudio.com';
let db;
let kv;
const env = () => ({ ACCESS_TEAM: TEAM, ACCESS_AUD: AUD, DB: db, PHOTOS: fakeR2(), STARS: kv });
const good = await accessToken();
const call = async (path, { method = 'GET', json, admin = true } = {}) => {
	const headers = { 'content-type': 'application/json' };
	if (admin) headers['cf-access-jwt-assertion'] = good;
	const r = await worker.fetch(
		new Request(`${ORIGIN}/api/onboard/${admin ? 'admin' : 'client'}${path}`, {
			method,
			headers,
			body: method === 'GET' ? undefined : JSON.stringify(json ?? {}),
		}),
		env(),
		{ waitUntil() {} },
	);
	return { status: r.status, body: await r.json() };
};
const create = async (over = {}) =>
	(
		await call('/clients', {
			method: 'POST',
			json: { name: 'Test Bakery', email: 'owner@example.com', ...over },
		})
	).body;
const patch = async (id, json) => (await call(`/clients/${id}`, { method: 'PATCH', json })).body;
/** The sky as a visitor's browser is given it. */
const sky = async () =>
	(
		await (
			await contact.fetch(new Request(`${ORIGIN}/api/contact/stars.json`), { STARS: kv })
		).json()
	).stars;

let pass = 0;
const t = async (name, fn) => {
	db = fakeD1();
	kv = fakeKV();
	await fn();
	console.log('  ok  -', name);
	pass++;
};

const FIRST = CONSTELLATIONS[0].stars.filter((s) => s.slot).map((s) => s.slot);

await t('the next star: the first figure with an empty star, its stars in order', async () => {
	assert.equal(nextSlot(new Set()), FIRST[0]);
	assert.equal(nextSlot(new Set([FIRST[0]])), FIRST[1]);
	assert.equal(nextSlot(new Set([FIRST[1]])), FIRST[0]);
	// The first figure full: on to the second.
	assert.equal(nextSlot(new Set(FIRST)), CONSTELLATIONS[1].stars.find((s) => s.slot).slot);
	const all = CONSTELLATIONS.flatMap((c) => c.stars.map((s) => s.slot).filter(Boolean));
	assert.equal(all.length, 146);
	assert.equal(nextSlot(new Set(all)), null);
});

await t('a new client lights the next empty star, its words there for everyone', async () => {
	const c = await create({ star_ask: 'A site for my bakery.' });
	assert.equal(c.star_slot, FIRST[0]);
	assert.equal(c.star_ask, 'A site for my bakery.');
	assert.deepEqual(await sky(), [{ slot: FIRST[0], ask: 'A site for my bakery.' }]);
});

await t(
	'the second client gets the star after it, and a visitor-lit star is passed over',
	async () => {
		kv.items.set(
			`star:${FIRST[1]}`,
			JSON.stringify({ ask: 'x', at: '2026-12-01T00:00:00.000Z', approved: false }),
		);
		const a = await create();
		const b = await create({ name: 'Second' });
		assert.equal(a.star_slot, FIRST[0]);
		assert.equal(b.star_slot, FIRST[2]);
		// The visitor's own star is untouched.
		assert.equal(JSON.parse(kv.items.get(`star:${FIRST[1]}`)).ask, 'x');
	},
);

await t('a store whose list lags still never gives two clients one star', async () => {
	const a = await create();
	const lag = kv.list;
	kv.list = async () => ({ keys: [] });
	const b = await create({ name: 'Second' });
	kv.list = lag;
	assert.notEqual(a.star_slot, b.star_slot);
});

await t('a test client has no star', async () => {
	const c = await create({ mode: 'test', star_ask: 'Not for the sky.' });
	assert.equal(c.star_slot, null);
	assert.deepEqual(await sky(), []);
});

await t('a test client made live gets a star; made a test again, it is emptied', async () => {
	const c = await create({ mode: 'test' });
	const live = await patch(c.id, { mode: 'live' });
	assert.equal(live.star_slot, FIRST[0]);
	assert.equal((await sky()).length, 1);
	const back = await patch(c.id, { mode: 'test' });
	assert.equal(back.star_slot, null);
	assert.deepEqual(await sky(), []);
});

await t(
	'with no words typed, the star is lit and takes the intake answer when it is in',
	async () => {
		const c = await create();
		assert.deepEqual(await sky(), [{ slot: FIRST[0], ask: '' }]);
		// A draft is not an answer yet.
		await call(`/${c.code}/intake`, {
			method: 'PUT',
			admin: false,
			json: { intake: { about: 'We bake bread.' } },
		});
		assert.deepEqual(await sky(), [{ slot: FIRST[0], ask: '' }]);
		const sent = await call(`/${c.code}/intake`, {
			method: 'PUT',
			admin: false,
			json: { intake: { about: 'We bake bread.' }, send: true },
		});
		assert.equal(sent.status, 200);
		assert.deepEqual(await sky(), [{ slot: FIRST[0], ask: 'We bake bread.' }]);
		// The client's own page is told nothing about the star.
		assert.equal('star_slot' in sent.body, false);
	},
);

await t('words typed for the star stand over the intake answer, and can be changed', async () => {
	const c = await create({ star_ask: 'A bakery site.' });
	await patch(c.id, { intake: { about: 'We bake bread.' } });
	assert.equal((await sky())[0].ask, 'A bakery site.');
	await patch(c.id, { star_ask: 'A bakery site with online orders.' });
	assert.equal((await sky())[0].ask, 'A bakery site with online orders.');
	await patch(c.id, { star_ask: '' });
	assert.equal((await sky())[0].ask, 'We bake bread.');
});

await t('going live puts the site on the star; leaving live takes it off', async () => {
	const c = await create({ star_ask: 'A bakery site.' });
	await patch(c.id, { live_url: 'https://bakery.example.com' });
	assert.equal('url' in (await sky())[0], false, 'not before the stage is Live');
	await patch(c.id, { stage: 'live' });
	assert.deepEqual(await sky(), [
		{ slot: FIRST[0], ask: 'A bakery site.', url: 'https://bakery.example.com/' },
	]);
	await patch(c.id, { live_url: 'https://www.bakery.example.com' });
	assert.equal((await sky())[0].url, 'https://www.bakery.example.com/');
	await patch(c.id, { stage: 'review' });
	assert.equal('url' in (await sky())[0], false);
});

await t('live with the address filled in afterwards still reaches the star', async () => {
	const c = await create();
	await patch(c.id, { stage: 'live' });
	assert.equal('url' in (await sky())[0], false);
	await patch(c.id, { live_url: 'https://bakery.example.com' });
	assert.equal((await sky())[0].url, 'https://bakery.example.com/');
});

await t('a save that changes nothing on the star writes nothing to the store', async () => {
	const c = await create({ star_ask: 'A bakery site.' });
	const before = kv.writes();
	await patch(c.id, { notes: 'Called on Monday.' });
	await patch(c.id, { checklist: { domain: true } });
	assert.equal(kv.writes(), before);
});

await t('deleting a client empties their star; archiving keeps it', async () => {
	const c = await create({ star_ask: 'A bakery site.' });
	await patch(c.id, { status: 'archived' });
	assert.equal((await sky()).length, 1);
	assert.equal((await call(`/clients/${c.id}`, { method: 'DELETE' })).status, 200);
	assert.deepEqual(await sky(), []);
	// And the star is free for the next client.
	assert.equal((await create({ name: 'Next' })).star_slot, FIRST[0]);
});

await t('a star that is somebody else’s by now is never written over or emptied', async () => {
	const c = await create({ star_ask: 'A bakery site.' });
	const other = JSON.stringify({ ask: 'Mine.', at: '2026-12-01T00:00:00.000Z', approved: true });
	kv.items.set(`star:${c.star_slot}`, other);
	await patch(c.id, { star_ask: 'Changed.' });
	assert.equal(kv.items.get(`star:${c.star_slot}`), other);
	await call(`/clients/${c.id}`, { method: 'DELETE' });
	assert.equal(kv.items.get(`star:${c.star_slot}`), other);
});

await t('a store that fails never costs the client record', async () => {
	kv = fakeKV({ fail: true });
	const r = await call('/clients', {
		method: 'POST',
		json: { name: 'Test Bakery', email: 'owner@example.com', star_ask: 'A site.' },
	});
	assert.equal(r.status, 201);
	assert.equal(r.body.star_slot, null);
	assert.equal(r.body.star_ask, 'A site.');
});

await t('without the store bound, clients are made as before', async () => {
	kv = undefined;
	const r = await call('/clients', {
		method: 'POST',
		json: { name: 'Test Bakery', email: 'owner@example.com' },
	});
	assert.equal(r.status, 201);
	assert.equal(r.body.star_slot, null);
});

await t('the star’s words: text only, up to 1000 characters', async () => {
	const long = await call('/clients', {
		method: 'POST',
		json: { name: 'A', email: 'a@example.com', star_ask: 'x'.repeat(1001) },
	});
	assert.equal(long.status, 400);
	assert.equal(long.body.field, 'star_ask');
	const c = await create();
	assert.equal(
		(await call(`/clients/${c.id}`, { method: 'PATCH', json: { star_ask: 5 } })).status,
		400,
	);
});

await t('the star’s record names its client and is approved from the start', async () => {
	const c = await create({ star_ask: 'A bakery site.' });
	await patch(c.id, { stage: 'live', live_url: 'https://bakery.example.com' });
	const rec = JSON.parse(kv.items.get(`star:${c.star_slot}`));
	assert.equal(rec.client, c.id);
	assert.equal(rec.approved, true);
});

console.log(`onboard star: ${pass} passed`);
