import { teammates, type Teammate } from "./access";
import type { Activity, Contact } from "./crm-data";
import type { Workspace } from "./workspace";

export function taggedPeople(text: string) {
  const tags = new Set(Array.from(text.matchAll(/(?:^|[\s([,;])@([a-z]+)(?=$|[\s)\],;:!?]|\.(?!\w))/gi), m => m[1].toLowerCase()));
  return teammates.filter(person => tags.has(person.tag.toLowerCase()));
}

export function mentions(state: Workspace) {
  return Object.entries(state.fields).flatMap(([key, field]) => {
    const [kind, contactId, activityId] = key.split("/");
    if (kind !== "notes" && kind !== "activity") return [];
    if (kind === "activity" && state.fields["activity-note/" + contactId + "/" + activityId]?.value === "deleted") return [];
    const author = state.recordedBy[key]?.toLowerCase();
    if (!author) return []; // Imported history and sheet summaries don't trigger notifications.
    const text = kind === "notes" ? field.value as string : (field.value as Activity).note;
    return taggedPeople(text).filter(person => person.email !== author).map(recipient => {
      const id = "digest/" + recipient.tag + "/" + field.version + "/" + key;
      return {
        id, key, contactId, text, author, recipient,
        at: state.recordedAt[key], status: state.fields[id]?.value as string | undefined,
        updated: state.recordedAt[id],
      };
    });
  }).sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

export type Mention = ReturnType<typeof mentions>[number];
export const pendingMention = (m: Mention) => !m.status || m.status === "failed";

export function digestEmail(items: Mention[], contacts: Contact[], recipient: Teammate, sender: string) {
  const grouped = new Map<string, string[]>();
  for (const item of items) {
    const lines = grouped.get(item.contactId) ?? [];
    lines.push("• " + item.text);
    grouped.set(item.contactId, lines);
  }
  const people = new Map(contacts.map(c => [c.id, c]));
  const blocks = Array.from(grouped, ([id, lines]) => {
    const c = people.get(id);
    const heading = [c?.name || id, c?.company].filter(Boolean).join(" · ");
    const link = "https://hempwood-crm-hemp3.vercel.app/?contact=" + encodeURIComponent(id);
    return [heading, ...lines, link].join("\n");
  });
  const who = teammates.find(t => t.email === sender)?.name ?? sender;
  const subject = "HempWood CRM · Updates for " + grouped.size + (grouped.size === 1 ? " contact" : " contacts");
  const body = ["Hi " + recipient.tag + ",", "Here are the contact updates I tagged you in.", ...blocks, who].join("\n\n");
  return { subject, body };
}
