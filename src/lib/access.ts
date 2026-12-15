type AccessUser = {
  primaryEmailAddress?: { emailAddress: string } | null;
  emailAddresses?: Array<{ emailAddress: string }>;
};

export const teammates = [
  { tag: "Jay", name: "Jay Robbins", email: "jrobbins@hempwood.com" },
  { tag: "Elyse", name: "Elyse Byiringiro", email: "elyse.byiringiro@thinkananta.com" },
  { tag: "Greg", name: "Gregory Wilson", email: "gwilson@hempwood.com" },
  { tag: "Support", name: "Support Team", email: "office@hempwood.com" },
  { tag: "Will", name: "Will Thomsen", email: "will@fantasticvoyage.tv" },
  { tag: "Shourya", name: "Shourya Gupta", email: "shourya@thinkananta.com" },
  { tag: "Amol", name: "Amol Shah", email: "amol@thinkananta.com" },
] as const;
export type Teammate = typeof teammates[number];
export const approvedTeamEmails = teammates.map(person => person.email);

const approvedTeamEmailSet = new Set<string>(approvedTeamEmails);
const adminEmailSet = new Set<string>(["elyse.byiringiro@thinkananta.com"]);

export function primaryEmail(user: AccessUser | null | undefined) {
  return user?.primaryEmailAddress?.emailAddress || user?.emailAddresses?.[0]?.emailAddress || "";
}

export function isAdminEmail(email: string) {
  return adminEmailSet.has(email.trim().toLowerCase());
}

export function hasHempWoodAccess(user: AccessUser | null | undefined) {
  return approvedTeamEmailSet.has(primaryEmail(user).trim().toLowerCase());
}
