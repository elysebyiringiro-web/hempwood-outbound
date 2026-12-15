"use client";

import { useEffect, useMemo, useState } from "react";
import { ActivityReport, initialReportFilters } from "./activity-report";
import { activityDateLabel, campaignDateKey, campaignTimeZone, isOutreachActivity, outreachTypes, reachedProjects } from "@/lib/activity";
import { ContactStage, type SaveStage } from "./contact-stage";
import { LifecycleContext, LifecycleGuide } from "./lifecycle-guide";
import { useWorkspace } from "./use-workspace";
import { projectWorkspace, progressOf, type Change, type NoteRevision } from "@/lib/workspace";
import { UserButton } from "@clerk/nextjs";
import {
  campaignSteps,
  contactTypes,
  defaultSequenceContent,
  sourceSheetUrl,
  type Activity,
  type Contact,
  type ContactType,
  type CrmData,
  type Lifecycle,
  type Project,
  weeklyProjectTarget,
} from "@/lib/crm-data";

type View = "contacts" | "targets" | "tasks" | "report" | "projects" | "sequences" | "handovers" | "access";

const navItems: { id: View; label: string; icon: string }[] = [
  { id: "targets", label: "Dashboard", icon: "◎" },
  { id: "contacts", label: "Contacts", icon: "♙" },
  { id: "tasks", label: "Today", icon: "✓" },
  { id: "report", label: "Activity report", icon: "▤" },
  { id: "projects", label: "Projects", icon: "⌂" },
  { id: "sequences", label: "Sequences", icon: "→" },
  { id: "handovers", label: "MQL handovers", icon: "◇" },
  { id: "access", label: "Team access", icon: "＋" },
];

function inSequence(contact: Contact) {
  return ["Prospect", "Lead"].includes(contact.lifecycle) && ["Active", "Not started"].includes(contact.campaignStatus);
}

function hasTask(contact: Contact) {
  return inSequence(contact) || contact.campaignStatus === "Personal follow-up";
}

function kigaliWeekBounds(nowValue: string) {
  const now = new Date(nowValue);
  const kigaliOffset = 2 * 60 * 60 * 1000;
  const shifted = new Date(now.valueOf() + kigaliOffset);
  const day = shifted.getUTCDay() || 7;
  shifted.setUTCDate(shifted.getUTCDate() - day + 1);
  shifted.setUTCHours(0, 0, 0, 0);
  const start = shifted.valueOf() - kigaliOffset;
  return { start, end: start + 7 * 86_400_000 };
}

function projectsReachedThisWeek(contacts: Contact[], nowValue: string) {
  if (!nowValue) return 0;
  const { start, end } = kigaliWeekBounds(nowValue);
  const reached = new Set<string>();
  contacts.forEach((contact) => {
    contact.activities.forEach((activity) => {
      const timestamp = activity.dateValue ? new Date(activity.dateValue).valueOf() : Number.NaN;
      if (!Number.isFinite(timestamp) || !isOutreachActivity(activity) || timestamp < start || timestamp >= end) return;
      reachedProjects(activity).forEach(id => reached.add(id));
    });
  });
  return reached.size;
}

function unreachedProjectCount(projects: Project[], contacts: Contact[]) {
  const reachedProjectIds = new Set<string>();
  contacts.forEach((contact) => {
    contact.activities.forEach((activity) => {
      if (isOutreachActivity(activity)) reachedProjects(activity).forEach(id => reachedProjectIds.add(id));
    });
  });
  return projects.filter(
    (project) => !reachedProjectIds.has(project.id),
  ).length;
}

function dueFollowUpCount(contacts: Contact[]) {
  return contacts.filter((contact) => (contact.step > 0 || contact.campaignStatus === "Personal follow-up") && hasTask(contact) && isReady(contact.dueDate)).length;
}

function scheduledFollowUpCount(contacts: Contact[]) {
  return contacts.filter((contact) => (contact.step > 0 || contact.campaignStatus === "Personal follow-up") && hasTask(contact) && !isReady(contact.dueDate)).length;
}

function lifecycleClass(lifecycle: Lifecycle) {
  return lifecycle.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function suppressed(contact: Contact) {
  return ["Opted out", "Disqualified"].includes(contact.campaignStatus);
}

function needsHandover(contact: Contact) {
  return contact.lifecycle === "MQL" && !suppressed(contact);
}

function workflowLabel(contact: Contact) {
  if (suppressed(contact)) return contact.campaignStatus;
  if (contact.lifecycle === "MQL") return "Sales handover";
  if (contact.lifecycle === "SQL") return "Sales follow-up";
  if (contact.lifecycle === "Customer/Order") return "Customer / order";
  if (contact.lifecycle === "Specification") return "Specification";
  if (contact.campaignStatus === "Personal follow-up") return "Personal follow-up";
  if (contact.campaignStatus === "Paused – Nurture" || contact.campaignStatus === "Completed") return contact.campaignStatus;
  if (contact.lifecycle === "Nurture") return "Nurture";
  const step = campaignSteps[Math.min(contact.step, campaignSteps.length - 1)];
  return `${contact.step + 1}. ${step.name}`;
}

function visibleNote(activity?: Activity) {
  return activity && !activity.noteDeleted ? activity.note : "";
}

function handoverNextAction(contact: Contact) {
  const context = `${visibleNote(contact.activities[0])} ${contact.comments} ${contact.workspaceNotes} ${contact.lastTouchpoint}`.toLowerCase();
  const qualify = "Qualify with Jay or Greg by confirming the live project, material-selection or purchase role, application or need, and agreed next step.";
  if (context.includes("sample")) return "Ask for sample feedback. " + qualify;
  if (context.includes("refer") || context.includes("introduc")) return "Confirm the introduction and the contact’s role. " + qualify;
  if (context.includes("meeting") || context.includes("lunch")) return "Confirm the agenda and attendees. " + qualify;
  return qualify;
}

function dateKeyValue(dateValue: string) {
  return new Date(`${dateValue}T00:00:00Z`).valueOf();
}

function dueLabel(dateValue: string) {
  if (!dateValue) return "No next action";
  const due = dateKeyValue(dateValue);
  if (!Number.isFinite(due)) return "Review due date";
  const days = Math.round((due - dateKeyValue(campaignDateKey())) / 86_400_000);
  if (days === 0) return "Today";
  if (days < 0) return `${Math.abs(days)}d overdue`;
  if (days === 1) return "Tomorrow";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(due));
}

function isOverdue(dateValue: string) {
  if (!dateValue) return false;
  return dateKeyValue(dateValue) < dateKeyValue(campaignDateKey());
}

function isReady(dateValue: string, today = campaignDateKey()) {
  return !dateValue || !Number.isFinite(dateKeyValue(dateValue)) || dateKeyValue(dateValue) <= dateKeyValue(today);
}

