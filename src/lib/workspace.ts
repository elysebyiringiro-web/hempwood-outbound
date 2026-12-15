import type { Activity, Contact, CrmData, Specification } from "./crm-data";
import { defaultSequenceContent } from "./crm-data";

export type Progress = Pick<Contact, "step" | "lifecycle" | "campaignStatus" | "dueDate" | "lastActivity" | "lastTouchpoint">;
export type Value = string | Progress | Activity | Specification;
export type Fields = Record<string, { value: Value; version: number }>;
export type Change = { key: string; value: Value; version?: number };
export type Batch = { id: string; importing: boolean; changes: Change[] };
export type NoteRevision = { at: string; actor: string; imported: boolean; text: string; previousText: string; revision: number };
export type Workspace = {
  revision: number;
  fields: Fields;
  notesHistory: Record<string, NoteRevision[]>;
  recordedBy: Record<string, string>;
  recordedAt: Record<string, string>;
};
export type Journal = Pick<Workspace, "revision" | "fields"> & { history: { at: string; actor: string; batch: Batch }[] };
export const emptyWorkspace = (): Workspace => ({ revision: 0, fields: {}, notesHistory: {}, recordedBy: {}, recordedAt: {} });

export function snapshot(doc: Journal): Workspace {
  const notesHistory: Workspace["notesHistory"] = {};
  const recordedBy: Workspace["recordedBy"] = {};
  const recordedAt: Workspace["recordedAt"] = {};
  const effectiveNotes = new Map<string, string>();
  const imports = new Map<string, Set<string>>();
  for (const [index, { at, actor, batch }] of doc.history.entries()) {
    for (const { key, value } of batch.changes) {
      if ((key.startsWith("activity/") || key.startsWith("notes/") || key.startsWith("digest/"))
          && !batch.importing && doc.fields[key]?.version === index + 1) {
        recordedAt[key] = at;
        recordedBy[key] = actor;
      }
      if (!key.startsWith("notes/") || typeof value !== "string") continue;
      const previousText = effectiveNotes.get(key) ?? "";
      let text = value;
      if (batch.importing) {
        const seen = imports.get(key) ?? new Set<string>();
        if (effectiveNotes.has(key)) text = mergedNote(previousText, value, seen.has(value));
        seen.add(value);
        imports.set(key, seen);
      }
      effectiveNotes.set(key, text);
      (notesHistory[key] ??= []).push({ at, actor, imported: batch.importing, text, previousText, revision: index + 1 });
    }
  }
  return { revision: doc.revision, fields: doc.fields, notesHistory, recordedBy, recordedAt };
}

function mergedNote(current: string, incoming: string, seen: boolean) {
  if (!incoming || current === incoming || seen) return current;
  return [current, incoming].filter(Boolean).join("\n\n");
}

export function progressOf(c: Progress): Progress {
  const { step, lifecycle, campaignStatus, dueDate, lastActivity, lastTouchpoint } = c;
  return { step, lifecycle, campaignStatus, dueDate, lastActivity, lastTouchpoint };
}

export function applyBatch(doc: Journal, batch: Batch, actor: string, at: string) {
  if (doc.history.some(h => h.batch.id === batch.id)) return "duplicate";
  if (!batch.importing && batch.changes.some(c => (doc.fields[c.key]?.version ?? 0) !== c.version)) return "conflict";
  doc.revision++;
  for (const { key, value } of batch.changes) {
    const existing = doc.fields[key];
    if (batch.importing && existing) {
      // Keep both independently saved notes visible. Every imported value,
      // including conflicting workflow snapshots, is also kept in history.
      if (key.startsWith("notes/") && value && existing.value !== value) {
        const seen = doc.history.some(h => h.batch.importing && h.batch.changes.some(c => c.key === key && c.value === value));
        const combined = mergedNote(existing.value as string, value as string, seen);
        if (combined !== existing.value) doc.fields[key] = { value: combined, version: doc.revision };
      } else if (key.startsWith("progress/")) {
        const previous = doc.history[existing.version - 1]?.batch;
        const prefix = key.replace("progress/", "activity/") + "/";
        const lastTouch = (b: Batch) => Math.max(0, ...b.changes.filter(c => c.key.startsWith(prefix)).map(c => Date.parse((c.value as Activity).dateValue) || 0));
        if (previous?.importing && lastTouch(batch) > lastTouch(previous)) {
          doc.fields[key] = { value, version: doc.revision };
        }
      }
      continue;
    }
    doc.fields[key] = { value, version: doc.revision };
  }
  doc.history.push({ actor, at, batch });
  return "applied";
}

