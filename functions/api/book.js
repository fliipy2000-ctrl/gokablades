// Cloudflare Pages Function: POST /api/book
// Emails the invoice to the customer and a copy to the business, using Resend.
// Required environment variables (Cloudflare Pages > Settings > Variables and secrets):
//   RESEND_API_KEY  - secret API key from resend.com
//   FROM_EMAIL      - verified sender, e.g. "Goka Blades <invoices@gokablades.com>"
//   OWNER_EMAIL     - where the business copy goes (defaults to info@gokablades.com)
//   REPLY_TO_EMAIL  - optional; reply-to on the customer invoice (defaults to info@gokablades.com)
//   SITE_URL        - public address of the site, e.g. https://gokablades.com (used for the logo)
// Route planning (optional): when 3 or more requests are waiting for the same pickup day, the shortest
// collection route is emailed as a Google Maps link.
//   BOOKINGS        - KV namespace binding (Pages > Settings > Bindings) that remembers the week's requests
//   ROUTE_EMAIL     - who gets the route (defaults to fliipy2000@gmail.com)
//   BASE_POSTCODE   - optional start point for the route (e.g. your home or workshop postcode)
// Driver page (/driver) - "10 minutes away" email + text to the customer:
//   DRIVER_PASSCODE - passcode the driver types to open /driver (secret)
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN (secret), TWILIO_FROM - optional, for the text message
//   ORS_API_KEY     - OpenRouteService (api.heigit.org) key (secret) for real drive times in auto alerts; without it a rough estimate is used
//   AUTO_MINUTES    - optional, how many minutes away triggers the alert (default 10)

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export const esc = (x) =>
  String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const clean = (v, max) => String(v ?? "").replace(/[\r\u0000-\u001f]+/g, " ").trim().slice(0, max);

// "Sunday 3pm - 6pm" is the old label, still accepted from pages cached before the window changed.
const PICKUP_DAYS = ["Sunday 3pm - 7pm", "Sunday 3pm - 6pm"];
const PICKUP_LABEL = "Sunday 3pm - 7pm";
const PAYMENTS = ["Cash", "Card"];

const priceOf = (n) => n * (n >= 5 ? 10 : 12);
export function newNumber(now = new Date()) {
  const pad = (x) => String(x).padStart(2, "0");
  return "GB-" + String(now.getUTCFullYear()).slice(2) + pad(now.getUTCMonth() + 1) + pad(now.getUTCDate()) + "-" + String(Math.floor(1000 + Math.random() * 9000));
}

