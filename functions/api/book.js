// Cloudflare Pages Function: POST /api/book
// Emails the invoice to the customer and a copy to the business, using Resend.
// Required environment variables (Cloudflare Pages > Settings > Variables and secrets):
//   RESEND_API_KEY  - secret API key from resend.com
//   FROM_EMAIL      - verified sender, e.g. "Goka Blades <invoices@gokablades.com>"
//   OWNER_EMAIL     - where the business copy goes (defaults to info@gokablades.com)
//   REPLY_TO_EMAIL  - optional; reply-to on the customer invoice (defaults to info@gokablades.com)
//   SITE_URL        - public address of the site, e.g. https://gokablades.com (used for the logo)

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const esc = (x) =>
  String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const clean = (v, max) => String(v ?? "").replace(/[\r\u0000-\u001f]+/g, " ").trim().slice(0, max);

const PICKUP_DAYS = ["Thursday 9am - 2pm", "Friday 9am - 2pm"];
const PAYMENTS = ["Cash", "Card"];

export function buildInvoice(d, now = new Date(), site = "") {
  const n = d.knives;
  const rate = n >= 5 ? 10 : 12;
  const total = n * rate;
  const pad = (x) => String(x).padStart(2, "0");
  const number =
    "GB-" + String(now.getUTCFullYear()).slice(2) + pad(now.getUTCMonth() + 1) + pad(now.getUTCDate()) + "-" +
    String(Math.floor(1000 + Math.random() * 9000));
  const date = now.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
  const delivery = d.sameAddress ? "Same as pickup address" : d.delivery;

  const row = (k, v) =>
    `<tr><td style="padding:6px 0;color:#666;width:150px;vertical-align:top">${k}</td><td style="padding:6px 0;color:#1a1a1a">${esc(v).replace(/\n/g, "<br>")}</td></tr>`;

  const html = `<!doctype html><html><body style="margin:0;background:#f3f3f3;font-family:Arial,Helvetica,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f3f3;padding:24px 12px"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td style="background:#000000;padding:20px 28px;border-bottom:4px solid #F7E631">
<table width="100%" cellpadding="0" cellspacing="0"><tr>
<td>${site ? `<img src="${esc(site)}/logo.png" width="120" alt="Goka Blades" style="display:block;border:0">` : `<b style="color:#fff;font-size:22px">GOKA BLADES</b>`}</td>
<td align="right" style="color:#F7E631;font-size:26px;font-weight:bold;letter-spacing:2px">INVOICE</td>
</tr></table></td></tr>
<tr><td style="padding:28px">
<table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin-bottom:18px"><tr>
<td style="color:#1a1a1a"><b>Invoice no.</b> ${number}<br><b>Date</b> ${esc(date)}</td>
<td align="right" style="color:#555">Goka Blades<br>07463 744999<br>info@gokablades.com</td></tr></table>
<p style="margin:0 0 6px;font-size:13px;color:#666;text-transform:uppercase;letter-spacing:1px">Bill to</p>
<table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin-bottom:18px">
${row("Name", d.name)}${row("Email", d.email)}${row("Phone", d.phone)}
${row("Pickup address", d.pickup)}${row("Delivery address", delivery)}${row("Pickup day", d.pickupDay)}</table>
<table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;border-collapse:collapse">
<tr style="background:#f3f3f3"><td style="padding:10px;font-weight:bold">Description</td><td style="padding:10px;font-weight:bold" align="right">Amount</td></tr>
<tr><td style="padding:10px;border-bottom:1px solid #e5e5e5">Knife sharpening: ${n} x &pound;${rate}${n >= 5 ? "<br><span style=\"color:#666;font-size:12px\">5 or more knives: &pound;10 each applied</span>" : ""}</td><td align="right" style="padding:10px;border-bottom:1px solid #e5e5e5">&pound;${total}</td></tr>
<tr><td style="padding:10px;border-bottom:1px solid #e5e5e5">Pickup and delivery</td><td align="right" style="padding:10px;border-bottom:1px solid #e5e5e5">Free</td></tr>
<tr><td style="padding:14px 10px;font-size:18px;font-weight:bold">Total due</td><td align="right" style="padding:14px 10px;font-size:22px;font-weight:bold">&pound;${total}</td></tr></table>
<p style="margin:14px 0 0;font-size:14px;color:#1a1a1a"><b>Payment:</b> ${esc(d.payment)}. Payment is due on the day of drop-off.</p>
${d.notes ? `<p style="margin:10px 0 0;font-size:14px;color:#1a1a1a"><b>Notes:</b> ${esc(d.notes).replace(/\n/g, "<br>")}</p>` : ""}
<p style="margin:22px 0 0;font-size:14px;color:#1a1a1a">Thank you for choosing Goka Blades. If anything here looks wrong, reply to this email or call 07463 744999.</p>
</td></tr>
<tr><td style="background:#111;padding:14px 28px;color:#bbb;font-size:12px">Goka Blades &middot; Professional Knife Sharpening &middot; Free Pickup &amp; Delivery<br>You received this because a pickup request was made with your email address on our website. See our Privacy Policy on our website for how we use your information.</td></tr>
</table></td></tr></table></body></html>`;

  const text =
    `INVOICE ${number}\nGoka Blades - Professional Knife Sharpening\n07463 744999 | info@gokablades.com\nDate: ${date}\n\n` +
    `Bill to: ${d.name}\n${d.email} | ${d.phone}\n\nPickup address: ${d.pickup}\nDelivery address: ${delivery}\nPickup day: ${d.pickupDay}\n\n` +
    `Knife sharpening: ${n} x £${rate} = £${total}${n >= 5 ? "\n(5+ knives rate of £10 each applied)" : ""}\nPickup and delivery: Free\nTOTAL DUE: £${total}\n\n` +
    `Payment: ${d.payment} - due on the day of drop-off.\n${d.notes ? "Notes: " + d.notes + "\n" : ""}\nThank you for choosing Goka Blades.`;

  return { number, total, html, text };
}

