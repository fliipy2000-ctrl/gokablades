// Cloudflare Pages Function: /api/driver
// GET  - today's pickup and drop-off stops in route order (needs the x-passcode header)
// POST - {kind:"pickup"|"dropoff", id} sends the "about 10 minutes away" email (and text, if Twilio is set up)
import { esc, send, postcodeOf, geocode, orderStops, mapLinks } from "./book.js";

const DAY_KEY = "day:Sunday 3pm - 6pm";
const KEEP_MS = 9 * 24 * 3600 * 1000;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function passOk(request, env) {
  const want = String(env.DRIVER_PASSCODE || "");
  const got = String(request.headers.get("x-passcode") || "");
  if (!want || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

async function load(env) {
  let list = [];
  try { list = JSON.parse((await env.BOOKINGS.get(DAY_KEY)) || "[]"); } catch {}
  const now = Date.now();
  return list.filter((x) => now - x.t < KEEP_MS);
}

async function order(env, items, field) {
  const base = postcodeOf(env.BASE_POSTCODE || "");
  const geo = await geocode([...items.map((x) => postcodeOf(x[field])), base]);
  const key = (a) => (postcodeOf(a) || "").replace(/\s+/g, "");
  const found = items.filter((x) => geo[key(x[field])]);
  const missing = items.filter((x) => !geo[key(x[field])]);
  let ordered = found;
  const start = base ? geo[base.replace(/\s+/g, "")] : null;
  if (found.length > 1 || (found.length && start)) {
    const r = orderStops(found.map((x) => geo[key(x[field])]), start);
    ordered = r.order.map((i) => found[i]);
  }
  ordered = [...ordered, ...missing];
  const linksFor = (subset) => {
    const places = ordered.filter((x) => subset.includes(x)).map((x) => x[field].replace(/\s*\n+\s*/g, ", "));
    if (env.BASE_POSTCODE) places.unshift(env.BASE_POSTCODE);
    return mapLinks(places);
  };
  return { ordered, links: linksFor(ordered), linksFor };
}

const e164 = (v) => {
  const d = String(v).replace(/[^\d+]/g, "");
  if (d.startsWith("+44")) return d;
  if (d.startsWith("0044")) return "+44" + d.slice(4);
  if (d.startsWith("0")) return "+44" + d.slice(1);
  return null;
};

async function sms(env, to, body) {
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM) return "not_configured";
  const num = e164(to);
  if (!num) return "failed";
  try {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
      method: "POST",
      headers: {
        authorization: "Basic " + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: num, From: env.TWILIO_FROM, Body: body }).toString(),
    });
    return r.ok ? "sent" : "failed";
  } catch { return "failed"; }
}

function messages(kind, x) {
  const first = String(x.name).split(/\s+/)[0];
  const addr = (kind === "pickup" ? x.pickup : x.delivery).replace(/\s*\n+\s*/g, ", ");
  const pay = `${x.payment === "Card" ? "card" : "cash"} payment of \u00a3${x.total}`;
  const line = kind === "pickup"
    ? "Our driver is about 10 minutes away to collect your knives. Please have them wrapped and ready at the door."
    : `Our driver is about 10 minutes away with your sharpened knives. Your ${pay} is due on delivery.`;
  const subject = kind === "pickup" ? "Your Goka Blades driver is about 10 minutes away" : "Your sharpened knives are about 10 minutes away";
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1a1a1a;max-width:560px"><div style="background:#000;padding:16px 22px;border-bottom:4px solid #F7E631;color:#F7E631;font-weight:bold;font-size:20px;letter-spacing:1px">GOKA BLADES</div><div style="padding:22px"><p>Hi ${esc(first)},</p><p><b>${esc(line)}</b></p><p style="color:#555">${kind === "pickup" ? "Pickup" : "Delivery"} address: ${esc(addr)}<br>Invoice ${esc(x.n)}</p><p>Need to reach us? Call <a href="tel:07463744999">07463 744999</a>.</p></div></div>`;
  const text = `Hi ${first},\n\n${line}\n\n${kind === "pickup" ? "Pickup" : "Delivery"} address: ${addr}\nInvoice ${x.n}\n\nNeed to reach us? Call 07463 744999.\nGoka Blades`;
  const smsBody = kind === "pickup"
    ? `Goka Blades: our driver is about 10 minutes away to collect your knives. Please have them wrapped and ready at the door. Questions? 07463 744999`
    : `Goka Blades: our driver is about 10 minutes away with your sharpened knives. ${pay.charAt(0).toUpperCase() + pay.slice(1)} is due on delivery. Questions? 07463 744999`;
  return { subject, html, text, smsBody };
}

