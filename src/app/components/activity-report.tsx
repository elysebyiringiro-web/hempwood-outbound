import { useMemo, useState } from "react";
import { activityDateLabel, campaignDateKey, isOutreachActivity, reachedProjects } from "@/lib/activity";
import type { Contact, Project } from "@/lib/crm-data";
import { workspaceActivities, workspaceNotes, type Workspace } from "@/lib/workspace";

const channels = {
  email: "Email", call: "Call", linkedin: "LinkedIn", sample: "Sample",
  handover: "Meeting / handover", research: "Project update",
};

export function initialReportFilters() {
  const today = campaignDateKey();
  return { period: "This week", start: today, end: today, source: "crm", channel: "", actor: "" };
}
type Filters = ReturnType<typeof initialReportFilters>;

function rangeFor({ period, start, end }: Filters, today: string) {
  if (period === "Date range") return { start, end };
  if (period === "Single day") return { start, end: start };
  if (period === "Today") return { start: today, end: today };
  const date = new Date((period === "Week of" ? start : today) + "T00:00:00Z");
  if (!Number.isFinite(date.getTime())) return { start: "", end: "" };
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday - (period === "Last week" ? 7 : 0));
  const monday = date.toISOString().slice(0, 10);
  date.setUTCDate(date.getUTCDate() + 6);
  return { start: monday, end: date.toISOString().slice(0, 10) };
}