function nextDueDate(currentStep: number, nextStep: number, fromDate = campaignDateKey()) {
  const due = new Date(`${fromDate}T00:00:00Z`);
  const gap = campaignSteps[nextStep].day - campaignSteps[currentStep].day;
  due.setUTCDate(due.getUTCDate() + gap);
  return due.toISOString().slice(0, 10);
}

function personalizedCopy(contact: Contact, template: string) {
  const project = contact.projects[0];
  if (!project) return template;
  const portfolio = contact.projects[1]
    ? ` I also noticed ${contact.projects.slice(1).map((item) => item.name).join(", ")}, so I’m coordinating these opportunities in one conversation.`
    : "";
  const replacements: Record<string, string> = {
    "{firstName}": contact.name.split(" ")[0],
    "{project}": project.name,
    "{stage}": project.stage.toLowerCase(),
    "{applications}": project.projectType.toLowerCase(),
    "{portfolio}": portfolio,
  };
  return Object.entries(replacements).reduce(
    (content, [token, value]) => content.replaceAll(token, value),
    template,
  );
}

export default function CrmApp({ viewerName, viewerEmail, canManageAccess }: { viewerName: string; viewerEmail: string; canManageAccess: boolean }) {
  const [sheet, setSheet] = useState<CrmData | null>(null);
  const team = useWorkspace();
  const { contacts, projects, sequence: sequenceContent } = useMemo(() => sheet
    ? projectWorkspace(sheet, team.state.fields)
    : { contacts: [] as Contact[], projects: [] as Project[], sequence: [...defaultSequenceContent] }, [sheet, team.state.fields]);
  const [view, setView] = useState<View>("targets");
  const [reportFilters, setReportFilters] = useState(initialReportFilters);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [task, setTask] = useState<{ contact: Contact; version: number; manual: boolean } | null>(null);
  function openTask(id: string, manual = false) {
    const contact = contacts.find(c => c.id === id);
    if (contact && (manual || hasTask(contact))) setTask({ contact, manual: manual || contact.campaignStatus === "Personal follow-up", version: team.state.fields["progress/" + id]?.version ?? 0 });
  }
  const [editingSequence, setEditingSequence] = useState<number | null>(null);
  const [editorVersion, setEditorVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [syncError, setSyncError] = useState("");
  const [sourceMeta, setSourceMeta] = useState({ tab: "Sample Projects", syncedAt: "" });
  const [refreshToken, setRefreshToken] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function syncSheet() {
      setLoading(true);
      setSyncError("");
      try {
        const response = await fetch("/api/crm-data", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("The client-facing sheet could not be loaded.");
        const data = (await response.json()) as CrmData;
        setSheet(data);
        setSourceMeta({ tab: data.sourceTab, syncedAt: data.syncedAt });
      } catch (error) {
        if ((error as Error).name !== "AbortError") setSyncError((error as Error).message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void syncSheet();
    return () => controller.abort();
  }, [refreshToken]);

  const contactNameById = useMemo(
    () => new Map(contacts.map((contact) => [contact.id, contact.name])),
    [contacts],
  );
  const filteredContacts = contacts.filter((contact) =>
    `${contact.name} ${contact.company} ${contact.email} ${contact.projects.map((project) => project.name).join(" ")}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const filteredProjects = projects.filter((project) =>
    `${project.name} ${project.owner} ${project.location} ${project.architectureFirm}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const selected = contacts.find((contact) => contact.id === selectedId) ?? null;
  const taskContact = task?.contact ?? null;
  const weeklyReached = projectsReachedThisWeek(contacts, new Date().toISOString());
  const unreached = unreachedProjectCount(projects, contacts);
  const dueFollowUps = dueFollowUpCount(contacts);
  const scheduledFollowUps = scheduledFollowUpCount(contacts);
  const dueTaskCount = contacts.filter((contact) => hasTask(contact) && isReady(contact.dueDate)).length;
  const targetPercent = Math.min(100, Math.round((weeklyReached / weeklyProjectTarget) * 100));
  function updateContactOwner(id: string, value: string) { return team.save([{ key: "owner/" + id, value }]); }
  function updateContactType(id: string, value: ContactType) { return team.save([{ key: "type/" + id, value }]); }
  function updateProjectOwner(id: string, value: string) { return team.save([{ key: "project/" + id, value }]); }

  const updateLifecycle: SaveStage = async (contactId, stage, version, evidence, evidenceVersion) => {
    const contact = contacts.find(c => c.id === contactId);
    if (!contact) return false;
    const changes: Change[] = [];
    if (stage === "Specification") {
      if (!evidence || !contact.projects.some(p => p.id === evidence.projectId)) return false;
      changes.push({ key: "specification/" + contactId + "/" + evidence.projectId,
        value: { ...evidence, source: evidence.source.trim() }, version: evidenceVersion });
    }
    const progress = progressOf(contact);
    const editingEvidence = evidence && contact.specifications?.some(record => record.projectId === evidence.projectId);
    if (!editingEvidence && !(stage === "Specification" && contact.lifecycle === "Customer/Order")) {
      progress.lifecycle = stage;
      if (!suppressed(contact)) {
        const active = stage === "Lead" || stage === "Prospect";
        const statuses = {
          Prospect: contact.activities.length ? "Active" : "Not started",
          Lead: "Active", MQL: "Stopped – MQL", SQL: "Sales follow-up",
          "Customer/Order": "Closed – Customer", Specification: "Specification recorded",
        };
        progress.campaignStatus = active && hasTask(contact) ? contact.campaignStatus : statuses[stage];
        progress.dueDate = active ? contact.dueDate || campaignDateKey() : "";
      }
    }
    changes.push({ key: "progress/" + contactId, value: progress, version });
    return team.save(changes, stage === "Specification" ? "Specification saved." : "Lifecycle stage saved.");
  };

  function updateWorkspaceNotes(id: string, value: string, version: number) {
    return team.save([{ key: "notes/" + id, value, version }]);
  }

  function toggleActivityNote(contactId: string, activity: Activity) {
    const restore = activity.noteDeleted === true;
    return team.save([{
      key: "activity-note/" + contactId + "/" + activity.id,
      value: restore ? "visible" : "deleted",
      version: activity.noteVersion,
    }], restore ? "Activity note restored." : "Activity note deleted.");
  }

  async function recordTask(draft: TaskEntry) {
    if (!task) return false;
    const { contact, manual, version } = task;
    const date = draft.date;
    if (!validDate(date) || date > campaignDateKey()) return false;
    const step = campaignSteps[contact.step];
    const activity: Activity = {
      id: "workspace-" + crypto.randomUUID(),
      type: draft.type,
      title: manual ? draft.outcome : step.name + " · " + draft.outcome,
      note: draft.note.trim(),
      date: activityDateLabel(date),
      dateValue: date + "T12:00:00.000Z",
      projectId: draft.projectIds[0] ?? "",
      projectIds: draft.projectIds,
      copy: draft.outcome === "Skipped" ? "" : draft.copy,
      outbound: outreachTypes.has(draft.type) && draft.outcome !== "Skipped" && (!manual || draft.outcome === "Outbound touchpoint"),
    };
    const updated = progressOf(contact);
    const latest = contact.activities.filter(a => !a.title.endsWith(" · Skipped")).reduce((key, a) => a.dateValue.slice(0, 10) > key ? a.dateValue.slice(0, 10) : key, "");
    if (draft.outcome !== "Skipped" && date >= latest) {
      updated.lastActivity = activity.date;
      updated.lastTouchpoint = activity.title;
    }
    const status = outcomeTransition(contact, draft.outcome, manual, draft.activeStage);
    if (draft.activeStage && canQualify(contact)) updated.lifecycle = draft.activeStage;
    if (status) {
      updated.campaignStatus = status;
      updated.dueDate = status === "Personal follow-up" ? draft.nextDate : "";
    } else if (!manual) {
      Object.assign(updated, { step: contact.step + 1, campaignStatus: "Active", dueDate: draft.nextDate });
    }
    const saved = await team.save([
      { key: "progress/" + contact.id, value: updated, version },
      { key: "activity/" + contact.id + "/" + activity.id, value: activity },
    ], activity.title + " saved. " + (updated.dueDate ? (status === "Personal follow-up" ? status : campaignSteps[updated.step].name) + " due " + activityDateLabel(updated.dueDate) + "." : updated.campaignStatus + "."));
    if (saved) setTask(null);
    return saved;
  }

  async function reschedule(date: string) {
    if (!task || !validDate(date)) return false;
    const saved = await team.save([{ key: "progress/" + task.contact.id, version: task.version,
      value: { ...progressOf(task.contact), dueDate: date } }], "Task rescheduled for " + activityDateLabel(date) + ".");
    if (saved) setTask(null);
    return saved;
  }

  async function saveSequenceContent(index: number, content: string) {
    const saved = await team.save([{ key: "sequence/" + index, value: content, version: editorVersion }]);
    if (saved) setEditingSequence(null);
    return saved;
  }

  return (
    <LifecycleContext.Provider value={team.state.fields}><div className="crm-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">|||</span><span><b>HEMPWOOD</b><small>OUTBOUND CRM</small></span></div>
        <nav>
          {navItems.filter((item) => item.id !== "access" || canManageAccess).map((item) => (
            <button key={item.id} className={view === item.id && !selected ? "active" : ""} onClick={() => { setSelectedId(null); setView(item.id); }}>
              <span>{item.icon}</span>{item.label}
              {item.id === "tasks" && <i>{dueTaskCount}</i>}
              {item.id === "handovers" && <i>{contacts.filter(needsHandover).length}</i>}
            </button>
          ))}
        </nav>
        <div className="workspace-user"><UserButton /><div><b>{viewerName}</b><small>{viewerEmail}</small></div></div>
      </aside>

      <main>
        <header className="global-header">
          <label><span>⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search contacts or projects" /></label>
          <div className="source-status"><span>{loading ? "Syncing…" : `${projects.length} projects · ${contacts.length} contacts`}</span><button className="secondary" onClick={() => setRefreshToken((value) => value + 1)}>Sync sheet</button></div>
        </header>

        {team.message && <p role="status" className="queue-guidance">{team.message}</p>}
        {syncError && <div role="alert" className="sync-error"><b>Sheet sync failed</b><p>{syncError}</p><button className="primary" onClick={() => setRefreshToken((value) => value + 1)}>Try again</button></div>}
        {syncError && !sheet ? null : !team.ready || (loading && !contacts.length) ? <div className="loading-state">Loading team workspace…</div> : selected ? (
          <ContactRecord history={team.state.notesHistory["notes/" + selected.id] ?? []} key={selected.id} noteVersion={team.state.fields["notes/" + selected.id]?.version ?? 0} contact={selected} backLabel={view === "report" ? "Activity report" : "Contacts"} onBack={() => setSelectedId(null)} onLifecycle={updateLifecycle} onContactType={updateContactType} onOwner={updateContactOwner} onNotes={updateWorkspaceNotes} onActivityNote={toggleActivityNote} pending={team.pending} onWork={() => openTask(selected.id)} onLog={() => openTask(selected.id, true)} />
        ) : (
          <>
            {view === "contacts" && <ContactsView contacts={filteredContacts} allContacts={contacts} weeklyReached={weeklyReached} unreached={unreached} dueFollowUps={dueFollowUps} scheduledFollowUps={scheduledFollowUps} dueTaskCount={dueTaskCount} targetPercent={targetPercent} sourceMeta={sourceMeta} onSelect={setSelectedId} onTargets={() => setView("targets")} />}
            {view === "targets" && <DashboardView guide={<LifecycleGuide editor={canManageAccess ? team : undefined} />} count={weeklyReached} percent={targetPercent} projects={projects} contacts={contacts} unreached={unreached} dueFollowUps={dueFollowUps} scheduledFollowUps={scheduledFollowUps} />}
            {view === "report" && <ActivityReport contacts={contacts} projects={projects} workspace={team.state}
              query={query} filters={reportFilters} setFilters={setReportFilters} onSelect={setSelectedId} />}
            {view === "tasks" && <TasksView onReport={() => setView("report")} contacts={contacts} onWork={openTask} onSelect={setSelectedId} />}
            {view === "projects" && <ProjectsView projects={filteredProjects} contactNameById={contactNameById} onAssign={updateProjectOwner} />}
            {view === "sequences" && <SequenceView content={sequenceContent} contacts={contacts} onEdit={index => { setEditorVersion(team.state.fields["sequence/" + index]?.version ?? 0); setEditingSequence(index); }} onView={setSelectedId} onWork={openTask} />}
            {view === "handovers" && <HandoversView contacts={contacts.filter(needsHandover)} onSelect={setSelectedId} />}
            {view === "access" && canManageAccess && <AccessView />}
          </>
        )}
      </main>

      {task && taskContact && <TaskModal key={taskContact.id + "/" + task.version} contact={taskContact}
        manual={task.manual} template={sequenceContent[taskContact.step]} pending={team.pending} message={team.message}
        stale={task.version !== (team.state.fields["progress/" + taskContact.id]?.version ?? 0)}
        onClose={() => setTask(null)} onComplete={recordTask} onReschedule={reschedule} />}
      {editingSequence !== null && <SequenceEditor key={editingSequence} index={editingSequence} content={sequenceContent[editingSequence]} pending={team.pending} message={team.message}
        stale={editorVersion !== (team.state.fields["sequence/" + editingSequence]?.version ?? 0)} onClose={() => setEditingSequence(null)} onSave={saveSequenceContent} />}
    </div></LifecycleContext.Provider>
  );
}

function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="page-header"><h1>{title}</h1>{children}</div>;
}

function ContactsView({ contacts, allContacts, weeklyReached, unreached, dueFollowUps, scheduledFollowUps, dueTaskCount, targetPercent, sourceMeta, onSelect, onTargets }: { contacts: Contact[]; allContacts: Contact[]; weeklyReached: number; unreached: number; dueFollowUps: number; scheduledFollowUps: number; dueTaskCount: number; targetPercent: number; sourceMeta: { tab: string; syncedAt: string }; onSelect: (id: string) => void; onTargets: () => void }) {
  return <section className="view"><PageHeader title="Contacts"><a href={sourceSheetUrl} target="_blank" rel="noreferrer">{sourceMeta.tab}</a></PageHeader>
    <button className="target-strip" onClick={onTargets}><span><small>THIS WEEK</small><b>Projects reached through outreach</b></span><strong>{weeklyReached} / {weeklyProjectTarget}</strong><em><i style={{ width: `${targetPercent}%` }} /></em><span>{Math.max(0, weeklyProjectTarget - weeklyReached)} remaining</span><b>View dashboard →</b></button>
    <div className="stats"><div><small>Due now</small><b>{dueTaskCount}</b><p>{dueFollowUps} follow-ups ready</p></div><div><small>Unreached projects</small><b>{unreached}</b></div><div><small>Scheduled</small><b>{scheduledFollowUps}</b><p>Future follow-ups</p></div><div><small>MQL handovers</small><b>{allContacts.filter(needsHandover).length}</b></div></div>
    <div className="table-card"><table className="contacts-table"><thead><tr><th>Contact</th><th>Contact type</th><th className="align-center">Lifecycle</th><th className="align-center">Projects</th><th>Current step</th><th>Last touchpoint</th><th>Assignee</th></tr></thead><tbody>{contacts.map((contact) => <tr key={contact.id} onClick={() => onSelect(contact.id)}><td><div className="contact-cell"><span>{contact.initials}</span><div><b>{contact.name}</b><small>{contact.company}</small></div></div></td><td><span className="contact-type">{contact.contactType}</span></td><td className="align-center"><span className={`pill ${lifecycleClass(contact.lifecycle)}`}>{contact.lifecycle}</span></td><td className="align-center">{contact.projects.length}</td><td>{workflowLabel(contact)}</td><td>{contact.lastActivity}</td><td>{contact.owner}</td></tr>)}</tbody></table></div>
  </section>;
}

function DashboardView({ guide, count, percent, projects, contacts, unreached, dueFollowUps, scheduledFollowUps }: { guide: React.ReactNode; count: number; percent: number; projects: Project[]; contacts: Contact[]; unreached: number; dueFollowUps: number; scheduledFollowUps: number }) {
  const reached = Math.max(0, projects.length - unreached);
  const coverage = projects.length ? Math.round((reached / projects.length) * 100) : 0;
  const pipeline = [
    { value: "Lead", label: "Lead" },
    { value: "MQL", label: "MQL" },
    { value: "SQL", label: "SQL" },
    { value: "Customer/Order", label: "Customer/Order" },
    { value: "Specification", label: "Specification" },
  ] as const;
  return <section className="view dashboard"><div className="dashboard-heading"><div><span>CAMPAIGN OVERVIEW</span><h1>Dashboard</h1><p>Focus the team on the work that moves projects forward.</p></div><a href="https://docs.google.com/spreadsheets/d/1aV1t5wTRRSkyO1vzysj_6z1UGFKWVuoZYLBTDPLv6Js/edit" target="_blank" rel="noreferrer">View target source ↗</a></div>
    <div className="dashboard-grid">
      <article className="dashboard-hero"><div className="dashboard-hero-copy"><span className="dashboard-eyebrow">WEEKLY PROJECT OUTREACH</span><div className="dashboard-total"><strong>{count}</strong><span>of {weeklyProjectTarget}<small>projects reached</small></span></div><div className="dashboard-progress"><i style={{ width: `${percent}%` }} /></div><footer><b>{Math.max(0, weeklyProjectTarget - count)} projects to target</b><span>{percent}% complete</span></footer></div><div className="dashboard-ring" style={{ "--progress": `${percent}%` } as React.CSSProperties}><div><strong>{percent}%</strong><span>weekly pace</span></div></div></article>
      <div className="dashboard-counts"><article className="metric-due"><span className="metric-icon">✓</span><div><small>Follow-ups due</small><strong>{dueFollowUps}</strong><span>Ready to work now</span></div></article><article><span className="metric-icon">○</span><div><small>Unreached projects</small><strong>{unreached}</strong><span>No outreach logged</span></div></article><article><span className="metric-icon">→</span><div><small>Scheduled next</small><strong>{scheduledFollowUps}</strong><span>Future follow-ups</span></div></article></div>
      <article className="coverage-card"><div className="donut" style={{ "--coverage": `${coverage}%` } as React.CSSProperties}><span><strong>{coverage}%</strong><small>covered</small></span></div><div><span className="dashboard-eyebrow">PROJECT COVERAGE</span><h2>{reached} of {projects.length}</h2><p>projects have outreach activity logged.</p><b>{unreached} still need a first touch</b></div></article>
      <article className="pipeline-card"><header><div><span className="dashboard-eyebrow">LIFECYCLE PIPELINE</span><h2>Contacts by stage</h2></div><span>Specifications counted separately</span></header><div className="pipeline-stages">{pipeline.map((stage, index) => { const stageCount = contacts.filter(contact => stage.value === "Specification"
          ? !!contact.specifications?.length : contact.lifecycle === stage.value).length; return <div key={stage.value}><span><i>{index + 1}</i>{stage.label}</span><strong>{stageCount}</strong></div>; })}</div>{guide}</article>
    </div>
  </section>;
}

type InvitationRecord = { id: string; email: string; status: string; createdAt: number };

function AccessView() {
  const [email, setEmail] = useState("");
  const [invitations, setInvitations] = useState<InvitationRecord[]>([]);
  const [status, setStatus] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/invitations", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Invitations could not be loaded.");
        return response.json() as Promise<{ invitations: InvitationRecord[] }>;
      })
      .then((data) => { if (active) setInvitations(data.invitations); })
      .catch((error: Error) => { if (active) setStatus(error.message); });
    return () => { active = false; };
  }, []);

  async function invite() {
    setSending(true);
    setStatus("");
    try {
      const response = await fetch("/api/invitations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      const data = await response.json() as { invitation?: InvitationRecord; error?: string };
      if (!response.ok || !data.invitation) throw new Error(data.error || "The invitation could not be sent.");
      setInvitations((current) => [data.invitation!, ...current]);
      setEmail("");
      setStatus(`Invitation sent to ${data.invitation.email}.`);
    } catch (error) {
      setStatus((error as Error).message);
    } finally {
      setSending(false);
    }
  }

  return <section className="view"><PageHeader title="Team access"><span className="count-label">Approved team only</span></PageHeader><div className="access-grid"><article className="invite-card"><span className="dashboard-eyebrow">SEND ACCOUNT INVITE</span><h2>Invite by email</h2><p>Clerk sends a secure account invitation. The email must already be on the approved team list.</p><label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@company.com" /></label><button className="primary" disabled={sending || !email.trim()} onClick={invite}>{sending ? "Sending…" : "Send invitation"}</button>{status && <div className="invite-status" aria-live="polite">{status}</div>}</article><article className="invitation-list"><header><div><span className="dashboard-eyebrow">ACCESS HISTORY</span><h2>Invitations</h2></div><span>{invitations.length}</span></header>{invitations.length ? invitations.map((invitation) => <div key={invitation.id}><span><b>{invitation.email}</b><small>{new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: campaignTimeZone }).format(new Date(invitation.createdAt))}</small></span><em>{invitation.status}</em></div>) : <p>No invitations have been sent yet.</p>}</article></div></section>;
}

