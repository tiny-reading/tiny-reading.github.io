// Creates a Morning payment page for the signed-in parent and returns its address.
import { createClient } from "npm:@supabase/supabase-js@2";
import { morning, signOrder } from "./morning.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const SITE = env("SITE_URL");
const cors = {
  "Access-Control-Allow-Origin": SITE ? new URL(SITE).origin : "null",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!SITE || !env("MORNING_API_ID") || !env("WEBHOOK_SECRET")) return reply({ error: "not_configured" }, 503);

  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const { data: auth } = await db.auth.getUser(jwt);
  if (!auth.user) return reply({ error: "signed_out" }, 401);

  const { data: order, error } = await db.rpc("create_order", { p_auth_user: auth.user.id });
  if (error) { console.error("create_order", error); return reply({ error: "failed" }, 500); }
  if (order.error) return reply(order, 409);

  const notify = new URL(env("SUPABASE_URL") + "/functions/v1/payment-webhook");
  notify.searchParams.set("order", order.order_id);
  notify.searchParams.set("sig", await signOrder(order.order_id, env("WEBHOOK_SECRET")));
  const vatType = Number(env("MORNING_VAT_TYPE") || "0");
  const description = "ספריית ספרי ראשית קריאה: גישה לכל הספרים";
  try {
    const form = await morning("POST", "/payments/form", {
      description,
      type: Number(env("MORNING_DOC_TYPE") || "400"), // 400 receipt, 320 tax invoice + receipt
      lang: "he", currency: "ILS", vatType,
      amount: order.amount, maxPayments: 1, group: 100,
      client: { name: order.email, emails: [order.email], add: true },
      income: [{ description, quantity: 1, price: order.amount, currency: "ILS", vatType }],
      successUrl: SITE + "?paid=1", failureUrl: SITE + "?paid=0", notifyUrl: notify.href,
      custom: order.order_id,
    });
    // Morning can answer 201 with success:false.
    if (!form.url || form.success === false || form.errorCode) throw new Error(JSON.stringify(form));
    return reply({ url: form.url });
  } catch (e) {
    console.error("payment form", String(e));
    return reply({ error: "failed" }, 502);
  }
});
