// Morning API client. Same file in checkout/ and payment-webhook/, because each function is deployed alone.
const env = (k: string) => Deno.env.get(k) ?? "";
const live = env("MORNING_ENV") === "live";
const AUTH = live ? "https://api.morning.co" : "https://api.sandbox.morning.dev";
const API = live ? "https://api.greeninvoice.co.il/api/v1" : "https://sandbox.d.greeninvoice.co.il/api/v1";

export async function morning(method: string, path: string, body?: unknown) {
  const t = await fetch(AUTH + "/idp/v1/oauth/token", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", client_id: env("MORNING_API_ID"), client_secret: env("MORNING_API_SECRET") }),
  });
  if (!t.ok) throw new Error("token " + t.status);
  const { accessToken } = await t.json();
  const r = await fetch(API + path, {
    method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + accessToken },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
  return r.json();
}

export async function signOrder(id: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(id));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