function TasksView({ contacts, onWork, onSelect, onReport }: { onReport: () => void; contacts: Contact[]; onWork: (id: string) => void; onSelect: (id: string) => void }) {
  const tasks = contacts
    .filter((contact) => hasTask(contact) && isReady(contact.dueDate))
    .sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"));
  return <section className="view"><PageHeader title="Today"><span className="count-label">{tasks.length} due</span><button className="secondary" onClick={onReport}>View completed activities</button></PageHeader>{tasks.length ? <div className="task-list">{tasks.map((contact) => {
    const step = campaignSteps[Math.min(contact.step, campaignSteps.length - 1)];
    const label = dueLabel(contact.dueDate);
    return <article key={contact.id}><span className="task-icon">{step.channel === "Email" ? "✉" : step.channel === "Call" ? "⌕" : "in"}</span><div><b>{contact.campaignStatus === "Personal follow-up" ? "Personal follow-up" : step.name}</b><p>{contact.name} · {contact.projects.map((project) => project.name).join(" + ")}</p></div><time className={isOverdue(contact.dueDate) ? "danger" : ""}>{label}</time><button className="secondary" onClick={() => onSelect(contact.id)}>View</button><button className="primary" onClick={() => onWork(contact.id)}>Work task</button></article>;
  })}</div> : <div className="sequence-empty"><b>Nothing else is due today.</b><p>Future sequence steps will appear here automatically on their scheduled date.</p></div>}</section>;
}

