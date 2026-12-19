// Cloudflare Pages Function: /api/message
// POST {name, email, phone?, message, website} - a customer's message from the Contact Us page.
// Emailed to OWNER_EMAIL with the customer as reply-to. "website" is a hidden trap field for bots.
import { esc, send } from "./book.js";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const line = (v, max) => String(v ?? "").replace(/[\r\u0000-\u001f]+/g, " ").trim().slice(0, max);
const EMAIL = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

export async function onRequestPost({ request, env }) {
  if (!env.RESEND_API_KEY || !env.FROM_EMAIL) return json({ ok: false, error: "not_configured" }, 503);
  let b;
  try { b = await request.json(); } catch { return json({ ok: false, error: "bad_request" }, 400); }
  if (b && b.website) return json({ ok: true }); // a bot filled the hidden field: pretend it worked
  const name = line(b.name, 100), email = line(b.email, 150), phone = line(b.phone, 30);
  const message = String(b.message ?? "").replace(/[\u0000-\u0008\u000b-\u001f]+/g, " ").trim().slice(0, 2000);
  const field = name.length < 2 ? "name" : !EMAIL.test(email) || email.includes("..") ? "email" : message.length < 5 ? "message" : null;
  if (field) return json({ ok: false, error: "invalid", field }, 400);
  if (env.BOOKINGS) { // 5 messages an hour per visitor
    try {
      const ip = request.headers.get("cf-connecting-ip") || "x";
      const k = `rl:msg:${ip}:${Math.floor(Date.now() / 3600000)}`;
      const n = Number(await env.BOOKINGS.get(k)) || 0;
      if (n >= 5) return json({ ok: false, error: "rate_limited" }, 429);
      await env.BOOKINGS.put(k, String(n + 1), { expirationTtl: 3700 });
    } catch {}
  }
  try {
    await send(env, {
      from: env.FROM_EMAIL,
      to: [env.OWNER_EMAIL || "info@gokablades.com"],
      reply_to: email,
      subject: `Website message from ${name}`,
      html: `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1a1a1a"><p><b>New message from the website</b></p><p>${esc(name)}<br>${esc(email)}${phone ? "<br>" + esc(phone) : ""}</p><p style="white-space:pre-wrap;border-left:4px solid #F7E631;padding:6px 12px;background:#fafafa">${esc(message)}</p><p style="color:#666;font-size:13px">Reply to this email to answer ${esc(name)} directly.</p></div>`,
      text: `New message from the website\n\n${name}\n${email}${phone ? "\n" + phone : ""}\n\n${message}\n\nReply to this email to answer ${name} directly.`,
    });
  } catch { return json({ ok: false, error: "email_failed" }, 502); }
  return json({ ok: true });
}

export const onRequest = () => json({ ok: false, error: "method_not_allowed" }, 405);
