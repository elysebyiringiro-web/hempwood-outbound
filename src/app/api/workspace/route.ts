import { currentUser } from "@clerk/nextjs/server";
import { BlobNotFoundError, BlobPreconditionFailedError, get, head, put } from "@vercel/blob";
import { z } from "zod";
import { hasHempWoodAccess, isAdminEmail, primaryEmail } from "@/lib/access";
import { campaignDateKey } from "@/lib/activity";
import { contactTypes, lifecycleStages } from "@/lib/crm-data";
import { applyBatch, emptyWorkspace, snapshot, type Journal } from "@/lib/workspace";

const path = "crm/workspace-v1.json";
const id = "[a-z0-9-]{1,80}";
const progress = z.object({
  step: z.number().int().min(0).max(6), lifecycle: z.enum([...lifecycleStages, "Nurture", "Specified"]).transform(value => value === "Specified" ? "Specification" as const : value),
  campaignStatus: z.string(), dueDate: z.string(), lastActivity: z.string(), lastTouchpoint: z.string(),
});
const activity = z.object({
  id: z.string(), type: z.enum(["email","call","linkedin","sample","handover","research"]),
  title: z.string(), note: z.string(), date: z.string(), dateValue: z.string(), projectId: z.string(),
  projectIds: z.array(z.string()).optional(), copy: z.string().optional(), outbound: z.boolean().optional(),
});
const version = z.number().int().nonnegative().optional();
const change = z.union([
  z.object({
    key: z.string().regex(new RegExp("^specification/" + id + "/" + id + "$")),
    value: z.object({
      projectId: z.string().min(1), source: z.string().trim().min(1).max(1000),
      date: z.iso.date().refine(date => date <= campaignDateKey()),
    }),
    version,
  }).refine(change => change.key.split("/")[2] === change.value.projectId),
  z.object({ key: z.enum(lifecycleStages.map(stage => "definition/v2/" + stage)), value: z.string().trim().min(1).max(400), version }),
  z.object({ key: z.string().regex(new RegExp("^activity-note/" + id + "/[a-zA-Z0-9-]+$")), value: z.enum(["deleted", "visible"]), version }),
  z.object({ key: z.string().regex(new RegExp("^notes/" + id + "/" + id + "$")), value: z.string(), version }),
  z.object({ key: z.string().regex(new RegExp("^(notes|owner|project)/" + id + "$|^sequence/[0-6]$")), value: z.string(), version }),
  z.object({ key: z.string().regex(new RegExp("^type/" + id + "$")), value: z.enum(contactTypes), version }),
  z.object({ key: z.string().regex(new RegExp("^progress/" + id + "$")), value: progress, version }),
  z.object({ key: z.string().regex(new RegExp("^activity/" + id + "/[a-zA-Z0-9-]+$")), value: activity, version }),
]);
const schema = z.object({ id: z.string().regex(/^[a-f0-9-]{32,64}$/), importing: z.boolean(), changes: z.array(change).min(1) });
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
async function read() {
  const result = await get(path, { access: "private", useCache: false });
  if (!result) return null;
  if (!result.stream) throw new Error("Missing workspace content");
  return await new Response(result.stream).json() as Journal;
}

async function writeVersion() {
  try {
    const { etag } = await head(path);
    if (!etag) throw new Error("Workspace storage returned no write version.");
    return etag;
  } catch (error) {
    if (error instanceof BlobNotFoundError) return null;
    throw error;
  }
}
export async function GET() {
  if (!hasHempWoodAccess(await currentUser())) return json({ error: "Access denied" }, 403);
  const doc = await read();
  return json(doc ? snapshot(doc) : emptyWorkspace());
}
export async function POST(request: Request) {
  const user = await currentUser();
  if (!hasHempWoodAccess(user)) return json({ error: "Access denied" }, 403);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "This edit could not be validated. Browser data has been kept." }, 400);
  if (parsed.data.changes.some(change => change.key.startsWith("definition/")) && !isAdminEmail(primaryEmail(user))) {
    return json({ error: "Only an administrator can change stage definitions." }, 403);
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, (30 + Math.random() * 40) * attempt));
    // Capture the storage API's write validator before reading the document.
    // A newer write during or after the read must invalidate our commit.
    const etag = await writeVersion();
    const doc: Journal | null = etag ? await read() : { ...emptyWorkspace(), history: [] };
    if (!doc) continue;
    const result = applyBatch(doc, parsed.data, primaryEmail(user), new Date().toISOString());
    if (result === "conflict") return json({ error: "Another teammate edited this field. Review the latest version before saving again." }, 409);
    if (result === "applied") {
      try {
        await put(path, JSON.stringify(doc), {
          access: "private", addRandomSuffix: false, contentType: "application/json",
          ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
        });
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError || (!etag && await writeVersion())) continue;
        throw error;
      }
    }
    return json(snapshot(doc));
  }
  return json({ error: "Workspace is busy. Please retry." }, 503);
}