function ProjectsView({ projects, contactNameById, onAssign }: { projects: Project[]; contactNameById: Map<string, string>; onAssign: (id: string, owner: string) => Promise<boolean> }) {
  return <section className="view"><PageHeader title="Projects"><span className="count-label">{projects.length} from Sample Projects</span></PageHeader><div className="table-card"><table><thead><tr><th>Project</th><th>Owner / applicant</th><th>Stage</th><th>Type</th><th>Contacts</th><th className="align-center">Source</th><th>Assignee</th></tr></thead><tbody>{projects.map((project) => <tr key={project.id}><td><b>{project.name}</b><small>{project.location}</small></td><td>{project.owner || "—"}</td><td>{project.stage || "—"}</td><td>{project.projectType || "—"}</td><td>{project.contactIds.map((id) => contactNameById.get(id)).filter(Boolean).join(", ") || "Contact unavailable"}</td><td className="align-center">{project.source ? <a className="link" href={project.source.split(/\s\|\s|\n/)[0]} target="_blank" rel="noreferrer">Open</a> : "—"}</td><td><OwnerInput label={`Assignee for ${project.name}`} value={project.assignee} save={v => onAssign(project.id, v)} /></td></tr>)}</tbody></table></div></section>;
}

function SequenceView({ content, contacts, onEdit, onView, onWork }: { content: string[]; contacts: Contact[]; onEdit: (index: number) => void; onView: (id: string) => void; onWork: (id: string) => void }) {
  const [selectedStep, setSelectedStep] = useState<number | null>(null);
  const today = campaignDateKey();
  const queues = useMemo(() => {
    const grouped = campaignSteps.map(() => ({ ready: [] as Contact[], scheduled: [] as Contact[] }));
    contacts.forEach((contact) => {
      if (!inSequence(contact)) return;
      const queue = grouped[Math.min(contact.step, campaignSteps.length - 1)];
      (isReady(contact.dueDate, today) ? queue.ready : queue.scheduled).push(contact);
    });
    return grouped;
  }, [contacts, today]);
  const selected = selectedStep === null ? null : campaignSteps[selectedStep];
  const readyContacts = selectedStep === null ? [] : queues[selectedStep].ready;
  const scheduledCount = selectedStep === null ? 0 : queues[selectedStep].scheduled.length;
  const waitDays = selectedStep === null || selectedStep === campaignSteps.length - 1 ? null : campaignSteps[selectedStep + 1].day - campaignSteps[selectedStep].day;

  return <section className="view"><PageHeader title="Sequences"/><article className="sequence-card"><header><div><span>→</span><div><h2>Early-design influence</h2><p>7 steps · 20 days · one sequence per person</p></div></div><span className="pill lead">Active</span></header>{campaignSteps.map((step, index) => { const ready = queues[index].ready.length; const scheduled = queues[index].scheduled.length; return <div className={`sequence-step ${selectedStep === index ? "selected" : ""}`} key={step.name}><button className="sequence-step-open" onClick={() => setSelectedStep(index)}><span>{index + 1}</span><span><b>{step.name}</b><small>{content[index]?.trim() ? "Content ready" : "Content needed"}</small></span></button><time>{step.channel} · Day {step.day}</time><span className="sequence-count"><b>{ready}</b> ready{scheduled ? ` · ${scheduled} scheduled` : ""}</span><button onClick={() => onEdit(index)}>Edit content</button></div>; })}</article>{selected && <article className="sequence-queue"><header><div><small>STEP {selectedStep! + 1} · {selected.channel} · DAY {selected.day}</small><h2>{selected.name}</h2><p>{readyContacts.length} ready now · {scheduledCount} scheduled</p></div><button className="secondary" onClick={() => setSelectedStep(null)}>Close</button></header><div className="queue-guidance">{waitDays === null ? "The last step closes the sequence unless a response needs follow-up or handover." : `Complete the task now; the next step becomes ready in ${waitDays} day${waitDays === 1 ? "" : "s"}.`}</div>{readyContacts.length ? <div className="sequence-contact-list">{readyContacts.map((contact) => <article key={contact.id}><div className="contact-cell"><span>{contact.initials}</span><div><b>{contact.name}</b><small>{contact.company} · {contact.projects.map((project) => project.name).join(" + ")}</small></div></div><time>{dueLabel(contact.dueDate)}</time><button className="secondary" onClick={() => onView(contact.id)}>View</button><button className="primary" onClick={() => onWork(contact.id)}>Work task</button></article>)}</div> : <div className="sequence-empty"><b>No contacts are ready for this step.</b><p>Scheduled contacts will appear automatically when their due date arrives.</p></div>}</article>}</section>;
}

