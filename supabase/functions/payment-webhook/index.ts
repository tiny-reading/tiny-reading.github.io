// Morning calls this after a payment. Morning does not sign its calls, so nothing in the
// body is trusted: the address carries our own signature, and the receipt is read back from Morning.
import { createClient } from "npm:@supabase/supabase-js@2";
import { morning, signOrder } from "./morning.ts";

const env = (k: string) => Deno.env.get(k) ?? "";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method", { status: 405 });
  const q = new URL(req.url).searchParams;
  const order = q.get("order") ?? "", secret = env("WEBHOOK_SECRET");
  if (!secret || q.get("sig") !== await signOrder(order, secret)) return new Response("forbidden", { status: 403 });

  const raw = await req.text();
  let documentId: string | null = null;
  try { documentId = JSON.parse(raw).documentId ?? null; } catch { documentId = new URLSearchParams(raw).get("documentId"); }
  if (!documentId || !/^[\w-]+$/.test(documentId)) {
    console.error("no document id for order", order);
    return new Response("no document", { status: 400 });
  }
  try {
    const doc = await morning("GET", "/documents/" + documentId);
    const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
    const { data, error } = await db.rpc("complete_order", {
      p_order: order, p_ref: documentId, p_amount: Number(doc.amount), p_currency: doc.currency,
    });
    if (error) throw error;
    if (data !== "paid" && data !== "already_paid") console.error("order not completed", order, documentId, data);
    return new Response(data);
  } catch (e) {
    console.error("webhook", order, e instanceof Error ? e.message : JSON.stringify(e));
    return new Response("retry", { status: 500 }); // Morning retries on 5xx
  }
});
