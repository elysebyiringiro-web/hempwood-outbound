import type { Activity } from "./crm-data";

export const outreachTypes = new Set(["email", "call", "linkedin"]);
export const campaignTimeZone = "Africa/Kigali";

export function isOutreachActivity(activity: Activity) {
  if (activity.outbound !== undefined) return activity.outbound;
  if (outreachTypes.has(activity.type)) return true;
  if (activity.note === "Logged in the campaign workspace.") return false;
  return /\b(email|call|voicemail|vm|linkedin|li invite|spoke)\b/i.test(activity.note);
}

export function reachedProjects(activity: Activity) {
  return activity.projectIds ?? (activity.projectId ? [activity.projectId] : []);
}

const campaignFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: campaignTimeZone, year: "numeric", month: "2-digit", day: "2-digit",
});
const activityFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

export function campaignDateKey(date = new Date()) {
  const parts = campaignFormatter.formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function activityDateLabel(dateValue: string) {
  return activityFormatter.format(new Date(`${dateValue}T12:00:00Z`));
}
