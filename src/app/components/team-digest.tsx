import { useState } from "react";
import { teammates, type Teammate } from "@/lib/access";
import { digestEmail, pendingMention, taggedPeople, type Mention } from "@/lib/digests";
import type { Contact } from "@/lib/crm-data";
import type { Workspace } from "@/lib/workspace";

export function TagPicker({ value, onChange, viewer }: {
  value: string; onChange: (value: string) => void; viewer: string;
}) {
  const tagged = taggedPeople(value).filter(t => t.email !== viewer);
  return <div className="tag-picker">
    <select aria-label="Tag teammate" value="" onChange={event => {
      if (event.target.value) onChange((value.trimEnd() + " @" + event.target.value + " ").trimStart());
    }}>
      <option value="">@ Tag teammate</option>
      {teammates.filter(t => t.email !== viewer && !tagged.includes(t)).map(t =>
        <option key={t.tag} value={t.tag}>{t.name}</option>)}
    </select>
    {tagged.length > 0 && <span>Team digest on save · {tagged.map(t => t.name).join(", ")}</span>}
  </div>;
}

type Props = {
  entries: Mention[];
  viewer: string;
  contacts: Contact[];
  direct: boolean;
  onSelect: (id: string) => void;
  onUpdate: (state: Workspace) => void;
};

export function statusLabel(m: Mention) {
  if (m.status === "manual") return "Marked sent";
  if (m.status === "accepted") return "Accepted by email service";
  if (m.status === "failed") return "Email rejected";
  if (m.status === "unknown") return "Unconfirmed · check sender log";
  if (m.status?.startsWith("sending/")) return "Awaiting confirmation · check sender log";
  return "Pending";
}

function Compose({ items, recipient, contacts, viewer, direct, onUpdate, onClose }: {
  items: Mention[]; recipient: Teammate; onClose: () => void;
} & Pick<Props, "contacts" | "viewer" | "direct" | "onUpdate">) {
  const [busy, setBusy] = useState(false);
  const [prepared, setPrepared] = useState(false);
  const [message, setMessage] = useState("");
  const { subject, body } = digestEmail(items, contacts, recipient, viewer);
  const gmail = "https://mail.google.com/mail/?view=cm&fs=1&to=" + encodeURIComponent(recipient.email)
    + "&su=" + encodeURIComponent(subject);
  const bodyParam = "&body=" + encodeURIComponent(body);
  const long = gmail.length + bodyParam.length > 1900;

  async function submit(mode: "send" | "manual") {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/digests", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: recipient.email, mode, ids: items.map(m => m.id), preview: body }),
      });
      const data = await response.json();
      if (!response.ok) {
        setMessage(data.error || "Could not record the digest. Check its status before retrying.");
        return;
      }
      onUpdate(data);
    } catch {
      setMessage("Could not confirm this action. Refresh and check the digest before retrying.");
    } finally { setBusy(false); }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(body);
      setMessage("Message copied. Paste it into the email body.");
      setPrepared(true);
    } catch {
      setMessage("Select and copy the preview, then paste it into your email.");
    }
  }

  return <section className="panel compose-digest">
    <h2>{subject}</h2>
    <p>To {recipient.name} · {recipient.email}</p>
    <textarea aria-label="Email preview" readOnly rows={12} value={body} onCopy={() => setPrepared(true)} />
    {!direct && <p>Send from your email account, then confirm here to clear these notes.</p>}
    {long && <p>For this longer digest, copy the message and paste it into the addressed draft.</p>}
    {message && <p role="status">{message}</p>}
    <div className="digest-actions">
      {direct && !prepared && <button className="primary" disabled={busy} onClick={() => submit("send")}>
        {busy ? "Sending…" : "Send one email"}
      </button>}
      {!busy && (!long || prepared) && <a className={direct ? "secondary" : "primary"} target="_blank" rel="noreferrer"
        href={gmail + (long ? "" : bodyParam)} onClick={() => setPrepared(true)}>Open Gmail draft</a>}
      <button className={long && !prepared ? "primary" : "secondary"} onClick={copy} disabled={busy}>Copy message</button>
      <button className="secondary" disabled={busy} onClick={onClose}>Back to selection</button>
    </div>
    {prepared && <button className="link" disabled={busy} onClick={() => submit("manual")}>
      I sent this email · mark as sent
    </button>}
  </section>;
}