// opts: { banner } plain-text warning shown at the top (owner copy only)
// opts: { number } keep an existing invoice number, { updated } mark it as an updated invoice, { editUrl } private link to change the booking
export function buildInvoice(d, now = new Date(), site = "", opts = {}) {
  const n = d.knives;
  const rate = n >= 5 ? 10 : 12;
  const total = n * rate;
  const pad = (x) => String(x).padStart(2, "0");
  const number = opts.number || newNumber(now);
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
<td align="right" style="color:#F7E631;font-size:26px;font-weight:bold;letter-spacing:2px">INVOICE${opts.updated ? '<br><span style="font-size:13px;letter-spacing:1px">UPDATED</span>' : ""}</td>
</tr></table></td></tr>
<tr><td style="padding:28px">
${opts.banner ? `<p style="margin:0 0 16px;padding:12px 14px;background:#ffd6d6;border:2px solid #c00;border-radius:6px;font-size:14px;color:#600"><b>${esc(opts.banner)}</b></p>` : ""}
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
<p style="margin:18px 0 0;padding:12px 14px;background:#F7E631;border-radius:6px;font-size:14px;color:#000"><b>NOT GOING TO BE HOME?</b> <b>Pickup:</b> Sunday, 3pm - 7pm. <b>Drop off:</b> Monday, 4:30pm - 7:30pm. If you will not be available for either, please let us know on 07463 744999 or by replying to this email. We will also email you a reminder at 9am on both days, with a link to cancel.</p>
${opts.editUrl ? `<p style="margin:18px 0 0;padding:14px;border:2px solid #1a1a1a;border-radius:6px;font-size:14px;color:#1a1a1a"><b>MADE A MISTAKE?</b><br>Wrong address, phone number or number of knives? Click the button to correct your details and resubmit. We will email you an updated invoice.<br><a href="${esc(opts.editUrl)}" style="display:inline-block;margin-top:10px;background:#F7E631;color:#000;padding:10px 16px;text-decoration:none;font-weight:bold;border-radius:4px">Edit my booking</a><br><span style="color:#666;font-size:12px">You can change it until your pickup has been collected. This link is private to you: please do not share it.</span></p>` : ""}
<p style="margin:22px 0 0;font-size:14px;color:#1a1a1a">Thank you for choosing Goka Blades. If anything here looks wrong, reply to this email or call 07463 744999.</p>
</td></tr>
<tr><td style="background:#111;padding:14px 28px;color:#bbb;font-size:12px">Goka Blades &middot; Professional Knife Sharpening &middot; Free Pickup &amp; Delivery<br>You received this because a pickup request was made with your email address on our website. See our Privacy Policy on our website for how we use your information.</td></tr>
</table></td></tr></table></body></html>`;

  const text =
    `${opts.banner ? "*** " + opts.banner + " ***\n\n" : ""}${opts.updated ? "UPDATED INVOICE" : "INVOICE"} ${number}\nGoka Blades - Professional Knife Sharpening\n07463 744999 | info@gokablades.com\nDate: ${date}\n\n` +
    `Bill to: ${d.name}\n${d.email} | ${d.phone}\n\nPickup address: ${d.pickup}\nDelivery address: ${delivery}\nPickup day: ${d.pickupDay}\n\n` +
    `Knife sharpening: ${n} x £${rate} = £${total}${n >= 5 ? "\n(5+ knives rate of £10 each applied)" : ""}\nPickup and delivery: Free\nTOTAL DUE: £${total}\n\n` +
    `Payment: ${d.payment} - due on the day of drop-off.\n${d.notes ? "Notes: " + d.notes + "\n" : ""}\n` +
    (opts.editUrl ? `MADE A MISTAKE? Correct your details and resubmit (until your pickup has been collected). We will email you an updated invoice.\nEdit my booking: ${opts.editUrl}\nThis link is private to you: please do not share it.\n\n` : "") +
    `Thank you for choosing Goka Blades.`;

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

export const PC = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i;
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
  if (!err) d.pickupDay = PICKUP_LABEL;
  return { d, err };
}


// ---------- Route planning ----------
const ROUTE_MIN = 3; // plan a route once a pickup day has this many requests
const KEEP_MS = 9 * 24 * 3600 * 1000;

export const postcodeOf = (addr) => {
  const m = String(addr).match(PC);
  return m ? m[0].toUpperCase().replace(/\s+/g, "").replace(/^(.+)(\d[A-Z]{2})$/, "$1 $2") : null;
};

export async function geocode(postcodes) {
  const out = {};
  const list = [...new Set(postcodes.filter(Boolean))];
  if (!list.length) return out;
  try {
    const r = await fetch("https://api.postcodes.io/postcodes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ postcodes: list }),
    });
    if (!r.ok) return out;
    const j = await r.json();
    for (const it of j.result || []) {
      if (it.result) out[it.query.toUpperCase().replace(/\s+/g, "")] = { lat: it.result.latitude, lon: it.result.longitude };
    }
  } catch {}
  return out;
}

const km = (a, b) => {
  const R = 6371, t = Math.PI / 180;
  const dLat = (b.lat - a.lat) * t, dLon = (b.lon - a.lon) * t;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

// Shortest open route through the stops (start point fixed if given). Exact for up to 8 stops, nearest-neighbour beyond.
export function orderStops(stops, start) {
  const n = stops.length;
  const dist = (a, b) => km(a, b);
  const len = (order) => {
    let t = 0, prev = start || null;
    for (const i of order) { if (prev) t += dist(prev, stops[i]); prev = stops[i]; }
    return t;
  };
  const idx = stops.map((_, i) => i);
  if (n <= 8) {
    let best = null, bestLen = Infinity;
    const rec = (cur, rest) => {
      if (!rest.length) { const l = len(cur); if (l < bestLen) { bestLen = l; best = cur.slice(); } return; }
      for (let k = 0; k < rest.length; k++) rec([...cur, rest[k]], rest.filter((_, j) => j !== k));
    };
    rec([], idx);
    return { order: best, km: bestLen };
  }
  let rest = idx.slice(), cur = [], prev = start || stops[0];
  if (!start) { cur.push(0); rest = rest.slice(1); }
  while (rest.length) {
    let bi = 0;
    for (let k = 1; k < rest.length; k++) if (dist(prev, stops[rest[k]]) < dist(prev, stops[rest[bi]])) bi = k;
    prev = stops[rest[bi]]; cur.push(rest[bi]); rest.splice(bi, 1);
  }
  return { order: cur, km: len(cur) };
}

// Google Maps directions links (max 10 places per link)
export function mapLinks(places) {
  const links = [];
  for (let i = 0; i < places.length - 1; i += 9) {
    const seg = places.slice(i, i + 10);
    if (seg.length < 2) break;
    const q = new URLSearchParams({ api: "1", origin: seg[0], destination: seg[seg.length - 1], travelmode: "driving" });
    if (seg.length > 2) q.set("waypoints", seg.slice(1, -1).join("|"));
    links.push("https://www.google.com/maps/dir/?" + q.toString());
  }
  return links;
}

async function planAndSend(env, day, items) {
  const geo = await geocode([...items.map((x) => postcodeOf(x.pickup)), postcodeOf(env.BASE_POSTCODE || "")]);
  const withGeo = items.map((x) => ({ ...x, g: geo[(postcodeOf(x.pickup) || "").replace(/\s+/g, "")] }));
  const found = withGeo.filter((x) => x.g);
  const missing = withGeo.filter((x) => !x.g);
  const baseKey = (postcodeOf(env.BASE_POSTCODE || "") || "").replace(/\s+/g, "");
  const start = baseKey ? geo[baseKey] : null;
  let ordered = found, totalKm = 0;
  if (found.length > 1 || start) {
    const r = orderStops(found.map((x) => x.g), start);
    ordered = r.order.map((i) => found[i]);
    totalKm = r.km;
  }
  ordered = [...ordered, ...missing];
  const places = ordered.map((x) => x.pickup.replace(/\s*\n+\s*/g, ", "));
  if (env.BASE_POSTCODE) places.unshift(env.BASE_POSTCODE);
  const links = mapLinks(places);
  const to = env.ROUTE_EMAIL || "fliipy2000@gmail.com";
  const lines = ordered.map((x, i) => `${i + 1}. ${x.name} - ${x.pickup.replace(/\s*\n+\s*/g, ", ")} (${x.knives} knives, ${x.phone}) [${x.n}]`);
  const note = missing.length ? `\nCould not place ${missing.length} address(es) on the map automatically; they are added at the end, please check them.` : "";
  const text = `Collection route for ${day} (${items.length} pickups)\n\n${lines.join("\n")}\n\n` +
    links.map((l, i) => `${links.length > 1 ? "Part " + (i + 1) + ": " : "Google Maps route: "}${l}`).join("\n") + note + "\n\nStops are ordered by shortest distance. Google Maps shows the final drive time.";
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1a1a1a"><h2 style="margin:0 0 8px">Collection route: ${esc(day)}</h2><p>${items.length} pickups, ordered for the shortest trip.</p><ol>` +
    ordered.map((x) => `<li><b>${esc(x.name)}</b> &ndash; ${esc(x.pickup.replace(/\s*\n+\s*/g, ", "))}<br><span style="color:#666">${x.knives} knives &middot; ${esc(x.phone)} &middot; ${esc(x.n)}</span></li>`).join("") +
    `</ol>` + links.map((l, i) => `<p><a href="${esc(l)}" style="background:#F7E631;color:#000;padding:10px 16px;text-decoration:none;font-weight:bold;border-radius:4px;display:inline-block">Open ${links.length > 1 ? "part " + (i + 1) + " in " : "in "}Google Maps</a></p>`).join("") +
    (missing.length ? `<p style="color:#b00">Could not place ${missing.length} address(es) on the map automatically; they are added at the end, please check them.</p>` : "") + `</div>`;
  await send(env, { from: env.FROM_EMAIL, to: [to], subject: `Collection route for ${day} (${items.length} pickups)`, html, text });
}