export async function onRequestGet({ request, env }) {
  if (!env.DRIVER_PASSCODE || !env.BOOKINGS) return json({ ok: false, error: "not_configured" }, 503);
  if (!passOk(request, env)) return json({ ok: false, error: "unauthorised" }, 401);
  const all = (await load(env)).filter((x) => x.email);
  const view = (x, field, sent, done, job, cxl, proof) => ({
    job, id: x.n, name: x.name, phone: x.phone, knives: x.knives, address: x[field].replace(/\s*\n+\s*/g, ", "), sentAt: sent || null, doneAt: done || null, cancelledAt: cxl || null, proofAt: proof || null,
  });
  // job numbers come from the route order of ALL stops, so a job keeps its number when others are completed
  const build = async (items, field, sentKey, doneKey, cxlKey, proofKey) => {
    const { ordered, linksFor } = await order(env, items, field);
    const active = ordered.filter((x) => !x[doneKey] && !x[cxlKey]);
    return { list: ordered.map((x, i) => view(x, field, x[sentKey], x[doneKey], i + 1, x[cxlKey], x[proofKey])), links: linksFor(active) };
  };
  const pick = await build(all, "pickup", "pickupSent", "pickupDone", "pickupCancelled", "pickupProof");
  const drop = await build(all, "delivery", "dropSent", "dropDone", "dropCancelled", "dropProof");
  return json({
    ok: true,
    smsReady: !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM),
    pickups: pick.list,
    dropoffs: drop.list,
    pickupLinks: pick.links,
    dropoffLinks: drop.links,
  });
}

async function notify(env, kind, id) {
  const list = await load(env);
  const x = list.find((y) => y.n === id);
  if (!x || !x.email) return { status: 404, body: { ok: false, error: "not_found" } };
  const flag = kind === "pickup" ? "pickupSent" : "dropSent";
  if (x[kind === "pickup" ? "pickupCancelled" : "dropCancelled"]) return { status: 200, body: { ok: true, already: true, cancelled: true } };
  if (x[flag]) return { status: 200, body: { ok: true, already: true, sentAt: x[flag] } };
  const m = messages(kind, x);
  try {
    await send(env, { from: env.FROM_EMAIL, to: [x.email], reply_to: env.REPLY_TO_EMAIL || "info@gokablades.com", subject: m.subject, html: m.html, text: m.text });
  } catch {
    return { status: 502, body: { ok: false, error: "email_failed" } };
  }
  const smsResult = await sms(env, x.phone, m.smsBody);
  const fresh = await load(env); // re-read so a booking made meanwhile is not lost
  const y = fresh.find((z) => z.n === x.n);
  const at = Date.now();
  if (y) y[flag] = at;
  // on the way to this stop, so every earlier stop that was alerted is finished
  const doneFlag = kind === "pickup" ? "pickupDone" : "dropDone";
  for (const z of fresh) if (z.n !== x.n && z[flag] && !z[doneFlag]) z[doneFlag] = at;
  await env.BOOKINGS.put(DAY_KEY, JSON.stringify(fresh), { expirationTtl: 10 * 24 * 3600 });
  return { status: 200, body: { ok: true, email: "sent", sms: smsResult, sentAt: at } };
}

