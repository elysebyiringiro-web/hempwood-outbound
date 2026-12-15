import type { Mention } from "@/lib/digests";
import { TagPicker, statusLabel } from "./team-digest";
import { useState } from "react";
import { campaignDateKey, campaignTimeZone } from "@/lib/activity";
import type { Activity, Contact } from "@/lib/crm-data";
import type { TeamNote, Workspace } from "@/lib/workspace";

export type LogProps = {
  viewer: string;
  contactMentions: Mention[];
  contact: Contact;
  notes: TeamNote[];
  pending: boolean;
  workspace: Workspace;
  onNotes: (key: string, text: string, version: number) => Promise<boolean>;
  onActivityNote: (id: string, activity: Activity) => Promise<boolean>;
  onLog: () => void;
};

const stamp = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium", timeStyle: "short", timeZone: campaignTimeZone,
});

function byline(entry: TeamNote["created"]) {
  return (entry.imported ? "Imported by " : "") + entry.actor + " · " + stamp.format(new Date(entry.at)) + " Kigali";
}

type Draft = Pick<TeamNote, "key" | "text" | "version">;

export function ContactActivity({ contactMentions, viewer, contact, notes, pending, workspace, onNotes, onActivityNote, onLog }: LogProps) {
  const statuses = new Map<string, Mention[]>();
  for (const mention of contactMentions) {
    const list = statuses.get(mention.key) ?? [];
    list.push(mention);
    statuses.set(mention.key, list);
  }
  function digestStatus(key: string) {
    return statuses.get(key)?.map(mention => <small key={mention.id}>
      Team digest · {mention.recipient.name} · {statusLabel(mention)}
    </small>);
  }
  const [draft, setDraft] = useState<Draft | null>(null);
  const current = notes.find(note => note.key === draft?.key);
  const conflict = draft && draft.version !== (current?.version ?? 0);
  const deleted = notes.filter(note => !note.text.trim());
  const entries = [
    ...notes.filter(note => note.text.trim()).map(note => ({
      key: note.key, day: campaignDateKey(new Date(note.created.at)), revision: note.created.revision, note,
    })),
    ...contact.activities.map(activity => {
      const key = "activity/" + contact.id + "/" + activity.id;
      return { key, day: activity.dateValue.slice(0, 10), revision: workspace.fields[key]?.version ?? 0, activity };
    }),
  ].sort((a, b) => b.day.localeCompare(a.day) || b.revision - a.revision);

  function editor() {
    if (!draft) return null;
    return <form className="note-editor" onSubmit={async event => {
      event.preventDefault();
      if (!pending && !conflict && draft.text.trim() && await onNotes(draft.key, draft.text.trim(), draft.version)) {
        setDraft(null);
      }
    }}>
      <label>{draft.version ? "Edit note" : "New note"}
        <textarea autoFocus required rows={3} disabled={pending} value={draft.text}
          placeholder="What should the team know?"
          onChange={e => setDraft({ ...draft, text: e.target.value })} />
      </label>
      <TagPicker viewer={viewer} value={draft.text} onChange={text => setDraft({ ...draft, text })} />
      {conflict && current && <div role="alert">
        <p>This note changed while you were editing. Review the latest version before saving.</p>
        <p>{current.text || "Note deleted"}</p>
        <button type="button" className="link" onClick={() => setDraft({ ...draft, version: current.version })}>
          Keep editing my draft
        </button>
      </div>}
      <div className="note-actions">
        <button className="primary" disabled={pending || !!conflict || !draft.text.trim()}>Save note</button>
        <button type="button" className="secondary" disabled={pending} onClick={() => setDraft(null)}>Cancel</button>
      </div>
    </form>;
  }

  return <section className="panel activity-log">
    <header>
      <h2>Activity log</h2>
      <button className="secondary" onClick={onLog} disabled={pending}>Log activity</button>
      <button className="primary" disabled={pending || !!draft}
        onClick={() => setDraft({ key: "notes/" + contact.id + "/" + crypto.randomUUID(), text: "", version: 0 })}>
        Add note
      </button>
    </header>
    {draft && (!current || !draft.version || !current.text.trim()) && editor()}
    <div className="timeline">
      {!entries.length && !draft && <p>No activity yet.</p>}
      {entries.map(entry => {
        if ("note" in entry) {
          const { note } = entry;
          const editing = draft?.key === note.key && draft.version > 0;
          return <article className="team-note" key={note.key}>
            <b>Team note</b>
            <small>{byline(note.created)}{note.revisions.length > 1 && " · Edited"}</small>
            {editing ? editor() : <>
              <p>{note.text}</p>
              {digestStatus(note.key)}
              <details key={note.version}>
                <summary>Note options</summary>
                <div className="note-actions">
                  <button className="secondary" disabled={pending || !!draft}
                    onClick={() => setDraft({ key: note.key, text: note.text, version: note.version })}>Edit</button>
                  <button className="secondary danger" disabled={pending || !!draft}
                    onClick={() => onNotes(note.key, "", note.version)}>Delete</button>
                </div>
                {note.revisions.length > 1 && <details>
                  <summary>Version history</summary>
                  {note.revisions.slice().reverse().map(revision => <div className="revision" key={revision.revision}>
                    <small>{byline(revision)}</small>
                    <p>{revision.text || "Deleted"}</p>
                    {revision.text && revision.text !== note.text && <button className="link" disabled={pending || !!draft}
                      onClick={() => onNotes(note.key, revision.text, note.version)}>Restore this version</button>}
                  </div>)}
                </details>}
              </details>
            </>}
          </article>;
        }
        const { activity, key } = entry;
        return <article key={key}>
          <b>{activity.title}</b>
          <small>{[workspace.recordedBy[key], activity.date].filter(Boolean).join(" · ")}</small>
          {activity.note && !activity.noteDeleted && <p>{activity.note}</p>}
          {digestStatus(key)}
          {!!activity.projectIds?.length && <small>{contact.projects.filter(p => activity.projectIds?.includes(p.id)).map(p => p.name).join(" · ")}</small>}
          {activity.copy && <details><summary>Recorded content</summary><p>{activity.copy}</p></details>}
          {activity.note && activity.noteVersion !== undefined && <details key={activity.noteVersion}>
            <summary>{activity.noteDeleted ? "Deleted note" : "Note options"}</summary>
            <button className="secondary" disabled={pending}
              onClick={() => onActivityNote(contact.id, activity)}>{activity.noteDeleted ? "Undo note deletion" : "Delete activity note"}</button>
          </details>}
        </article>;
      })}
    </div>
    {!!deleted.length && <details className="deleted-notes">
      <summary>Deleted notes ({deleted.length})</summary>
      {deleted.map(note => {
        const previous = note.revisions.find(revision => revision.revision === note.version)?.previousText;
        return <div className="revision" key={note.key}>
          <small>{byline(note.created)}</small><p>{previous}</p>
          {previous && <button className="link" disabled={pending || !!draft}
            onClick={() => onNotes(note.key, previous, note.version)}>Undo note deletion</button>}
        </div>;
      })}
    </details>}
  </section>;
}
