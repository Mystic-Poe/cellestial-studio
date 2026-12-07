// The Google review link: the /survey page's "Leave the review" button and the
// one-week follow-up email (workers/onboard/src/followup.ts) both read it.
// Empty on purpose until the Google Business Profile is out of verification:
// @gro supplies the real link then, and this one line is the whole change
// (then deploy the site and the onboard Worker). While it is empty the button
// shows but is disabled, and the email carries the survey link alone.
export const REVIEW_LINK: string = '';