const km = (a, b) => {
  const R = 6371, t = Math.PI / 180;
  const dLat = (b.lat - a.lat) * t, dLon = (b.lon - a.lon) * t;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

// Minutes of driving from `from` to `to`. Uses OpenRouteService when a key is set, otherwise a rough straight-line guess.
async function driveMinutes(env, from, to) {
  if (env.ORS_API_KEY) {
    try {
      const r = await fetch("https://api.heigit.org/openrouteservice/v2/directions/driving-car", {
        method: "POST",
        headers: { authorization: env.ORS_API_KEY, "content-type": "application/json" },
        body: JSON.stringify({ coordinates: [[from.lon, from.lat], [to.lon, to.lat]] }),
      });
      if (r.ok) {
        const j = await r.json();
        const sec = j && j.routes && j.routes[0] && j.routes[0].summary && j.routes[0].summary.duration;
        if (typeof sec === "number") return { min: sec / 60, source: "route" };
      }
    } catch {}
  }
  return { min: (km(from, to) * 1.35) / 0.55, source: "estimate" }; // ~33 km/h average, 1.35x for roads
}

const okCoord = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && lat > 49 && lat < 61 && lon > -9 && lon < 3;

async function track(env, kind, lat, lon) {
  const field = kind === "pickup" ? "pickup" : "delivery";
  const flag = kind === "pickup" ? "pickupSent" : "dropSent";
  const doneKey = kind === "pickup" ? "pickupDone" : "dropDone";
  const all = (await load(env)).filter((x) => x.email);
  const { ordered } = await order(env, all, field);
  const cxlKey = kind === "pickup" ? "pickupCancelled" : "dropCancelled";
  const idx = ordered.findIndex((x) => !x[flag] && !x[doneKey] && !x[cxlKey]);
  if (idx < 0) return { ok: true, next: null, done: true };
  const next = ordered[idx];
  const pc = postcodeOf(next[field]);
  const geo = await geocode([pc]);
  const g = pc && geo[pc.replace(/\s+/g, "")];
  if (!g) return { ok: true, next: { name: next.name, etaMin: null }, note: "address_not_found" };
  const eta = await driveMinutes(env, { lat, lon }, g);
  const limit = Number(env.AUTO_MINUTES) > 0 ? Number(env.AUTO_MINUTES) : 10;
  const out = { ok: true, next: { job: idx + 1, id: next.n, name: next.name, etaMin: Math.round(eta.min), source: eta.source }, sent: null };
  if (eta.min <= limit) {
    // at most one automatic message every 3 minutes, so a cluster of nearby stops is not all alerted at once
    let last = 0;
    try { last = Number(await env.BOOKINGS.get("auto:last")) || 0; } catch {}
    if (Date.now() - last > 3 * 60 * 1000) {
      await env.BOOKINGS.put("auto:last", String(Date.now()), { expirationTtl: 600 });
      const r = await notify(env, kind, next.n);
      if (r.body.ok && !r.body.already) out.sent = { id: next.n, name: next.name, sms: r.body.sms };
    }
  }
  return out;
}

// Proof-of-collection / proof-of-delivery photo: emailed to the customer (address taken from the booking, never from the request)
// with a copy to the business. The photo is not stored anywhere by us.
const PROOF_MAX = 3 * 1024 * 1024; // base64 characters (about 2.2 MB of image)

function whenText(at) {
  try {
    return new Date(at).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  } catch { return new Date(at).toISOString(); }
}

function proofMessages(kind, x, at) {
  const first = String(x.name).split(/\s+/)[0];
  const when = whenText(at);
  const addr = (kind === "pickup" ? x.pickup : x.delivery).replace(/\s*\n+\s*/g, ", ");
  const isPick = kind === "pickup";
  const subject = isPick ? `Collected: photo of your knives (invoice ${x.n})` : `Delivered: photo of your sharpened knives (invoice ${x.n})`;
  const line = isPick
    ? "We have collected your knives. Our driver took the photo attached as proof of collection."
    : "Your sharpened knives have been delivered. Our driver took the photo attached as proof of delivery.";
  const pay = isPick ? "" : `<p>Payment of <b>\u00a3${esc(x.total)}</b> (${esc(x.payment === "Card" ? "card" : "cash")}) is due on delivery. Thank you.</p>`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1a1a1a;max-width:560px"><div style="background:#000;padding:16px 22px;border-bottom:4px solid #F7E631;color:#F7E631;font-weight:bold;font-size:20px;letter-spacing:1px">GOKA BLADES</div><div style="padding:22px"><p>Hi ${esc(first)},</p><p><b>${esc(line)}</b></p><p style="color:#555">${isPick ? "Collected" : "Delivered"}: ${esc(when)}<br>Address: ${esc(addr)}<br>Invoice ${esc(x.n)}</p>${pay}<p>Questions? Reply to this email or contact <a href="mailto:info@gokablades.com">info@gokablades.com</a>.</p></div></div>`;
  const text = `Hi ${first},\n\n${line}\n\n${isPick ? "Collected" : "Delivered"}: ${when}\nAddress: ${addr}\nInvoice ${x.n}\n${isPick ? "" : `\nPayment of \u00a3${x.total} (${x.payment === "Card" ? "card" : "cash"}) is due on delivery. Thank you.\n`}\nQuestions? Reply to this email or contact info@gokablades.com.\nGoka Blades`;
  return { subject, html, text, file: `goka-blades-${isPick ? "collection" : "delivery"}-${String(x.n).replace(/[^A-Za-z0-9-]/g, "")}.jpg` };
}

async function proof(env, kind, id, image) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(image || ""));
  if (!m || m[1].length > PROOF_MAX || m[1].length < 1000 || !m[1].startsWith("/9j/")) return { status: 400, body: { ok: false, error: "bad_image" } };
  const list = await load(env);
  const x = list.find((y) => y.n === id);
  if (!x || !x.email) return { status: 404, body: { ok: false, error: "not_found" } };
  if (x[kind === "pickup" ? "pickupCancelled" : "dropCancelled"]) return { status: 409, body: { ok: false, error: "cancelled" } };
  const at = Date.now();
  const msg = proofMessages(kind, x, at);
  const attachments = [{ filename: msg.file, content: m[1] }];
  try {
    await send(env, { from: env.FROM_EMAIL, to: [x.email], reply_to: env.REPLY_TO_EMAIL || "info@gokablades.com", subject: msg.subject, html: msg.html, text: msg.text, attachments });
  } catch {
    return { status: 502, body: { ok: false, error: "email_failed" } };
  }
  let copy = "sent";
  try {
    await send(env, { from: env.FROM_EMAIL, to: [env.OWNER_EMAIL || "info@gokablades.com"], reply_to: x.email, subject: `[${kind === "pickup" ? "Collection" : "Delivery"} proof] ${x.n} - ${x.name}`, html: msg.html, text: msg.text, attachments });
  } catch { copy = "failed"; }
  const fresh = await load(env); // re-read so a booking made meanwhile is not lost
  const y = fresh.find((z) => z.n === x.n);
  if (y) {
    y[kind === "pickup" ? "pickupProof" : "dropProof"] = at;
    const doneFlag = kind === "pickup" ? "pickupDone" : "dropDone";
    if (!y[doneFlag]) y[doneFlag] = at;
    await env.BOOKINGS.put(DAY_KEY, JSON.stringify(fresh), { expirationTtl: 10 * 24 * 3600 });
  }
  return { status: 200, body: { ok: true, at, copy } };
}

