// The one-week follow-up emails. Run: node workers/onboard/test/followup.test.mjs
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeD1 } from './fake-d1.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { sendFollowups, followupMail, FOLLOWUP_AFTER } = await import(
	resolve(here, '../src/followup.ts')
);
const worker = (await import(resolve(here, '../src/index.ts'))).default;

let sent;
let resendOk;
globalThis.fetch = async (url, init) => {
	if (String(url) === 'https://api.resend.com/emails') {
		sent.push(JSON.parse(init.body));
		return new Response('{}', { status: resendOk ? 200 : 500 });
	}
	return new Response('{}', { status: 500 });
};

const NOW = Date.UTC(2026, 11, 20, 16);
const DAY = 86400_000;
let db;
const env = (over = {}) => ({
	DB: db,
	RESEND_API_KEY: 're_test',
	NOTIFY_FROM: 'contact@cellestialstudio.com',
	NOTIFY_TO: 'gabriel@example.com',
	...over,
});
let n = 0;
const add = (f) =>
	db
		.prepare(
			`INSERT INTO clients (id, code, name, email, mode, stage, stage_at, intake, checklist, status, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, '{}', '{}', ?, 0, 0)`,
		)
		.bind(
			`c${++n}`,
			`code${n}`,
			f.name ?? 'Test Bakery',
			f.email ?? 'owner@example.com',
			f.mode ?? 'live',
			f.stage ?? 'live',
			f.stage_at,
			f.status ?? 'active',
		)
		.run()
		.then(() => `c${n}`);
const followedUp = async (id) =>
	(await db.prepare('SELECT followup_at FROM clients WHERE id = ?').bind(id).first()).followup_at;

let pass = 0;
const t = async (name, fn) => {
	db = fakeD1();
	sent = [];
	resendOk = true;
	await fn();
	console.log('  ok  -', name);
	pass++;
};

await t('seven days after go-live: the client gets the survey, once', async () => {
	const due = await add({ stage_at: NOW - FOLLOWUP_AFTER });
	const early = await add({ stage_at: NOW - 6 * DAY, email: 'early@example.com' });
	assert.equal(await sendFollowups(env(), NOW, ''), 1);
	const toClient = sent.filter((m) => m.to[0] === 'owner@example.com');
	assert.equal(toClient.length, 1);
	assert.match(toClient[0].text, /https:\/\/cellestialstudio\.com\/survey\//);
	assert.equal(toClient[0].reply_to, 'gabriel@example.com');
	assert.equal(toClient[0].from, 'contact@cellestialstudio.com');
	// Gabriel hears that it went.
	assert.ok(
		sent.some((m) => m.to[0] === 'gabriel@example.com' && /one-week survey/.test(m.subject)),
	);
	assert.equal(await followedUp(due), NOW);
	assert.equal(await followedUp(early), null);
	// The next day's run doesn't send it again.
	sent = [];
	assert.equal(await sendFollowups(env(), NOW + DAY, ''), 1, 'only the other client, now due');
	assert.deepEqual(
		sent.filter((m) => m.to[0] !== 'gabriel@example.com').map((m) => m.to[0]),
		['early@example.com'],
	);
});

await t('the review link goes in only once it is set', async () => {
	const c = { id: 'x', name: 'B', email: 'b@example.com', mode: 'live' };
	assert.doesNotMatch(followupMail(c, '').text, /review/i);
	const m = followupMail(c, 'https://g.page/r/abc/review');
	assert.match(m.text, /Google review/);
	assert.match(m.text, /https:\/\/g\.page\/r\/abc\/review/);
	assert.doesNotMatch(m.subject, /TEST/);
	assert.match(followupMail({ ...c, mode: 'test' }, '').subject, /^\[TEST\] /);
});

await t('not live, archived, or no email: nothing sent', async () => {
	await add({ stage: 'review', stage_at: NOW - 30 * DAY });
	await add({ status: 'archived', stage_at: NOW - 30 * DAY });
	await add({ email: '', stage_at: NOW - 30 * DAY });
	assert.equal(await sendFollowups(env(), NOW, ''), 0);
	assert.equal(sent.length, 0);
});

await t('a failed send is tried again the next day', async () => {
	const id = await add({ stage_at: NOW - 8 * DAY });
	resendOk = false;
	assert.equal(await sendFollowups(env(), NOW, ''), 0);
	assert.equal(await followedUp(id), null);
	resendOk = true;
	assert.equal(await sendFollowups(env(), NOW + DAY, ''), 1);
});

await t('without Resend set up it does nothing and does not throw', async () => {
	await add({ stage_at: NOW - 8 * DAY });
	assert.equal(await sendFollowups(env({ RESEND_API_KEY: undefined }), NOW, ''), 0);
	assert.equal(await sendFollowups({}, NOW, ''), 0);
	assert.equal(sent.length, 0);
});

await t('the cron entry point runs it', async () => {
	await add({ stage_at: Date.now() - 8 * DAY });
	const waits = [];
	await worker.scheduled({}, env(), { waitUntil: (p) => waits.push(p) });
	assert.equal(await waits[0], 1);
});

await t(
	'clients more than a week past go-live when the migration lands are marked done',
	async () => {
		// fakeD1 applied 0007 to an empty table; re-run its backfill on a fresh old client.
		const id = await add({ stage_at: Date.now() - 20 * DAY });
		const recent = await add({ stage_at: Date.now() - 2 * DAY });
		await db
			.prepare(
				"UPDATE clients SET followup_at = stage_at WHERE stage = 'live' AND stage_at < (unixepoch() * 1000 - 7 * 86400000)",
			)
			.run();
		assert.notEqual(await followedUp(id), null);
		assert.equal(await followedUp(recent), null);
	},
);

console.log(`onboard followup: ${pass} passed`);
