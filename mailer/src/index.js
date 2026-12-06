// eitny-mailer: sends transactional email for the website through Cloudflare Email Sending.
// It has no public address (workers_dev = false, no routes). Only the Pages project reaches it,
// through the MAILER service binding. The sender is fixed; the site chooses recipient, subject and text.
const FROM = { email: 'no-reply@eitnyventures.com', name: 'Eitny Ventures' };
const REPLY_TO = 'hello@eitnyventures.com';
const EMAIL = /^[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]{1,190}\.[a-z]{2,24}$/i;

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json' } });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Plain text is the source. HTML is the same text, escaped, with https links made clickable.
function toHtml(text) {
  const body = esc(text).replace(/https:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#0b0505">${u}</a>`).replace(/\n/g, '<br>');
  return `<!doctype html><html><body style="margin:0;background:#f4f0f0;padding:24px;font:16px/1.5 Arial,Helvetica,sans-serif;color:#0b0505">`
    + `<div style="max-width:560px;margin:0 auto;background:#fffafa;border-left:6px solid #ff0000;padding:28px">`
    + `<p style="margin:0 0 18px;font-weight:700;font-size:18px">Eitny Ventures</p>${body}</div></body></html>`;
}

export default {
  async fetch(request, env) {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/send') return json({ ok: false, error: 'not_found' }, 404);
    let m;
    try { m = await request.json(); } catch { return json({ ok: false, error: 'bad_json' }, 400); }
    if (!EMAIL.test(m.to || '') || typeof m.subject !== 'string' || typeof m.text !== 'string' || m.subject.length > 200 || m.text.length > 20000)
      return json({ ok: false, error: 'bad_message' }, 400);
    try {
      const r = await env.EMAIL.send({
        from: FROM, to: m.to, subject: m.subject.replace(/[\r\n]+/g, ' '), text: m.text, html: toHtml(m.text),
        replyTo: EMAIL.test(m.replyTo || '') ? m.replyTo : REPLY_TO,
      });
      return json({ ok: true, id: r.messageId });
    } catch (e) {
      console.error('send failed', e && e.code, e && e.message);
      return json({ ok: false, error: (e && e.code) || 'send_failed' }, 502);
    }
  },
};