const okEmail = (v) =>
  v.length <= 254 &&
  /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/.test(v) &&
  !v.includes("..");

const okPhone = (v) => {
  if (!/^\+?[\d\s().-]+$/.test(v)) return false;
  let d = v.replace(/[^\d+]/g, "");
  if (d.startsWith("+44")) d = "0" + d.slice(3);
  else if (d.startsWith("0044")) d = "0" + d.slice(4);
  d = d.replace(/^0(?=0)/, "");
  return /^0\d{9,10}$/.test(d) && (!d.startsWith("07") || d.length === 11);
};

const PC = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i;
const okAddr = (v) => {
  if (!PC.test(v)) return false;
  const rest = v.replace(PC, "").replace(/[,.\n]+/g, " ").trim();
  return rest.length >= 5 && rest.split(/\s+/).length >= 2;
};

export function validate(body) {
  const d = {
    name: clean(body.name, 100),
    email: clean(body.email, 150),
    phone: clean(body.phone, 30),
    pickup: clean(body.pickup, 300),
    sameAddress: body.sameAddress === true,
    delivery: clean(body.delivery, 300),
    knives: Number.parseInt(body.knives, 10),
    payment: clean(body.payment, 10),
    pickupDay: clean(body.pickupDay, 40),
    notes: String(body.notes ?? "").replace(/[\u0000-\u0008\u000b-\u001f]+/g, " ").trim().slice(0, 500),
  };
  const err =
    d.name.length < 2 ? "name" :
    !okEmail(d.email) ? "email" :
    !okPhone(d.phone) ? "phone" :
    !okAddr(d.pickup) ? "pickup address" :
    !d.sameAddress && !okAddr(d.delivery) ? "delivery address" :
    !(d.knives > 0 && d.knives <= 200) ? "number of knives" :
    !PAYMENTS.includes(d.payment) ? "payment method" :
    !PICKUP_DAYS.includes(d.pickupDay) ? "pickup day" : null;
  return { d, err };
}

async function send(env, payload) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) throw new Error("email provider " + r.status);
}

export async function onRequestPost({ request, env }) {
  if (!env.RESEND_API_KEY || !env.FROM_EMAIL) return json({ ok: false, error: "not_configured" }, 503);
  let body;
  try {
    if (Number(request.headers.get("content-length") || 0) > 20000) return json({ ok: false, error: "too_large" }, 413);
    body = await request.json();
  } catch {
    return json({ ok: false, error: "bad_request" }, 400);
  }
  if (body && body.website) return json({ ok: true }); // honeypot: silently drop bots

  const { d, err } = validate(body || {});
  if (err) return json({ ok: false, error: "invalid", field: err }, 400);

  const site = String(env.SITE_URL || "").replace(/\/+$/, "");
  const inv = buildInvoice(d, new Date(), site);
  const owner = env.OWNER_EMAIL || "info@gokablades.com"; // where the business copy is delivered
  const replyTo = env.REPLY_TO_EMAIL || "info@gokablades.com"; // where customer replies go
  const subject = `Your Goka Blades pickup request and invoice ${inv.number}`;
  try {
    await send(env, { from: env.FROM_EMAIL, to: [d.email], reply_to: replyTo, subject, html: inv.html, text: inv.text });
    await send(env, {
      from: env.FROM_EMAIL, to: [owner], reply_to: d.email,
      subject: `New pickup request ${inv.number} from ${d.name}`, html: inv.html, text: inv.text,
    });
  } catch {
    return json({ ok: false, error: "send_failed" }, 502);
  }
  return json({ ok: true, invoice: inv.number, total: inv.total });
}

export const onRequest = () => json({ ok: false, error: "method_not_allowed" }, 405);
