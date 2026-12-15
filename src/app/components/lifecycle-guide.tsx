import { createContext, useContext, useState } from "react";
import { lifecycleStages, type Lifecycle } from "@/lib/crm-data";
import type { Change, Fields } from "@/lib/workspace";

const defaults: Record<Lifecycle, string> = {
  Prospect: "A relevant project contact. Keep this stage while you’re trying to reach them.",
  Lead: "You’ve confirmed the contact can help with material selection. Keep qualifying the project and timing.",
  MQL: "Marketing qualified lead. Logging a reply, referral, sample request or booked meeting stops the active sequence and sends the contact to sales handover.",
  SQL: "Sales qualified lead. Sales has confirmed a material need, buying intent and a decision timeline.",
  Specified: "The design team has named HempWood in the project specifications or finish schedule.",
  "Customer/Order": "The customer has placed a confirmed order for HempWood.",
  Nurture: "The timing is too early or the sequence ended without a response. Record when to reconnect in Team notes.",
};

export const LifecycleContext = createContext<Fields>({});

type Editor = {
  save: (changes: Change[], confirmation: string) => Promise<boolean>;
  pending: boolean;
  message: string;
};

export function LifecycleGuide({ stage, editor }: { stage?: Lifecycle; editor?: Editor }) {
  const fields = useContext(LifecycleContext);
  const [draft, setDraft] = useState<{ stage: Lifecycle; text: string; version: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const definition = (name: Lifecycle) => (fields["definition/" + name]?.value as string) ?? defaults[name];
  const version = (name: Lifecycle) => fields["definition/" + name]?.version ?? 0;
  const stale = draft && draft.version !== version(draft.stage);

  async function save() {
    if (!draft || !editor || stale) return;
    const saved = await editor.save([{
      key: "definition/" + draft.stage, value: draft.text.trim(), version: draft.version,
    }], draft.stage + " definition saved for the team.");
    setFailed(!saved);
    if (saved) setDraft(null);
  }

  return <div className="lifecycle-guide">
    {stage && <p aria-live="polite">{definition(stage)}</p>}
    <details>
      <summary>Stage definitions</summary>
      <dl>{lifecycleStages.map(name => <div key={name} className={stage === name ? "highlight-stage" : ""}>
        <dt>{name}
          {editor && !draft && <button className="link" aria-label={"Edit " + name + " definition"}
            onClick={() => {
              setFailed(false);
              setDraft({ stage: name, text: definition(name), version: version(name) });
            }}>Edit</button>}
        </dt>
        <dd>{editor && draft?.stage === name ? <>
          <textarea aria-label={name + " definition"} maxLength={400} rows={4} disabled={editor.pending}
            value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value })} />
          {stale ? <p role="alert">This definition changed. Cancel to review the latest wording.</p>
            : failed && <p role="alert">{editor.message}</p>}
          <button className="primary" disabled={editor.pending || !!stale || !draft.text.trim()} onClick={save}>Save definition</button>
          <button className="secondary" disabled={editor.pending} onClick={() => setDraft(null)}>Cancel</button>
        </> : definition(name)}</dd>
      </div>)}</dl>
    </details>
  </div>;
}