const STORE_KEY = "day:Sunday 3pm - 6pm"; // storage key only: must match DAY_KEY in driver.js and remind.js, so do not change it
const TTL = 10 * 24 * 3600;
const sameTok = (a, b) => {
  a = String(a || ""); b = String(b || "");
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
};
async function loadList(env) {
  let list = [];
  try { list = JSON.parse((await env.BOOKINGS.get(STORE_KEY)) || "[]"); } catch {}
  const now = Date.now();
  return list.filter((x) => now - x.t < KEEP_MS);
}

// Returns false once `key` has been used `limit` times within `ttl` seconds. Never blocks if storage is unavailable.
async function allow(env, key, limit, ttl) {
  if (!env.BOOKINGS) return true;
  try {
    const n = Number(await env.BOOKINGS.get(key)) || 0;
    if (n >= limit) return false;
    await env.BOOKINGS.put(key, String(n + 1), { expirationTtl: ttl });
  } catch {}
  return true;
}

// Cloudflare Turnstile "are you a person" check. Only enforced once TURNSTILE_SECRET is set (Pages > Variables and secrets).
// If Cloudflare's check service itself cannot be reached, bookings are let through rather than blocked.
async function isHuman(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return true;
  if (!token) return false;
  try {
    const f = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: String(token).slice(0, 2100) });
    if (ip && ip !== "unknown") f.set("remoteip", ip);
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: f });
    const j = await r.json();
    return j.success === true;
  } catch {
    return true;
  }
}

