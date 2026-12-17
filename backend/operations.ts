import { AsyncLocalStorage } from "node:async_hooks";
import { rollingLimit } from "./limits";
const calls = rollingLimit(5, 60000);
export const aiSubject = new AsyncLocalStorage<string>();
// Only server-owned cache and accounting operations use this credential.
// User trips always go through storage.ts with the caller's JWT.
export async function operations<T>(path: string, data?: object): Promise<T> {
  const url = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw Error("Backend database is not configured");
  const response = await fetch(url + "/rest/v1/" + path, {
    method: data ? "POST" : "GET",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify(data),
    redirect: "error",
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw Error("Backend database HTTP " + response.status);
  return response.status === 204 ? (undefined as T) : response.json();
}
export class BudgetError extends Error {}
export async function budgetedRequest(
  url: string,
  init: RequestInit,
  send: typeof fetch = fetch,
) {
  const body = JSON.parse(String(init.body));
  // At capped prices even 1,048,576 input + 6,000 output tokens cost < $0.12.
  if (
    body.model !== "z-ai/glm-5.3-flash" ||
    !(body.max_tokens > 0 && body.max_tokens <= 6000)
  )
    throw new BudgetError("Unsupported model limits");
  body.provider.max_price = {
    prompt: "0.10",
    completion: "0.30",
    request: "0",
  };
  init.signal?.throwIfAborted();
  const subject = aiSubject.getStore();
  if (process.env.RENDER && !subject)
    throw new BudgetError("Budget check unavailable");
  if (process.env.AI_DISABLED === "true")
    throw new BudgetError("AI planning paused");
  if (subject && calls(subject)) throw new BudgetError("AI rate limited");
  const id = await operations<string | null>(
    subject ? "rpc/reserve_ai_call" : "rpc/reserve_ai",
    subject ? { p_subject: subject } : {},
  ).catch(() => {
    throw new BudgetError("Budget check unavailable");
  });
  if (id === "quota")
    throw new BudgetError(
      subject?.startsWith("account:")
        ? "Account AI limit reached"
        : "Guest AI limit reached",
    );
  if (!id || id === "budget") throw new BudgetError("Daily AI limit reached");
  // Unknown outcomes retain the reservation. Never retry a charge after a ledger failure.
  const response = await send(url, { ...init, body: JSON.stringify(body) });
  const cost = (
    await response
      .clone()
      .json()
      .catch(() => null)
  )?.usage?.cost;
  if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0) {
    await operations("rpc/settle_ai", { p_id: id, p_cost: cost }).catch(() =>
      console.warn("AI reservation retained"),
    );
  }
  return response;
}
