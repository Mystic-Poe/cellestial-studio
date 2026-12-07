-- The one-week follow-up (Dec 7): the survey link, and the Google review link
-- once it exists, emailed to a client 7 days after their site goes live.
-- followup_at is when that email went (ms), NULL until then.
ALTER TABLE clients ADD COLUMN followup_at INTEGER;
-- Clients already more than a week past go-live when this lands were handled
-- by hand: don't send them a surprise email on the first run.
UPDATE clients SET followup_at = stage_at
	WHERE stage = 'live' AND stage_at < (unixepoch() * 1000 - 7 * 86400000);
