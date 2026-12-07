// The one-week follow-up: 7 days after a client's site goes live, they get an
// email with the survey link, plus the Google review link once REVIEW_LINK is
// set (src/review-link.ts, shared with the /survey page). Run once a day by the
// Worker's cron (wrangler.jsonc). Each client gets it once: followup_at marks
// it sent, and only a send Resend accepted counts.

import { REVIEW_LINK } from '../../../src/review-link.ts';
import type { MailEnv } from './notify.ts';
import { sendNotice } from './notify.ts';
import type { D1 } from './store.ts';

export const FOLLOWUP_AFTER = 7 * 86400_000;
const SURVEY = 'https://cellestialstudio.com/survey/';

interface Due {
	id: string;
	name: string;
	email: string;
	mode: string;
}

/** The email's subject and text. The review line only when there is a link. */
export function followupMail(c: Due, review = REVIEW_LINK): { subject: string; text: string } {
	const lines = [
		'Hi,',
		'',
		'Your site has been live for a week now. How is it treating you? I’d love to hear, good or bad. It takes about two minutes:',
		'',
		SURVEY,
		...(review
			? [
					'',
					'And if you’re happy with it, a short Google review helps a small studio more than anything:',
					'',
					review,
				]
			: []),
		'',
		'Thank you,',
		'Gabriel',
		'Cellestial Studio',
	];
	return {
		subject: `${c.mode === 'test' ? '[TEST] ' : ''}One week in: how’s your site treating you?`,
		text: lines.join('\n'),
	};
}

/** Sends every follow-up that is due. Returns how many went. Never throws. */
export async function sendFollowups(
	env: MailEnv & { DB?: D1 },
	now = Date.now(),
	review = REVIEW_LINK,
): Promise<number> {
	const db = env.DB;
	if (!db || !env.RESEND_API_KEY || !env.NOTIFY_FROM) return 0;
	let sent = 0;
	try {
		const { results } = await db
			.prepare(
				`SELECT id, name, email, mode FROM clients
				 WHERE stage = 'live' AND status = 'active' AND followup_at IS NULL
				   AND email != '' AND stage_at <= ?`,
			)
			.bind(now - FOLLOWUP_AFTER)
			.all<Due>();
		for (const c of results) {
			const mail = followupMail(c, review);
			if (!(await send(env, c.email, mail))) continue;
			await db.prepare('UPDATE clients SET followup_at = ? WHERE id = ?').bind(now, c.id).run();
			sent++;
			const name = c.name.replace(/[^\p{L}\p{N} .'&-]/gu, '').slice(0, 60) || 'A client';
			await sendNotice(
				env,
				`${c.mode === 'test' ? '[TEST] ' : ''}Onboarding: ${name} got the one-week survey`,
				`${name} was sent the survey link${review ? ' and the review link' : ''}.\nhttps://cellestialstudio.com/dashboard/#c/${encodeURIComponent(c.id)}`,
			);
		}
	} catch {
		// The next day's run picks up anything left.
	}
	return sent;
}

async function send(
	env: MailEnv,
	to: string,
	m: { subject: string; text: string },
): Promise<boolean> {
	try {
		const res = await fetch('https://api.resend.com/emails', {
			method: 'POST',
			headers: {
				authorization: `Bearer ${env.RESEND_API_KEY}`,
				'content-type': 'application/json',
			},
			body: JSON.stringify({
				from: env.NOTIFY_FROM,
				to: [to],
				...(env.NOTIFY_TO ? { reply_to: env.NOTIFY_TO } : {}),
				subject: m.subject,
				text: m.text,
			}),
		});
		return res.ok;
	} catch {
		return false;
	}
}
