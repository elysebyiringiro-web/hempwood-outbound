import { BlobNotFoundError, BlobPreconditionFailedError, get, head, put } from "@vercel/blob";
import { applyBatch, emptyWorkspace, snapshot, type Batch, type Journal } from "./workspace";

const path = "crm/workspace-v1.json";

export async function read() {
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

// Revalidate against the latest shared state on every write retry.
export async function commit(actor: string, prepare: (doc: Journal) => Batch | null) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, (30 + Math.random() * 40) * attempt));
    // Capture the storage API's write validator before reading the document.
    // A newer write during or after the read must invalidate our commit.
    const etag = await writeVersion();
    const doc: Journal | null = etag ? await read() : { ...emptyWorkspace(), history: [] };
    if (!doc) continue;
    const batch = prepare(doc);
    if (!batch) return { data: { error: "These updates changed or were already included. Review the latest digest." }, status: 409 };
    const result = applyBatch(doc, batch, actor, new Date().toISOString());
    if (result === "conflict") return { data: { error: "Another teammate edited this field. Review the latest version before saving again." }, status: 409 };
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
    return { data: snapshot(doc), status: 200 };
  }
  return { data: { error: "Workspace is busy. Please retry." }, status: 503 };
}
