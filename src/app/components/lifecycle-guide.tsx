import { createContext, useContext, useState } from "react";
import { lifecycleStages, type Lifecycle, type LifecycleStage } from "@/lib/crm-data";
import type { Change, Fields } from "@/lib/workspace";

const defaults: Record<LifecycleStage, string> = {
  Prospect: "A relevant contact who has yet to show interest in HempWood.",
  Lead: "The contact has shown some interest, but the link to a specific project is still unclear. Follow up to determine the next step.",
  MQL: "A relevant prospect expressed interest tied to a specific project by phone, email or LinkedIn. This includes a meeting or sample request. Interest alone does not establish purchase intent.",
  SQL: "Jay or Greg has qualified the lead against a relevant live project, a credible material-selection or purchasing role, a confirmed application or need, and an agreed next step.",
  "Customer/Order": "An individual or company that has placed an order.",
  Specification: "Documentation confirms that HempWood is included in a project’s specifications. Record the source and date separately from any order.",
};

export const LifecycleContext = createContext<Fields>({});

type Editor = {
  save: (changes: Change[], confirmation: string) => Promise<boolean>;
  pending: boolean;
  message: string;
};

export function LifecycleGuide({ stage, editor }: { stage?: Lifecycle; editor?: Editor }) {
  const fields = useContext(LifecycleContext);
  const [draft, setDraft] = useState<{ stage: LifecycleStage; text: string; version: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const definition = (name: LifecycleStage) => (fields["definition/v2/" + name]?.value as string) ?? defaults[name];
  const version = (name: LifecycleStage) => fields["definition/v2/" + name]?.version ?? 0;
  const stale = draft && draft.version !== version(draft.stage);

  async function save() {
    if (!draft || !editor || stale) return;
    const saved = await editor.save([{
      key: "definition/v2/" + draft.stage, value: draft.text.trim(), version: draft.version,
    }], draft.stage + " definition saved for the team.");
    setFailed(!saved);
    if (saved) setDraft(null);
  }

  return <div className="lifecycle-guide">
    {stage && stage !== "Nurture" && <p aria-live="polite">{definition(stage)}</p>}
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
