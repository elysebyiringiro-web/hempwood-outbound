import { currentUser } from "@clerk/nextjs/server";
import { read, commit } from "@/lib/workspace-store";
import { z } from "zod";
import { hasHempWoodAccess, isAdminEmail, primaryEmail } from "@/lib/access";
import { campaignDateKey } from "@/lib/activity";
import { contactTypes, lifecycleStages } from "@/lib/crm-data";
import { emptyWorkspace, snapshot } from "@/lib/workspace";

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
  const result = await commit(primaryEmail(user), () => parsed.data);
  return json(result.data, result.status);
}