export function TeamDigest({ entries, viewer, contacts, direct, onSelect, onUpdate }: Props) {
  const incoming = entries.filter(m => m.recipient.email === viewer);
  const mine = entries.filter(m => m.author === viewer);
  const [tab, setTab] = useState(incoming.length && !mine.some(pendingMention) ? "inbox" : "outbox");
  const [to, setTo] = useState(teammates.find(t => mine.some(m => pendingMention(m) && m.recipient.email === t.email))
    ?? teammates.find(t => t.email !== viewer)!);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [review, setReview] = useState<string[] | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const inbox = tab === "inbox";
  const outgoing = mine.filter(m => m.recipient.email === to.email);
  const rows = inbox ? incoming : outgoing.filter(pendingMention);
  const history = outgoing.filter(m => !pendingMention(m));
  const selected = rows.filter(m => !excluded.includes(m.id));
  const frozen = rows.filter(m => review?.includes(m.id));
  const byId = new Map(contacts.map(c => [c.id, c]));

  function reset() {
    setReview(null);
    setExcluded([]);
    setConfirmation("");
  }

  function card(item: Mention, selectable: boolean) {
    const contact = byId.get(item.contactId);
    const author = teammates.find(t => t.email === item.author)?.name ?? item.author;
    return <article className="digest-item" key={item.id}>
      {selectable && <input type="checkbox" aria-label={"Include note for " + (contact?.name ?? item.contactId)}
        checked={!excluded.includes(item.id)} onChange={e => setExcluded(e.target.checked
          ? excluded.filter(id => id !== item.id) : [...excluded, item.id])} />}
      <div>
        {contact ? <button className="link" onClick={() => onSelect(item.contactId)}>{contact.name}</button> : item.contactId}
        {contact?.company && <> · {contact.company}</>}
        <p>{item.text}</p>
        <small>{inbox ? author : statusLabel(item)} · {new Date(inbox ? item.at : item.updated || item.at).toLocaleString()}</small>
      </div>
    </article>;
  }

  return <section className="view digest">
    <div className="page-header"><h1>Team digest</h1>
      {["outbox", "inbox"].map(value => <button key={value} className={tab === value ? "primary" : "secondary"}
        aria-pressed={tab === value} onClick={() => { reset(); setTab(value); }}>
        {value === "inbox" ? "For me (" + incoming.length + ")" : "Prepare email"}
      </button>)}
    </div>
    {confirmation && <p role="status" className="queue-guidance">{confirmation}</p>}
    {review ? frozen.length !== review.length ? <div role="alert">
      <p>A selected note changed. Review the latest notes before continuing.</p>
      <button className="secondary" onClick={reset}>Back to selection</button>
    </div> : <Compose items={frozen} recipient={to} viewer={viewer} contacts={contacts} direct={direct}
      onClose={() => setReview(null)} onUpdate={state => {
        onUpdate(state);
        reset();
        const manual = state.fields[frozen[0].id]?.value === "manual";
        setConfirmation((manual ? "Marked sent to " : "Email accepted for ") + to.name + ".");
      }} /> : <>
      {!inbox && <div className="digest-actions">
        <label>To <select aria-label="Digest recipient" value={to.email} onChange={e => {
          reset();
          setTo(teammates.find(t => t.email === e.target.value)!);
        }}>
          {teammates.filter(t => t.email !== viewer).map(t =>
            <option key={t.email} value={t.email}>{t.name} ({mine.filter(m => m.recipient.email === t.email && pendingMention(m)).length})</option>)}
        </select></label>
        <button className="primary" disabled={!selected.length} onClick={() => setReview(selected.map(m => m.id))}>
          Review email ({selected.length})
        </button>
      </div>}
      <div className="panel">
        {rows.map(m => card(m, !inbox))}
        {!rows.length && <p className="digest-empty">{inbox ? "No mentions yet." :
          "No pending notes. Add @" + to.tag + " to a contact or activity note and save it."}</p>}
      </div>
      {!inbox && !!history.length && <details className="panel">
        <summary>Email status ({history.length})</summary>
        {history.map(m => card(m, false))}
      </details>}
    </>}
  </section>;
}