function HandoversView({ contacts, onSelect }: { contacts: Contact[]; onSelect: (id: string) => void }) {
  return <section className="view"><PageHeader title="MQL handovers"/><div className="handover-grid">{contacts.map((contact) => <article key={contact.id}><header><div><h2>{contact.name}</h2><p>{contact.company}</p></div><span className="pill mql">Open</span></header><div className="handover-meta"><span><small>Assignee</small><b>{contact.owner}</b></span><span><small>Projects</small><b>{contact.projects.length}</b></span><span><small>Last touchpoint</small><b>{contact.lastActivity}</b></span></div><div className="handover-note">{visibleNote(contact.activities[0]) && <p><b>Latest activity</b> · {visibleNote(contact.activities[0])}</p>}<small>Sheet comment</small><p>{contact.comments || "No sheet comment recorded."}</p></div>{contact.workspaceNotes && <div className="handover-note"><small>Jay&apos;s notes</small><p>{contact.workspaceNotes}</p></div>}<div className="handover-next"><small>Suggested next action</small><p>{handoverNextAction(contact)}</p></div><button className="primary" onClick={() => onSelect(contact.id)}>Review record</button></article>)}</div></section>;
}

function ContactLink({ href, children }: { href: string; children: React.ReactNode }) {
  return href ? <a className="link" href={href} target="_blank" rel="noreferrer">{children}</a> : <span>—</span>;
}