// Saves the booking for the driver pages. Throws if storage fails.
async function storeBooking(env, d, number, total, token, rid) {
  const list = await loadList(env);
  list.push({
    n: number, name: d.name, email: d.email, pickup: d.pickup,
    delivery: d.sameAddress ? d.pickup : d.delivery, same: d.sameAddress, notes: d.notes,
    phone: d.phone, knives: d.knives, payment: d.payment, total, t: Date.now(), ctoken: token, rid: rid || undefined,
  });
  await env.BOOKINGS.put(STORE_KEY, JSON.stringify(list), { expirationTtl: TTL });
  return list;
}

async function unstoreBooking(env, number) {
  try {
    const list = (await loadList(env)).filter((x) => x.n !== number);
    await env.BOOKINGS.put(STORE_KEY, JSON.stringify(list), { expirationTtl: TTL });
  } catch {}
}

const editLink = (env, number, token) =>
  env.BOOKINGS && token ? `${String(env.SITE_URL || "https://gokablades.com").replace(/\/+$/, "")}/?edit=${encodeURIComponent(number)}&t=${token}#contact` : "";

// The customer used their private edit link: update the same booking (no duplicate), then send the updated invoice.
async function amendBooking(env, q, d, now) {
  if (!env.BOOKINGS) return json({ ok: false, error: "not_configured" }, 503);
  const id = String((q && q.i) || "");
  const list = await loadList(env);
  const x = list.find((y) => y.n === id);
  if (!x || !sameTok(x.ctoken, q.t)) return json({ ok: false, error: "invalid_link" }, 404);
  if (x.pickupDone || x.pickupCancelled) return json({ ok: false, error: "locked" }, 409);
  const total = priceOf(d.knives);
  Object.assign(x, {
    name: d.name, email: d.email, pickup: d.pickup, delivery: d.sameAddress ? d.pickup : d.delivery, same: d.sameAddress,
    notes: d.notes, phone: d.phone, knives: d.knives, payment: d.payment, total, amendedAt: Date.now(),
  });
  await env.BOOKINGS.put(STORE_KEY, JSON.stringify(list), { expirationTtl: TTL });
  const site = String(env.SITE_URL || "").replace(/\/+$/, "");
  const inv = buildInvoice(d, now, site, { number: x.n, updated: true, editUrl: editLink(env, x.n, x.ctoken) });
  const invOwner = buildInvoice(d, now, site, { number: x.n, updated: true }); // the private edit link goes to the customer only
  const owner = env.OWNER_EMAIL || "info@gokablades.com";
  const replyTo = env.REPLY_TO_EMAIL || "info@gokablades.com";
  try {
    await send(env, { from: env.FROM_EMAIL, to: [d.email], reply_to: replyTo, subject: `Your updated Goka Blades booking ${x.n}`, html: inv.html, text: inv.text });
    await send(env, { from: env.FROM_EMAIL, to: [owner], reply_to: d.email, subject: `UPDATED pickup request ${x.n} from ${d.name}`, html: invOwner.html, text: invOwner.text });
  } catch {
    return json({ ok: false, error: "send_failed" }, 502);
  }
  try { if (list.length >= ROUTE_MIN) await planAndSend(env, d.pickupDay, list); } catch {}
  return json({ ok: true, invoice: x.n, total, amended: true });
}

