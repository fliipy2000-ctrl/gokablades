// Cloudflare Pages Function: /api/cancel
// GET  ?i=<invoice>&k=pickup|dropoff&t=<token> - what the cancel page shows
// POST {i,k,t} - the customer cancels their pickup or drop off (cancelling a pickup also cancels the drop off)
import { esc, send } from "./book.js";
import { DAY_KEY, KEEP_MS, TTL } from "./remind.js";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const same = (a, b) => {
  a = String(a || ""); b = String(b || "");
  if (!a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

async function load(env) {
  let list = [];
  try { list = JSON.parse((await env.BOOKINGS.get(DAY_KEY)) || "[]"); } catch {}
  const now = Date.now();
  return list.filter((x) => now - x.t < KEEP_MS);
}

export async function onRequest({ request, env }) {
  if (!env.BOOKINGS) return json({ ok: false, error: "not_configured" }, 503);
  let q;
  if (request.method === "GET") q = Object.fromEntries(new URL(request.url).searchParams);
  else if (request.method === "POST") { try { q = await request.json(); } catch { return json({ ok: false, error: "bad_request" }, 400); } }
  else return json({ ok: false, error: "method_not_allowed" }, 405);
  const kind = q.k, id = String(q.i || "");
  if ((kind !== "pickup" && kind !== "dropoff") || !id) return json({ ok: false, error: "bad_request" }, 400);
  const list = await load(env);
  const x = list.find((y) => y.n === id);
  if (!x || !same(x.ctoken, q.t)) return json({ ok: false, error: "invalid_link" }, 404);
  const doneKey = kind === "pickup" ? "pickupDone" : "dropDone";
  const cxlKey = kind === "pickup" ? "pickupCancelled" : "dropCancelled";
  const state = { name: String(x.name).split(/\s+/)[0], kind, invoice: x.n, cancelled: !!x[cxlKey], done: !!x[doneKey] };
  if (request.method === "GET") return json({ ok: true, ...state });
  if (x[cxlKey]) return json({ ok: true, ...state, already: true });
  if (x[doneKey]) return json({ ok: false, error: "already_done", ...state }, 409);
  const at = Date.now();
  x[cxlKey] = at;
  if (kind === "pickup" && !x.dropDone && !x.dropCancelled) x.dropCancelled = at;
  await env.BOOKINGS.put(DAY_KEY, JSON.stringify(list), { expirationTtl: TTL });
  try {
    const what = kind === "pickup" ? "PICKUP (and drop off) cancelled" : "DROP OFF cancelled";
    const addr = (kind === "pickup" ? x.pickup : x.delivery).replace(/\s*\n+\s*/g, ", ");
    await send(env, {
      from: env.FROM_EMAIL, to: [env.OWNER_EMAIL || "info@gokablades.com"], reply_to: x.email,
      subject: `Customer cancelled: ${kind === "pickup" ? "pickup" : "drop off"} - ${x.name} (${x.n})`,
      html: `<p><b>${esc(what)}</b> by the customer.</p><p>${esc(x.name)}<br>${esc(x.phone)}<br>${esc(x.email)}<br>${esc(addr)}<br>Invoice ${esc(x.n)}, ${esc(x.knives)} knives</p><p>${kind === "pickup" ? "They are greyed out on the driver pickup and drop off lists." : "Their knives are with us. Please contact them to arrange another time."}</p>`,
      text: `${what} by the customer.\n\n${x.name}\n${x.phone}\n${x.email}\n${addr}\nInvoice ${x.n}, ${x.knives} knives\n\n${kind === "pickup" ? "They are greyed out on the driver lists." : "Their knives are with us. Please contact them to arrange another time."}`,
    });
  } catch {}
  return json({ ok: true, ...state, cancelled: true });
}