type SaveNotes = (id: string, value: string, version: number) => Promise<boolean>;

function ContactNotes({ contact, version, history, onSave }: { contact: Contact; history: NoteRevision[]; version: number; onSave: SaveNotes }) {
  const [draft, setDraft] = useState<{ text: string; version: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const conflict = draft && draft.version !== version;
  const savedRevision = history.find(entry => entry.revision === version);
  async function save(text: string, expectedVersion: number) {
    setSaving(true);
    try {
      if (await onSave(contact.id, text, expectedVersion)) setDraft(null);
    } finally { setSaving(false); }
  }
  return <div className="panel contact-notes"><h3>Team notes</h3>
    <textarea aria-label="Team notes" rows={4} disabled={saving} value={draft?.text ?? contact.workspaceNotes}
      onChange={e => setDraft({ text: e.target.value, version: draft?.version ?? version })} />
    {conflict && <div><p>A teammate saved another version. Review it before saving your draft.</p>
      <pre>{contact.workspaceNotes}</pre><button onClick={() => setDraft({ ...draft, version })}>Keep editing my draft</button></div>}
    <div className="note-actions">
      <button className="secondary" disabled={!draft || saving || !!conflict}
        onClick={() => draft && save(draft.text.trim(), draft.version)}>{saving ? "Saving…" : "Save notes"}</button>
      {draft && <button className="secondary" disabled={saving} onClick={() => setDraft(null)}>Discard draft</button>}
      {!draft && contact.workspaceNotes && <button className="secondary" disabled={saving}
        onClick={() => save("", version)}>Delete team note</button>}
      {!draft && savedRevision && savedRevision.previousText !== contact.workspaceNotes &&
        <button className="secondary" disabled={saving} onClick={() => save(savedRevision.previousText, version)}>
          {contact.workspaceNotes ? "Undo note change" : "Undo note deletion"}
        </button>}
    </div>
    {history.length > 0 && <details><summary>Note history ({history.length})</summary>
      {history.slice().reverse().map((entry, i) => <article key={i}>
        <small>{entry.imported ? "Imported by" : "Saved by"} {entry.actor} · {new Date(entry.at).toLocaleString()}</small>
        <p style={{ whiteSpace: "pre-wrap" }}>{entry.text || "(Cleared)"}</p>
        {entry.text && entry.text !== contact.workspaceNotes && <button className="secondary" disabled={saving || !!draft}
          onClick={() => save(entry.text, version)}>Restore this version</button>}
      </article>)}</details>}
  </div>;
}

function OwnerInput({ value, label, save }: { value: string; label: string; save: (s: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<{ value: string; base: string } | null>(null);
  return <span><input className="inline-input" aria-label={label} value={draft?.value ?? value}
    onChange={e => setDraft({ value: e.target.value, base: draft?.base ?? value })}
    onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
    onBlur={async () => { if (draft && draft.base === value && await save(draft.value)) setDraft(null); }} />
    {draft && draft.base !== value && <button onClick={() => setDraft(null)}>Use latest assignment: {value}</button>}</span>;
}

function ContactRecord({ backLabel, contact, history, noteVersion, onBack, onLifecycle, onContactType, onOwner, onNotes, onActivityNote, pending, onWork, onLog }: { backLabel: string; contact: Contact; pending: boolean; onActivityNote: (id: string, activity: Activity) => Promise<boolean>; history: NoteRevision[]; noteVersion: number; onBack: () => void; onLifecycle: SaveStage; onContactType: (id: string, contactType: ContactType) => void; onOwner: (id: string, owner: string) => Promise<boolean>; onNotes: SaveNotes; onWork: () => void; onLog: () => void }) {
  const step = campaignSteps[Math.min(contact.step, campaignSteps.length - 1)];
  const sequenceActive = hasTask(contact);
  return <section className="record"><header><button onClick={onBack}>← {backLabel}</button><span className="avatar">{contact.initials}</span><div><h1>{contact.name}</h1><p>{contact.company}</p></div>{sequenceActive && <button className="primary" onClick={onWork}>Work current task</button>}</header><div className="record-grid"><aside><div className="profile"><span className="large-avatar">{contact.initials}</span><h2>{contact.name}</h2><p>{contact.title || "Role not listed"}</p></div><div className="panel"><h3>Contact information</h3><ContactStage contact={contact} onSave={onLifecycle} pending={pending} /><label>Contact type<select value={contact.contactType} onChange={(event) => onContactType(contact.id, event.target.value as ContactType)}>{contactTypes.map((contactType) => <option key={contactType}>{contactType}</option>)}</select></label><label>Actual role<b>{contact.title || "—"}</b></label><label>Email{contact.email ? <a className="link" href={`mailto:${contact.email}`}>{contact.email}</a> : <b>—</b>}</label><label>Phone{contact.phone ? <a className="link" href={`tel:${contact.phone}`}>{contact.phone}</a> : <b>—</b>}</label><label>Personal LinkedIn<ContactLink href={contact.personalLinkedIn}>Open profile</ContactLink></label><label>Company LinkedIn<ContactLink href={contact.companyLinkedIn}>Open company</ContactLink></label><label>Company website<ContactLink href={contact.companyWebsite}>Open website</ContactLink></label><label>Relationship<b>{contact.relationship || "—"}</b></label><label>Assignee<OwnerInput label="Contact assignee" value={contact.owner} save={v => onOwner(contact.id, v)} /></label></div></aside><div><div className="panel current"><h3>{workflowLabel(contact)}</h3><p>{contact.campaignStatus === "Personal follow-up" ? dueLabel(contact.dueDate) : sequenceActive ? `${step.channel} · Day ${step.day} · ${dueLabel(contact.dueDate)}` : `Outbound sequence ${contact.campaignStatus.toLowerCase()}.`}</p>{sequenceActive && <button className="primary" onClick={onWork}>Work task</button>}</div><ContactNotes history={history} version={noteVersion} contact={contact} onSave={onNotes}/>{needsHandover(contact) && <div className="panel handover-guidance"><h3>MQL handover</h3>{visibleNote(contact.activities[0]) && <p><b>Latest activity</b> · {visibleNote(contact.activities[0])}</p>}<small>Sheet comment</small><p>{contact.comments || "No sheet comment recorded."}</p><small>Suggested next action</small><p>{handoverNextAction(contact)}</p></div>}<div className="panel"><h3>Last touchpoint</h3><p className="touchpoint-note">{contact.lastTouchpoint || "No touchpoint recorded."}</p>{contact.lastActivity && <small>{contact.lastActivity}</small>}</div><div className="panel"><h3>Activity history</h3><button className="secondary" onClick={onLog}>Log activity</button><div className="timeline">{contact.activities.length ? contact.activities.map((activity) => <article key={activity.id}><span>✓</span><div><b>{activity.title}</b>{visibleNote(activity) && <p>{visibleNote(activity)}</p>}
        {activity.note && activity.noteVersion !== undefined && <button className="secondary" disabled={pending}
          onClick={() => onActivityNote(contact.id, activity)}>{activity.noteDeleted ? "Undo note deletion" : "Delete activity note"}</button>}
        {activity.copy && <details><summary>Recorded content</summary><p style={{whiteSpace: "pre-wrap"}}>{activity.copy}</p></details>}{activity.projectIds && <small>{contact.projects.filter(p => activity.projectIds?.includes(p.id)).map(p => p.name).join(" · ")}</small>}<small>{activity.date}</small></div></article>) : <p>No activity recorded in the source sheet.</p>}</div></div></div><aside><div className="panel"><h3>Source context</h3><p>{contact.summary}</p>{contact.comments && <p><b>Sheet comments:</b> {contact.comments}</p>}</div><div className="panel project-panel"><h3>Projects ({contact.projects.length})</h3>{contact.projects.map((project) => <article className="project-mini" key={project.id}><b>{project.name}</b><p>{project.owner} · {project.location}</p><p>{project.stage}</p>{project.source && <a className="link" href={project.source.split(/\s\|\s|\n/)[0]} target="_blank" rel="noreferrer">Project source</a>}</article>)}</div></aside></div></section>;
}

type TaskEntry = {
  activeStage?: OutreachStage;
  outcome: string; type: Activity["type"]; date: string; nextDate: string;
  note: string; copy: string; projectIds: string[];
};

function validDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(dateKeyValue(date))
    && new Date(dateKeyValue(date)).toISOString().slice(0, 10) === date;
}

type OutreachStage = "Prospect" | "Lead" | "MQL";
const responses = ["Replied", "Referral", "Sample requested", "Meeting booked", "Connected", "Meeting held"];
const engagementOutcomes = ["Replied", "Referral", "Sample requested", "Meeting booked", "Move to nurture", "Opted out", "Disqualified"];

function canQualify(contact: Contact) {
  return !suppressed(contact) && ["Prospect", "Lead", "Nurture"].includes(contact.lifecycle);
}

function outcomeTransition(contact: Contact, outcome: string, manual: boolean, stage?: OutreachStage) {
  if (outcome === "Opted out" || outcome === "Disqualified") return outcome;
  if (!canQualify(contact)) return null;
  if (outcome === "Move to nurture") return "Paused – Nurture";
  if (stage === "MQL") return "Stopped – MQL";
  if (responses.includes(outcome) || contact.campaignStatus === "Personal follow-up") return "Personal follow-up";
  if (!manual && contact.step === campaignSteps.length - 1) return (stage ?? contact.lifecycle) === "Lead" ? "Personal follow-up" : "Completed";
  return null;
}

const manualChannels: Record<string, Activity["type"]> = {
  Email: "email", Call: "call", LinkedIn: "linkedin", Sample: "sample", Meeting: "handover", "Project update": "research",
};

function TaskModal({ contact, manual, template, pending, message, stale, onClose, onComplete, onReschedule }: {
  contact: Contact; manual: boolean; template: string; pending: boolean; message: string; stale: boolean;
  onClose: () => void; onComplete: (entry: TaskEntry) => Promise<boolean>; onReschedule: (date: string) => Promise<boolean>;
}) {
  const step = campaignSteps[contact.step];
  const [mode, setMode] = useState<"activity" | "schedule">("activity");
  const [outcome, setOutcome] = useState(manual ? "Outbound touchpoint" : "Completed");
  const [date, setDate] = useState(campaignDateKey());
  const [override, setOverride] = useState("");
  const [rescheduled, setRescheduled] = useState(contact.dueDate || campaignDateKey());
  const [note, setNote] = useState("");
  const [copy, setCopy] = useState(manual ? "" : personalizedCopy(contact, template));
  const [channel, setChannel] = useState("Email");
  const [ids, setIds] = useState(contact.projects.filter((_, i) => !i || (!manual && template.includes("{portfolio}"))).map(p => p.id));
  const [attempted, setAttempted] = useState(false);
  const scheduling = mode === "schedule";
  const options = manual ? ["Outbound touchpoint", "Sample delivered", "Meeting held", "Project status update"] :
    ["Completed", ...(step.channel === "Call" ? ["Voicemail left", "No answer", "Connected"] : []), "Skipped"];
  const [choice, setChoice] = useState<OutreachStage | "">("");
  const response = canQualify(contact) && responses.includes(outcome);
  const canChooseStage = response || (hasTask(contact) && !["Skipped", "Move to nurture", "Opted out", "Disqualified"].includes(outcome));
  const current = contact.lifecycle === "Lead" ? "Lead" : "Prospect";
  const selection = choice || (response ? "" : current);
  const activeStage = canChooseStage && selection ? selection : undefined;
  const nextStage = activeStage ?? contact.lifecycle;
  const status = outcomeTransition(contact, outcome, manual, activeStage);
  const personal = status === "Personal follow-up";
  const scheduleNext = personal || (!manual && !status);
  const nextDate = scheduleNext && validDate(date)
    ? override || (personal ? "" : nextDueDate(contact.step, contact.step + 1, date)) : "";
  const validation = scheduling ? (!validDate(rescheduled) && "Choose a due date.") :
    response && !choice ? "Review the response and choose a lifecycle stage." :
    activeStage === "MQL" && !ids.length ? "Select the project linked to this interest." :
    !validDate(date) || date > campaignDateKey() ? "Choose today or an earlier touchpoint date." :
    scheduleNext && (!validDate(nextDate) || nextDate < date) ? "Choose a follow-up on or after the touchpoint." : "";
  const nextAction = status ?? (manual ? workflowLabel(contact) : campaignSteps[contact.step + 1].name);

  async function submit() {
    if (stale || pending || validation) return;
    setAttempted(true);
    if (scheduling) await onReschedule(rescheduled);
    else await onComplete({ outcome, date, nextDate, note, copy, projectIds: ids, activeStage,
      type: manual ? manualChannels[channel] : step.channel.toLowerCase() as Activity["type"] });
  }

  return <div className="modal-backdrop"><section className="modal task-editor" role="dialog" aria-modal="true" aria-labelledby="task-heading">
    <header><div><small>{contact.name} · {contact.company}</small><h2 id="task-heading">{manual ? "Log activity" : step.name}</h2></div>
      <button aria-label="Close task" disabled={pending} onClick={onClose}>×</button></header>
    <div className="modal-grid"><div>
      {(!manual || contact.campaignStatus === "Personal follow-up") && <button className="secondary" disabled={pending} onClick={() => { setMode(scheduling ? "activity" : "schedule"); setAttempted(false); }}>
        {scheduling ? "Back to completion" : "Reschedule current task"}</button>}
      {scheduling ? <label>Current task due date<input type="date" value={rescheduled} onChange={e => setRescheduled(e.target.value)} /></label> :
        <>
          {manual && <label>Channel<select value={channel} onChange={e => setChannel(e.target.value)}>{Object.keys(manualChannels).map(c => <option key={c}>{c}</option>)}</select></label>}
          <label>Outcome<select value={outcome} onChange={e => {
            const value = e.target.value;
            setOutcome(value);
            setChoice("");
            setOverride("");
            if (manual && value === "Sample delivered") setChannel("Sample");
            if (manual && value === "Meeting held") setChannel("Meeting");
            if (manual && value === "Project status update") setChannel("Project update");
          }}>{[...options, ...engagementOutcomes].map(o => <option key={o}>{o}</option>)}</select></label>
          {canChooseStage ? <label>Lifecycle stage
            <select value={selection} onChange={e => setChoice(e.target.value as OutreachStage | "")}>
              {response && <option value="">Choose based on interest</option>}
              <option value="Prospect">Prospect</option><option value="Lead">Lead</option>
              {response && <option value="MQL">MQL · Project-linked interest</option>}
            </select>
          </label> : <div className="stage-preview" aria-live="polite">
            Lifecycle stage · <b>{contact.lifecycle}{nextStage !== contact.lifecycle && " → " + nextStage}</b>
          </div>}
          {response && !choice && <p className="stage-preview">Choose Lead for early interest or MQL for interest tied to a specific project.</p>}
          <LifecycleGuide stage={response && !choice ? undefined : nextStage} />
          <label>{outcome === "Skipped" ? "Date skipped" : "Last touchpoint date"}<input type="date" value={date} max={campaignDateKey()} onChange={e => { setDate(e.target.value); setOverride(""); }} /></label>
          <label>Activity note<textarea rows={3} value={note} onChange={e => setNote(e.target.value)} /></label>
          {scheduleNext && <label>Next follow-up date<input type="date" min={date} value={nextDate} onChange={e => setOverride(e.target.value)} /></label>}
          <div className="schedule-preview"><span>Next action</span><b>{response && !choice ? "Review interest" : nextAction}</b></div>
        </>}
    </div>{!scheduling && <aside>
      {contact.projects.length > 0 && <fieldset><legend>Projects referenced</legend>{contact.projects.map(p =>
        <label className="project-choice" key={p.id}><input type="checkbox" checked={ids.includes(p.id)}
          onChange={e => setIds(e.target.checked ? [...ids, p.id] : ids.filter(id => id !== p.id))} />{p.name}</label>)}</fieldset>}
      {!manual && <label>Suggested content<textarea rows={8} value={copy} onChange={e => setCopy(e.target.value)} /></label>}
    </aside>}</div>
    <footer>{(stale || validation || (attempted && !pending && message)) && <span role="status">{
      stale ? "This task changed in the team workspace. Close it and review the latest contact record." : validation || message}</span>}
      <button className="secondary" disabled={pending} onClick={onClose}>Cancel</button>
      <button className="primary" disabled={pending || stale || !!validation} onClick={submit}>
        {pending ? "Saving…" : scheduling ? "Save due date" : manual ? "Save activity" : "Complete step"}</button>
    </footer>
  </section></div>;
}

function SequenceEditor({ index, content, pending, stale, message, onClose, onSave }: {
  index: number; content: string; pending: boolean; stale: boolean; message: string;
  onClose: () => void; onSave: (index: number, content: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState(content);
  const [failed, setFailed] = useState(false);
  const step = campaignSteps[index];
  return <div className="modal-backdrop"><section className="modal sequence-editor" role="dialog" aria-labelledby="sequence-title" aria-modal="true">
    <header><div><small>STEP {index + 1} · DAY {step.day}</small><h2 id="sequence-title">Edit {step.name}</h2></div>
      <button aria-label="Close editor" disabled={pending} onClick={onClose}>×</button></header>
    <div className="editor-body"><p>Available tokens: {"{firstName}, {project}, {stage}, {applications}, {portfolio}"}</p>
      <textarea aria-label="Sequence content" rows={12} value={value} onChange={e => setValue(e.target.value)} />
      {(stale || failed) && <p role="status">{stale ? "Another teammate updated the template. Reopen the editor to review their changes." : message}</p>}
      <div><button className="secondary" disabled={pending} onClick={onClose}>Cancel</button>
        <button className="primary" disabled={pending || stale} onClick={async () => setFailed(!await onSave(index, value))}>
          {pending ? "Saving…" : "Save content"}</button></div>
    </div></section></div>;
}