export async function onRequestPost({ request, env }) {
  if (!env.DRIVER_PASSCODE || !env.BOOKINGS || !env.RESEND_API_KEY || !env.FROM_EMAIL) return json({ ok: false, error: "not_configured" }, 503);
  if (!passOk(request, env)) return json({ ok: false, error: "unauthorised" }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "bad_request" }, 400); }
  const kind = body && body.kind;
  if (kind !== "pickup" && kind !== "dropoff") return json({ ok: false, error: "bad_request" }, 400);
  if (body.action === "proof") {
    const r = await proof(env, kind, body.id, body.image);
    return json(r.body, r.status);
  }
  if (body.action === "complete") {
    const doneFlag = kind === "pickup" ? "pickupDone" : "dropDone";
    const list = await load(env);
    const x = list.find((y) => y.n === body.id);
    if (!x) return json({ ok: false, error: "not_found" }, 404);
    if (body.undo) delete x[doneFlag]; else if (!x[doneFlag]) x[doneFlag] = Date.now();
    await env.BOOKINGS.put(DAY_KEY, JSON.stringify(list), { expirationTtl: 10 * 24 * 3600 });
    return json({ ok: true, doneAt: x[doneFlag] || null });
  }
  if (body.action === "track") {
    const lat = Number(body.lat), lon = Number(body.lon);
    if (!okCoord(lat, lon)) return json({ ok: false, error: "bad_location" }, 400);
    return json(await track(env, kind, lat, lon));
  }
  const r = await notify(env, kind, body.id);
  return json(r.body, r.status);
}

export const onRequest = () => json({ ok: false, error: "method_not_allowed" }, 405);
