import { currentUser } from "@clerk/nextjs/server";
import { z } from "zod";
import { hasHempWoodAccess, primaryEmail, teammates } from "@/lib/access";
import { digestEmail, mentions, pendingMention } from "@/lib/digests";
import { getCrmData } from "@/lib/sheet-data";
import { snapshot, type Journal } from "@/lib/workspace";
import { commit } from "@/lib/workspace-store";

const schema = z.object({
  to: z.string(),
  ids: z.array(z.string().max(320)).min(1).max(500),
  mode: z.enum(["manual", "send"]),
  preview: z.string().optional(),
});

const error = (message: string, status: number) => Response.json({ error: message }, { status });

export async function POST(request: Request) {
  const user = await currentUser();
  if (!hasHempWoodAccess(user)) return error("Access denied.", 403);
  const actor = primaryEmail(user).toLowerCase();
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return error("Select notes for one teammate.", 400);
  const { to, mode, ids, preview } = input.data;
  const recipient = teammates.find(t => t.email === to);
  if (!recipient || to === actor || new Set(ids).size !== ids.length) return error("Invalid digest selection.", 400);

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.DIGEST_FROM_EMAIL;
  const direct = mode === "send";
  if (direct && !(apiKey && from)) return error("Use your email app to send this digest.", 503);

  const wanted = new Set(ids);
  const select = (doc: Journal) => mentions(snapshot(doc)).filter(m =>
    wanted.has(m.id) && m.author === actor && m.recipient.email === to && pendingMention(m));
  const batch = (doc: Journal, value: string) => ({
    id: crypto.randomUUID(), importing: false,
    changes: ids.map(key => ({ key, value, version: doc.fields[key]?.version ?? 0 })),
  });

  // An external compose link cannot confirm delivery. Only record the user's explicit confirmation.
  if (!direct) {
    const result = await commit(actor, doc => select(doc).length === ids.length ? batch(doc, "manual") : null);
    return Response.json(result.data, { status: result.status });
  }

  const sheet = await getCrmData();
  const token = crypto.randomUUID();
  const lock = "sending/" + token;
  // Reserve the exact reviewed note versions before making any external request.
  const reservation = await commit(actor, doc => {
    const selected = select(doc);
    if (selected.length !== ids.length) return null;
    if (digestEmail(selected, sheet.contacts, recipient, actor).body !== preview) return null;
    return batch(doc, lock);
  });
  if ("error" in reservation.data) return Response.json(reservation.data, { status: reservation.status });
  const items = mentions(reservation.data).filter(m => wanted.has(m.id));
  const { subject, body } = digestEmail(items, sheet.contacts, recipient, actor);
  let status = "unknown";
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json", "Idempotency-Key": token },
      body: JSON.stringify({ from, to: [recipient.email], reply_to: actor, subject, text: body }),
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok && (await response.json()).id) status = "accepted";
    else if (response.status >= 400 && response.status < 500) status = "failed";
  } catch {
    // A timeout may happen after provider acceptance. Don't queue a second copy.
  }
  const result = await commit(actor, doc =>
    ids.every(key => doc.fields[key]?.value === lock) ? batch(doc, status) : null);
  if (result.status !== 200 || status === "unknown") return error("Delivery unconfirmed. Check the sender log before retrying.", 502);
  if (status === "failed") return error("The email service rejected this digest. Review the sender setup or use Gmail.", 502);
  return Response.json(result.data);
}
