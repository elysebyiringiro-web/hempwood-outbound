import { useContext, useState } from "react";
import { lifecycleStages, type Contact, type LifecycleStage, type Specification } from "@/lib/crm-data";
import { activityDateLabel, campaignDateKey } from "@/lib/activity";
import { LifecycleContext, LifecycleGuide } from "./lifecycle-guide";

export type SaveStage = (id: string, stage: LifecycleStage, version: number, evidence?: Specification, evidenceVersion?: number) => Promise<boolean>;

export function ContactStage({ contact, pending, onSave }: { contact: Contact; pending: boolean; onSave: SaveStage }) {
  const fields = useContext(LifecycleContext);
  const [draft, setDraft] = useState<{ stage: LifecycleStage; version: number; evidence: Specification; evidenceVersion: number } | null>(null);
  const progressVersion = fields["progress/" + contact.id]?.version ?? 0;
  const records = contact.specifications ?? [];
  const evidenceVersion = (projectId: string) => fields["specification/" + contact.id + "/" + projectId]?.version ?? 0;

  function edit(stage: LifecycleStage, projectId = contact.projects.length === 1 ? contact.projects[0].id : "") {
    const evidence = records.find(record => record.projectId === projectId) ?? { projectId, source: "", date: "" };
    setDraft({ stage, version: progressVersion, evidence, evidenceVersion: evidenceVersion(projectId) });
  }

  const stage = draft?.stage ?? contact.lifecycle;
  const specification = draft?.stage === "Specification";
  const stale = draft && (draft.version !== progressVersion ||
    (specification && draft.evidenceVersion !== evidenceVersion(draft.evidence.projectId)));
  async function submit() {
    if (!draft || stale) return;
    const saved = await onSave(contact.id, draft.stage, draft.version,
      specification ? draft.evidence : undefined, draft.evidenceVersion);
    if (saved) setDraft(null);
  }

  return <>
    <label>Lifecycle stage
      <select value={stage} disabled={pending} onChange={event => edit(event.target.value as LifecycleStage)}>
        {contact.lifecycle === "Nurture" && <option value="Nurture" disabled>Paused · Nurture</option>}
        {lifecycleStages.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
    <LifecycleGuide stage={stage} />
    {draft && <form key={draft.stage} className="stage-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      {specification && <>
        <label>Project<select required value={draft.evidence.projectId} onChange={e => edit("Specification", e.target.value)}>
          <option value="">Choose project</option>
          {contact.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <label>Specification source<input required maxLength={1000} placeholder="Document, email or link" value={draft.evidence.source}
          onChange={e => setDraft({ ...draft, evidence: { ...draft.evidence, source: e.target.value } })} /></label>
        <label>Confirmation date<input type="date" required max={campaignDateKey()} value={draft.evidence.date}
          onChange={e => setDraft({ ...draft, evidence: { ...draft.evidence, date: e.target.value } })} /></label>
        {contact.lifecycle === "Customer/Order" && <p>The order will stay recorded.</p>}
      </>}
      {draft.stage === "SQL" && <label className="stage-confirm">
        <input type="checkbox" required /> Jay or Greg verified the live project, role, need and next step.
      </label>}
      {draft.stage === "MQL" && <label className="stage-confirm">
        <input type="checkbox" required /> The contact expressed interest in a specific project.
      </label>}
      {stale && <p role="alert">This record changed. Cancel and review the latest details.</p>}
      <button className="primary" disabled={pending || !!stale || (specification && !draft.evidence.source.trim())}>
        {specification ? "Save specification" : "Save stage"}
      </button>
      <button type="button" disabled={pending} className="secondary" onClick={() => setDraft(null)}>Cancel</button>
    </form>}
    {!draft && <div className="stage-evidence">
      {contact.campaignStatus === "Paused – Nurture" && (stage === "Prospect" || stage === "Lead") &&
        <button className="link" disabled={pending} onClick={() => onSave(contact.id, stage, progressVersion)}>Resume outreach</button>}
      {records.map(record => <div key={record.projectId}>
        <b>{contact.projects.find(p => p.id === record.projectId)?.name ?? record.projectId}</b>
        <p>Specification · {activityDateLabel(record.date)}</p>
        <p>{record.source}</p>
        <button className="link" disabled={pending} onClick={() => edit("Specification", record.projectId)}>Edit source and date</button>
      </div>)}
      {contact.lifecycle === "Specification" && !records.length && <p>Source and date needed.</p>}
      {(contact.lifecycle === "Customer/Order" || contact.lifecycle === "Specification") &&
        <button className="link" disabled={pending} onClick={() => edit("Specification")}>Record specification</button>}
    </div>}
  </>;
}
