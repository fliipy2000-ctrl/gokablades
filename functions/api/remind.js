// Cloudflare Pages Function: /api/remind
// Sends the 9am "your pickup / drop off is today" reminder, with a cancel link.
// Safe to call as often as you like: each booking gets each reminder at most once, and only
// on the right day (Europe/London) between 9am and 3pm. A scheduled GitHub Action calls it.
import { esc, send } from "./book.js";

export const DAY_KEY = "day:Sunday 3pm - 6pm";
export const KEEP_MS = 9 * 24 * 3600 * 1000;
export const TTL = 10 * 24 * 3600;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
export function london(ms) {
  const p = {};
  for (const x of new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(new Date(ms))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), dow: DOW[p.weekday] };
}
export const addDays = (date, n) => new Date(Date.parse(date + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
// pickup is the first Sunday after the day the booking was made; drop off is the Monday after that
export function jobDates(t) {
  const b = london(t);
  const pickup = addDays(b.date, ((7 - b.dow) % 7) || 7);
  return { pickup, dropoff: addDays(pickup, 1) };
}

const siteOf = (env) => (env.SITE_URL || "https://gokablades.com").replace(/\/+$/, "");
const wrap = (inner) => `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1a1a1a;max-width:560px"><div style="background:#000;padding:16px 22px;border-bottom:4px solid #F7E631;color:#F7E631;font-weight:bold;font-size:20px;letter-spacing:1px">GOKA BLADES</div><div style="padding:22px">${inner}</div></div>`;

export function reminderEmail(env, kind, x) {
  const first = String(x.name).split(/\s+/)[0];
  const url = `${siteOf(env)}/cancel?i=${encodeURIComponent(x.n)}&k=${kind}&t=${x.ctoken}`;
  const addr = (kind === "pickup" ? x.pickup : x.delivery).replace(/\s*\n+\s*/g, ", ");
  const pay = `${x.payment === "Card" ? "card" : "cash"} payment of \u00a3${x.total}`;
  const subject = kind === "pickup"
    ? "Reminder: your Goka Blades knife pickup is today, 3pm - 7pm"
    : "Reminder: your sharpened knives arrive today, 4:30pm - 7:30pm";
  const line = kind === "pickup"
    ? "Our driver will collect your knives today between 3pm and 7pm. Please have them wrapped and ready at the door."
    : `Our driver will bring back your sharpened knives today between 4:30pm and 7:30pm. Your ${pay} is due on delivery.`;
  const btn = kind === "pickup" ? "Cancel my pickup" : "I can\u2019t be in for my drop off";
  const warn = kind === "pickup" ? "Cancelling your pickup also cancels your drop off." : "We will contact you to arrange another time.";
  const html = wrap(`<p>Hi ${esc(first)},</p><p><b>${esc(line)}</b></p><p style="color:#555">${kind === "pickup" ? "Pickup" : "Delivery"} address: ${esc(addr)}<br>Invoice ${esc(x.n)}</p><p style="margin:20px 0 6px"><b>Not going to be available?</b> Please let us know so our driver doesn\u2019t make a wasted trip.</p><p style="margin:0 0 6px"><a href="${esc(url)}" style="display:inline-block;background:#F7E631;color:#000;font-weight:bold;text-decoration:none;padding:12px 20px;border-radius:8px">${esc(btn)}</a></p><p style="color:#666;font-size:13px;margin:6px 0 14px">${esc(warn)}</p><p>Or call us on <a href="tel:07463744999">07463 744999</a>.</p>`);
  const text = `Hi ${first},\n\n${line}\n\n${kind === "pickup" ? "Pickup" : "Delivery"} address: ${addr}\nInvoice ${x.n}\n\nNot going to be available? Please let us know so our driver doesn't make a wasted trip.\n${btn}: ${url}\n(${warn})\n\nOr call us on 07463 744999.\nGoka Blades`;
  return { subject, html, text };
}

async function load(env) {
  let list = [];
  try { list = JSON.parse((await env.BOOKINGS.get(DAY_KEY)) || "[]"); } catch {}
  const now = Date.now();
  return list.filter((x) => now - x.t < KEEP_MS);
}
const save = (env, list) => env.BOOKINGS.put(DAY_KEY, JSON.stringify(list), { expirationTtl: TTL });

export async function run(env, now = Date.now()) {
  const L = london(now);
  const out = { ok: true, date: L.date, hour: L.hour, sent: [], failed: 0 };
  if (L.hour < 9 || L.hour >= 15) return out; // reminders go out from 9am until the afternoon window starts
  const list = await load(env);
  const due = [];
  for (const x of list) {
    if (!x.email) continue;
    const d = jobDates(x.t);
    if (d.pickup === L.date && !x.remPick && !x.pickupDone && !x.pickupCancelled) due.push({ x, kind: "pickup", flag: "remPick" });
    if (d.dropoff === L.date && !x.remDrop && !x.dropDone && !x.dropCancelled && !x.pickupCancelled) due.push({ x, kind: "dropoff", flag: "remDrop" });
  }
  if (!due.length) return out;
  for (const j of due) {
    if (!j.x.ctoken) j.x.ctoken = crypto.randomUUID().replace(/-/g, "");
    j.x[j.flag] = now; // claim first so two overlapping runs cannot both send
  }
  await save(env, list);
  for (const j of due) {
    const m = reminderEmail(env, j.kind, j.x);
    try {
      await send(env, { from: env.FROM_EMAIL, to: [j.x.email], reply_to: env.REPLY_TO_EMAIL || "info@gokablades.com", subject: m.subject, html: m.html, text: m.text });
      out.sent.push({ kind: j.kind, id: j.x.n });
    } catch {
      out.failed++;
      const fresh = await load(env); // hand it back so the next run retries
      const y = fresh.find((z) => z.n === j.x.n);
      if (y) { delete y[j.flag]; await save(env, fresh); }
    }
  }
  return out;
}

export async function onRequest({ env }) {
  if (!env.BOOKINGS || !env.RESEND_API_KEY || !env.FROM_EMAIL) return json({ ok: false, error: "not_configured" }, 503);
  const r = await run(env);
  return json({ ok: r.ok, date: r.date, hour: r.hour, sent: r.sent.length, failed: r.failed });
}
