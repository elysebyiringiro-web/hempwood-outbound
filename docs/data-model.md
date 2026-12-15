# Production data model

The persistent release should use these core entities:

- `people`
- `projects`
- `person_projects`
- `campaigns`
- `campaign_steps`
- `enrollments`
- `tasks`
- `activities`
- `mql_handovers`
- `weekly_targets`
- `audit_log`

The `person_projects` association stores the verified relationship type. An enrollment belongs to a person, not a project, and can reference multiple projects. A lifecycle transition to MQL stops the enrollment and creates one sales handover containing the person summary, related projects, and activity history.

## Team notes in the shared workspace

Each manual note has one key, `notes/<contact>/<uuid>`. The earlier shared field, `notes/<contact>`, remains readable and editable as one entry. The contact log and CRM activity report derive each entry from the same workspace journal. The first nonempty revision supplies the author and date. For imported notes these identify the import. Edits keep the original entry, and a blank value hides it until restored.

Activity-specific comments remain attached to their task or manual activity. Standalone notes never change sequence progress, the last touchpoint, completed activity counts or project reach. Use the **Completed activities** source for a report without standalone notes.

## Team digest

A saved team or activity note containing an approved @tag appears under **Team digest → For me** for its recipient. Each author reviews a separate outgoing digest per teammate. Only the current visible version is eligible. Imports, deleted notes and self-mentions are excluded. Editing a tagged note creates a new revision for review. Email links require normal CRM sign-in.

The default email workflow prepares one Gmail draft or copies the message. The sender confirms sending manually. Opening a draft does not change the shared status. With a verified Resend sender, configure server-only RESEND_API_KEY and DIGEST_FROM_EMAIL in Vercel and redeploy to enable **Send one email** after review.

The server checks the signed-in author, recipient and exact reviewed revisions. It reserves those revisions before a direct send and records the result in the workspace journal under digest/<tag>/<revision>/<note key>. Provider acceptance does not confirm inbox delivery. If delivery is uncertain, check the Resend logs before taking further action. Digest receipts never count as outreach.
