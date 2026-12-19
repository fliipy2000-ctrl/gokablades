// Cloudflare Pages Function: /api/address?postcode=PE13BA
// Lists the addresses at a UK postcode so the customer can pick theirs. Uses GoAddress (https://goaddress.io).
// Secret: GOADDRESS_KEY (Cloudflare Pages -> Settings -> Variables and Secrets, type Secret).
// The key stays on the server. Without it the booking form still works: the customer types their address.
import { PC } from "./book.js";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const clean = (v) => String(v ?? "").replace(/\s+/g, " ").replace(/\s+,/g, ",").trim();

// GoAddress's postcode reply is not fully documented, so read it defensively.
export function addressesFrom(data, postcode) {
  const raw = Array.isArray(data) ? data
    : data && (data.results || data.addresses || data.data || data.items) || [];
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const it of list) {
    let s = "";
    if (typeof it === "string") s = it;
    else if (it && typeof it === "object") {
      s = it.label || it.address || it.display || "";
      if (!s && it.new_address_res2) s = [it.new_address_res2.line_1, it.new_address_res2.line_2, it.new_address_res2.line_3, it.new_address_res2.line_4].filter(Boolean).join(", ");
      if (!s && it.line_1) s = [it.line_1, it.line_2, it.line_3, it.line_4, it.town || it.post_town].filter(Boolean).join(", ");
    }
    s = clean(s);
    if (!s) continue;
    if (!s.replace(/\s+/g, "").toUpperCase().includes(postcode.replace(/\s+/g, ""))) s += ", " + postcode;
    if (!out.includes(s)) out.push(s);
  }
  return out.slice(0, 150);
}

const tidy = (pc) => { const c = pc.replace(/\s+/g, "").toUpperCase(); return c.slice(0, -3) + " " + c.slice(-3); };

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const raw = String(url.searchParams.get("postcode") || "").trim();
  if (!PC.test(raw) || raw.length > 9) return json({ ok: false, error: "bad_postcode" }, 400);
  const postcode = tidy(raw);
  if (!env.GOADDRESS_KEY) return json({ ok: false, error: "unavailable" }, 503);
  // keep a bot from using up the daily allowance: 15 lookups an hour per visitor
  if (env.BOOKINGS) {
    try {
      const ip = request.headers.get("cf-connecting-ip") || "x";
      const k = `rl:addr:${ip}:${Math.floor(Date.now() / 3600000)}`;
      const n = Number(await env.BOOKINGS.get(k)) || 0;
      if (n >= 15) return json({ ok: false, error: "rate_limited" }, 429);
      await env.BOOKINGS.put(k, String(n + 1), { expirationTtl: 3700 });
    } catch {}
  }
  let r;
  try {
    r = await fetch(`https://portal.goaddress.io/api/address/${encodeURIComponent(postcode.replace(" ", ""))}`, {
      headers: { accept: "application/json", authorization: `Bearer ${env.GOADDRESS_KEY}` },
    });
  } catch { return json({ ok: false, error: "unavailable" }, 502); }
  if (r.status === 404) return json({ ok: false, error: "not_found" }, 404);
  if (!r.ok) return json({ ok: false, error: "unavailable" }, 502);
  let data;
  try { data = await r.json(); } catch { return json({ ok: false, error: "unavailable" }, 502); }
  if (url.searchParams.get("raw") && env.DRIVER_PASSCODE && request.headers.get("x-passcode") === env.DRIVER_PASSCODE) {
    const first = (Array.isArray(data) ? data : data.results || data.addresses || data.data || [])[0];
    const cut = (v) => (Array.isArray(v) ? v.slice(0, 2) : v);
    return json({ ok: true, first, address_info: cut(data.address_info), extra_info: cut(data.extra_info), r1: cut(data.new_address_res), r2: cut(data.new_address_res2), total: data.total });
  }
  const addresses = addressesFrom(data, postcode);
  if (!addresses.length) return json({ ok: false, error: "not_found" }, 404);
  return json({ ok: true, postcode, addresses });
}

export const onRequest = () => json({ ok: false, error: "method_not_allowed" }, 405);
