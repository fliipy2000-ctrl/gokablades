// Cloudflare Pages Function: GET /api/amend?i=<invoice>&t=<token>
// Returns the booking's details so the website can fill in the booking form when a customer uses the
// private "Edit my booking" link from their invoice email. The change itself is sent to POST /api/book.
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const KEY = "day:Sunday 3pm - 6pm"; // storage key only: must match DAY_KEY in driver.js and remind.js
const KEEP_MS = 9 * 24 * 3600 * 1000;

const same = (a, b) => {
  a = String(a || ""); b = String(b || "");
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
};

export async function onRequest({ request, env }) {
  if (request.method !== "GET") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!env.BOOKINGS) return json({ ok: false, error: "not_configured" }, 503);
  const u = new URL(request.url);
  const id = String(u.searchParams.get("i") || "");
  const t = u.searchParams.get("t");
  let list = [];
  try { list = JSON.parse((await env.BOOKINGS.get(KEY)) || "[]"); } catch {}
  const now = Date.now();
  const x = list.find((y) => now - y.t < KEEP_MS && y.n === id);
  if (!x || !same(x.ctoken, t)) return json({ ok: false, error: "invalid_link" }, 404);
  if (x.pickupDone || x.pickupCancelled) return json({ ok: false, error: "locked" }, 409);
  return json({
    ok: true, invoice: x.n, name: x.name, email: x.email, phone: x.phone, pickup: x.pickup,
    sameAddress: x.same === true || x.delivery === x.pickup, delivery: x.delivery, knives: x.knives,
    payment: x.payment, notes: x.notes || "",
  });
}