function reportRows(contacts: Contact[], projects: Project[], workspace: Workspace, sheet: boolean) {
  const names = new Map(projects.map(p => [p.id, p.name]));
  const people = new Map(contacts.map(c => [c.id, c]));
  const grouped = sheet
    ? new Map(contacts.map(c => [c.id, c.activities.filter(a => a.noteVersion === undefined || a.id.endsWith("-touchpoint"))]))
    : workspaceActivities(workspace.fields);
  const rows = Array.from(grouped).flatMap(([id, activities]) => {
    const contact = people.get(id);
    return activities.flatMap(activity => {
      // Older browser imports included copies of the sheet's last-touchpoint rows.
      if (!sheet && (activity.id.endsWith("-touchpoint") || activity.title.endsWith(" · Skipped"))) return [];
      const time = Date.parse(activity.dateValue);
      if (!Number.isFinite(time)) return [];
      const key = "activity/" + id + "/" + activity.id;
      const projectIds = reachedProjects(activity);
      return [{
        key, id, contact, projectIds,
        date: campaignDateKey(new Date(time)),
        name: contact?.name ?? id,
        company: contact?.company ?? "",
        projects: projectIds.map(pid => names.get(pid) ?? pid).join(" · "),
        channel: channels[activity.type],
        title: sheet ? "Last touchpoint" : activity.title,
        actor: sheet ? "" : workspace.recordedBy[key] || "Imported",
        note: activity.noteDeleted ? "" : activity.note,
        outbound: isOutreachActivity(activity),
      }];
    });
  });
  if (!sheet) {
    for (const { key, contactId: id, created, text } of workspaceNotes(workspace)) {
      if (!text.trim()) continue;
      const contact = people.get(id);
      rows.push({
        key, id, contact, projectIds: [], projects: "", outbound: false,
        date: campaignDateKey(new Date(created.at)), actor: created.actor,
        name: contact?.name ?? id, company: contact?.company ?? "",
        title: created.imported ? "Imported team note" : "Team note", channel: "Note", note: text,
      });
    }
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
}

type Rows = ReturnType<typeof reportRows>;

function ReportMetrics({ rows, sheet, noteCount }: { rows: Rows; sheet: boolean; noteCount: number }) {
  const [open, setOpen] = useState<number | null>(null);
  const outreach = rows.filter(row => row.outbound);
  const metrics = [
    {
      label: "Projects reached",
      value: new Set(outreach.flatMap(row => row.projectIds)).size,
      help: "Each project linked to outreach counts once in this report, even if you contacted several people about it.",
    },
    {
      label: "People contacted",
      value: new Set(outreach.map(row => row.id)).size,
      help: "Each person with at least one outreach attempt counts once, even across multiple projects. Internal notes alone never count.",
    },
    {
      label: sheet ? "Outreach summaries" : "Outreach attempts",
      value: outreach.length,
      help: sheet
        ? "Each sheet summary that mentions outreach counts once, even if it describes several attempts."
        : "Each outbound email, call or LinkedIn action counts once, even without a reply. One email about three projects is one attempt.",
    },
    {
      label: sheet ? "Sheet summaries" : "Total activities completed",
      value: rows.length - noteCount,
      help: sheet
        ? "Each dated contact and project summary counts once. A summary can cover several activities."
        : "Includes outreach attempts, meetings, sample deliveries and other logged activities. Standalone notes and skipped steps are excluded.",
    },
  ];
  return <>
    <div className="stats" aria-live="polite">
      {metrics.map(({ label, value }, index) => <div key={label}>
        <button type="button" aria-expanded={open === index} aria-controls="metric-help"
          onClick={() => setOpen(open === index ? null : index)}
          onKeyDown={event => { if (event.key === "Escape") setOpen(null); }}>
          {label}
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="10" cy="10" r="8.25" />
            <path d="M10 9v5M10 6v.3" strokeLinecap="round" />
          </svg>
        </button>
        <b>{value}</b>
      </div>)}
    </div>
    <p className="metric-help" id="metric-help" hidden={open === null} aria-live="polite">
      {open !== null && <><strong>{metrics[open].label}</strong> · {metrics[open].help}</>}
    </p>
  </>;
}

function exportCsv(rows: Rows, filename: string) {
  function cell(text: string) {
    const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  const data = [
    ["Activity date (Kigali)", "Contact", "Company", "Channel", "Activity / outcome", "Projects", "Recorded by", "Note"],
    ...rows.map(r => [r.date, r.name, r.company, r.channel, r.title, r.projects, r.actor, r.note]),
  ];
  const csv = data.map(row => row.map(cell).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  link.download = filename + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function ActivityReport({ contacts, projects, workspace, query, filters, setFilters, onSelect }: {
  contacts: Contact[]; projects: Project[]; workspace: Workspace; query: string;
  filters: Filters; setFilters: (value: Filters) => void; onSelect: (id: string) => void;
}) {
  const sheet = filters.source === "sheet";
  const all = useMemo(() => reportRows(contacts, projects, workspace, sheet), [contacts, projects, workspace, sheet]);
  const { start, end } = rangeFor(filters, campaignDateKey());
  const valid = start && end && start <= end;
  const search = query.trim().toLowerCase();
  const rows = all.filter(row => valid && row.date >= start && row.date <= end
    && (filters.source !== "completed" || row.channel !== "Note")
    && (!filters.channel || row.channel === filters.channel)
    && (!filters.actor || row.actor === filters.actor)
    && [row.name, row.company, row.projects, row.contact?.email, row.note, row.title].join(" ").toLowerCase().includes(search));
  const noteCount = rows.filter(row => row.channel === "Note").length;
  const actors = Array.from(new Set(all.map(row => row.actor))).sort();
  const update = (changes: Partial<Filters>) => setFilters({ ...filters, ...changes });
  const custom = ["Single day", "Week of", "Date range"].includes(filters.period);
  return <section className="view activity-report">
    <div className="page-header">
      <h1>Activity report</h1>
      <button className="primary" disabled={!rows.length}
        onClick={() => exportCsv(rows, "HempWood-" + filters.source + "-" + start + "-to-" + end)}>Export CSV</button>
    </div>
    <div className="report-filters">
      <label>Period<select value={filters.period} onChange={e => update({ period: e.target.value })}>
        {["This week", "Last week", "Today", "Single day", "Week of", "Date range"].map(p => <option key={p}>{p}</option>)}
      </select></label>
      {custom && <label>{filters.period === "Date range" ? "From" : "Date"}
        <input type="date" value={filters.start} onChange={e => update({ start: e.target.value })} /></label>}
      {filters.period === "Date range" && <label>Through
        <input type="date" value={filters.end} onChange={e => update({ end: e.target.value })} /></label>}
      <label>Source<select value={filters.source} onChange={e => update({ source: e.target.value, actor: "", channel: "" })}>
        <option value="crm">CRM activity log</option>
        <option value="completed">Completed activities</option>
        <option value="sheet">Sheet summaries</option>
      </select></label>
      <label>Channel<select value={filters.channel} onChange={e => update({ channel: e.target.value })}>
        <option value="">All channels</option>
        {filters.source === "crm" && <option>Note</option>}
        {Object.values(channels).map(name => <option key={name}>{name}</option>)}
      </select></label>
      {!sheet && <label>Recorded by<select value={filters.actor} onChange={e => update({ actor: e.target.value })}>
        <option value="">Everyone</option>{actors.map(actor => <option key={actor}>{actor}</option>)}
      </select></label>}
    </div>
    {valid ? <>
      <p className="report-period">{activityDateLabel(start)}{start !== end && " – " + activityDateLabel(end)} · Kigali time{noteCount > 0 && " · " + noteCount + (noteCount === 1 ? " team note" : " team notes")}</p>
      {sheet && <p>Each row shows the latest dated touchpoint for a contact and project. A summary may cover several actions.</p>}
      <ReportMetrics rows={rows} sheet={sheet} noteCount={noteCount} />
      {rows.length ? <div className="table-card"><table aria-label="Activity report">
        <thead><tr><th>Date</th><th>Contact</th><th>Activity / outcome</th><th>Projects</th>{!sheet && <th>Recorded by</th>}<th>Note</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.key}>
          <td data-label="Date"><time dateTime={row.date}>{activityDateLabel(row.date)}</time></td>
          <td data-label="Contact">{row.contact ? <button className="link" onClick={() => onSelect(row.id)}>{row.name}</button> : row.name}<small>{row.company}</small></td>
          <td data-label="Activity"><b>{row.title}</b><small>{row.channel}</small></td>
          <td data-label="Projects">{row.projects || "—"}</td>{!sheet && <td data-label="Recorded by">{row.actor}</td>}<td data-label="Note">{row.note || "—"}</td>
        </tr>)}</tbody>
      </table></div> : <p className="sequence-empty">No dated activities match these filters.</p>}
    </> : <p role="alert">Choose a start date and an end date on or after it.</p>}
  </section>;
}