export async function send(env, payload) {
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
  if (body && (body.website || body.hp)) return json({ ok: true }); // honeypot: silently drop bots

  // Spam guard: a generous limit per visitor address (many customers can share one address on a mobile network)
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (!(await allow(env, `rl:ip:${ip}:${Math.floor(Date.now() / 3600000)}`, 20, 7200))) return json({ ok: false, error: "rate_limited" }, 429);

  const { d, err } = validate(body || {});
  if (err) return json({ ok: false, error: "invalid", field: err }, 400);

  const site = String(env.SITE_URL || "").replace(/\/+$/, "");
  const now = new Date();
  if (body.edit) return amendBooking(env, body.edit, d, now);

  // The same request sent twice (slow connection, double tap, retry) must not create a second booking.
  const rid = String(body.rid || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  if (env.BOOKINGS) {
    try {
      const nowMs = Date.now();
      const dup = (await loadList(env)).find((x) =>
        (rid && x.rid === rid) ||
        (!x.pickupCancelled && x.email === d.email && x.pickup === d.pickup && x.knives === d.knives && nowMs - x.t < 15 * 60000));
      if (dup) return json({ ok: true, invoice: dup.n, total: dup.total, duplicate: true });
    } catch {}
  }
  if (!(await isHuman(env, body.ts, ip))) return json({ ok: false, error: "captcha" }, 403);
  // Nobody can have more than a few bookings a day sent to one email address (stops invoice emails being aimed at someone else)
  if (!(await allow(env, `rl:em:${d.email.toLowerCase()}:${Math.floor(Date.now() / 86400000)}`, 4, 172800))) return json({ ok: false, error: "rate_limited" }, 429);

  const token = crypto.randomUUID().replace(/-/g, "");
  const number = newNumber(now);
  const total = priceOf(d.knives);

  // 1. Save the booking first, so the driver pages and reminders know about it before anyone is told it worked.
  let stored = false;
  if (env.BOOKINGS) {
    try { await storeBooking(env, d, number, total, token, rid); stored = true; } catch {}
  }

  // 2. Email the customer. If that fails, undo the save so a retry cannot create a duplicate.
  const owner = env.OWNER_EMAIL || "info@gokablades.com"; // where the business copy is delivered
  const replyTo = env.REPLY_TO_EMAIL || "info@gokablades.com"; // where customer replies go
  const inv = buildInvoice(d, now, site, { number, editUrl: stored ? editLink(env, number, token) : "" });
  try {
    await send(env, { from: env.FROM_EMAIL, to: [d.email], reply_to: replyTo, subject: `Your Goka Blades pickup request and invoice ${number}`, html: inv.html, text: inv.text });
  } catch {
    if (stored) await unstoreBooking(env, number);
    return json({ ok: false, error: "send_failed" }, 502);
  }

  // 3. Email the business copy. Storage being down is flagged loudly, because the driver list will not have this booking.
  const banner = env.BOOKINGS && !stored ? "ATTENTION: this booking could NOT be saved to the driver list. Please add it by hand." : "";
  const invOwner = buildInvoice(d, now, site, { number, banner }); // the private edit link goes to the customer only
  try {
    await send(env, {
      from: env.FROM_EMAIL, to: [owner], reply_to: d.email,
      subject: `${banner ? "ATTENTION - NOT SAVED: " : ""}New pickup request ${number} from ${d.name}`, html: invOwner.html, text: invOwner.text,
    });
  } catch {
    // The customer has their invoice. If the booking is saved the driver list has it, so this is not a failed booking.
    if (!stored) return json({ ok: false, error: "send_failed" }, 502);
  }

  if (stored) {
    try {
      const list = await loadList(env);
      if (list.length >= ROUTE_MIN) await planAndSend(env, d.pickupDay, list);
    } catch {} // route planning must never fail a booking
  }
  return json({ ok: true, invoice: number, total });
}

export const onRequest = () => json({ ok: false, error: "method_not_allowed" }, 405);