export function workspaceActivities(fields: Fields) {
  const activities = new Map<string, Activity[]>();
  for (const [key, field] of Object.entries(fields)) {
    const [kind, id] = key.split("/");
    if (kind !== "activity") continue;
    const list = activities.get(id) ?? [];
    const activity = field.value as Activity;
    const noteState = fields["activity-note/" + id + "/" + activity.id];
    list.push({ ...activity, noteDeleted: noteState?.value === "deleted", noteVersion: noteState?.version ?? 0 });
    activities.set(id, list);
  }
  return activities;
}

// One log entry per note, regardless of edits or restores. Earlier workspaces
// stored a single note under notes/<contact>. Keep that key and its revisions.
export function workspaceNotes({ fields, notesHistory }: Workspace) {
  return Object.entries(notesHistory).flatMap(([key, revisions]) => {
    const field = fields[key];
    const created = revisions.find(entry => entry.text.trim());
    if (!created || typeof field?.value !== "string") return [];
    return [{
      key, contactId: key.split("/")[1], text: field.value, version: field.version,
      created, revisions: revisions.filter(entry => entry.text !== entry.previousText),
    }];
  }).sort((a, b) => b.created.revision - a.created.revision);
}

export type TeamNote = ReturnType<typeof workspaceNotes>[number];

export function projectWorkspace(data: CrmData, workspace: Workspace) {
  const { fields } = workspace;
  const notes = new Map<string, TeamNote[]>();
  for (const note of workspaceNotes(workspace)) {
    const list = notes.get(note.contactId) ?? [];
    list.push(note);
    notes.set(note.contactId, list);
  }
  const activities = workspaceActivities(fields);
  const specifications = new Map<string, Specification[]>();
  for (const [key, field] of Object.entries(fields)) {
    if (!key.startsWith("specification/")) continue;
    const id = key.split("/")[1];
    const records = specifications.get(id) ?? [];
    records.push(field.value as Specification);
    specifications.set(id, records);
  }
  const contacts = data.contacts.map(c => {
    const added = activities.get(c.id) ?? [];
    const ids = new Set(added.map(a => a.id));
    const progress = fields["progress/" + c.id]?.value as Progress | undefined;
    const stage = progress?.lifecycle ?? c.lifecycle;
    return {
      ...c, ...progress,
      lifecycle: String(stage) === "Specified" ? "Specification" as const : stage,
      specifications: specifications.get(c.id) ?? [],
      workspaceNotes: notes.get(c.id)?.map(n => n.text).filter(Boolean).join("\n\n") ?? c.workspaceNotes,
      owner: (fields["owner/" + c.id]?.value as string) ?? c.owner,
      contactType: (fields["type/" + c.id]?.value as Contact["contactType"]) ?? c.contactType,
      activities: [...added.reverse(), ...c.activities.filter(a => !ids.has(a.id))].sort((a,b) => b.dateValue.localeCompare(a.dateValue)),
    };
  });
  const projects = data.projects.map(p => ({ ...p, assignee: (fields["project/" + p.id]?.value as string) ?? p.assignee }));
  const sequence = defaultSequenceContent.map((s,i) => (fields["sequence/" + i]?.value as string) ?? s);
  return { contacts, projects, sequence, notes };
}
