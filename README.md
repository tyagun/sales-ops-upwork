# Upwork → Airtable Loggers

Two Chrome extensions that log Upwork activity to Airtable in one click:

| Extension | Folder | What it logs |
|---|---|---|
| **Upwork Bid Logger** | [`extension/`](extension/) | A proposal you sent → **Bids** table |
| **Upwork Invite Logger** | [`invite-extension/`](invite-extension/) | A job invitation you accepted → **Invitations** table |

Each extension reads the Upwork job page you already have open and fills in a form for you. You check it and click **Send to Airtable**.

> **Who this is for:** team members who have access to the "Upwork Profile Ops" Airtable base. Both extensions only work with that base. Without access to it, they can't read or save anything. The code is public, but the data is not: every request needs your own Airtable token.

## Install

You only do this once per extension. It takes about 5 minutes.

### 1. Download
1. On this repository's GitHub page, click the green **Code** button, then **Download ZIP**.
2. Unzip it somewhere permanent, for example `Documents/upwork-loggers`.
   Don't delete or move this folder later. Chrome loads the extensions from it.

### 2. Load into Chrome
1. Open `chrome://extensions` in the address bar.
2. Turn on **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** and select the `extension` folder (Bid Logger).
   Repeat for the `invite-extension` folder if you also log invitations.
4. Click the puzzle-piece icon in the Chrome toolbar and **pin** the extensions so they're always visible.

Works in Chrome and other Chromium browsers (Edge, Brave, Arc).

### 3. Create your Airtable token
Each person uses their own token. Don't share tokens. One token works for both extensions.

1. Go to <https://airtable.com/create/tokens> and click **Create token**.
2. Name it, e.g. `Upwork Loggers`.
3. Under **Scopes**, add:
   - `data.records:read`
   - `data.records:write`
4. Under **Access**, add the **Upwork Profile Ops** base.
5. Click **Create token** and copy it (it starts with `pat…`). Airtable shows it only once, so keep it in your password manager.

### 4. Connect the extensions
Each extension keeps its own settings, so do this in both.

- **Bid Logger:** click its icon → **Settings**. Enter **your name** (saved as "Reported by" on every bid), paste the **token**, click **Save**.
- **Invite Logger:** click its icon → **Settings**. Paste the **token**, click **Save**.

## Daily use

### Logging a bid
1. Send the proposal on Upwork as usual.
2. Open the **job page** again. The "Your agency has already submitted proposals for …" notice must be visible.
3. Click the **Bid Logger** icon. The form fills itself in.
4. Type **Our rate** (hourly job) or **Our bid** (fixed-price job), and **Boost connects** if you boosted. The job page doesn't show these, so take them from your proposal. Leave them empty if you don't know them.
5. Check the fields, add a comment if you like, and click **Send to Airtable**.

If the proposal is already in Airtable, the extension doesn't create a duplicate. The button changes to **Fill empty fields in Airtable**: it fills only the fields that are still empty in that record and lists what it filled. Anything already in Airtable, including values typed there by hand, stays as it is. Use this to add budget and client data to bids logged before version 1.1: open the job page, pick the proposal, click the button.

### Logging an invitation
1. Accept the invitation on Upwork.
2. Open the invitation's **job page**.
3. Click the **Invite Logger** icon. The form fills itself in.
4. Tick the profile(s) the invitation was for, check the fields, add a comment (why you passed, budget gap, etc.) and click **Send to Airtable**.

"Received at" and "Accepted at" are in Kyiv time, matching how the Airtable base shows dates. If the job is already logged as an invitation, the extension warns you and links to it.

## What gets filled

### Bid Logger
| Field | Source |
|---|---|
| Job title, Job link | Job page |
| Proposal link, Profile | The "already submitted proposals for **Name**" notice. The name is matched to a Profiles record (e.g. "John Smith" → "John S."). If no match is found, pick the profile once and the extension remembers it. |
| Connects | "Send a proposal for: N Connects" (the job's cost, not including boosts) |
| Budget type, Hourly min/max or Fixed price | Job page. A post with one hourly rate fills Hourly min only. Left empty when the client gave no rate or budget. |
| Our rate, Our bid, Boost connects | Typed by you (not on the job page). Our rate is for hourly jobs, Our bid for fixed-price jobs. Empty Boost connects = organic bid. |
| Experience level | Job page (Entry level / Intermediate / Expert) |
| Country | "About the client". Always a full name ("United States"), never a code. |
| Total spent | "About the client" ($12K = 12000). 0 for a client with no hires. |
| Skills | The job's skill badges |
| Category | Upwork occupation from the page (e.g. "Full Stack Development") |
| Jobs posted, Hires, Hire rate | "About the client" sidebar. Left empty when the page doesn't show them. |
| Member since, Payment verified, Phone verified | "About the client" sidebar |
| Job description | The full job description text |
| Date sent | Today (editable) |
| Reported by | Your name from Settings |

### Invite Logger
| Field | Source |
|---|---|
| Job title, Job link, Category, Skills, Job description | Job page |
| Budget type, Hourly min/max or Fixed price | Job page |
| Experience level, Project length | Job page |
| Country, Client rating, Total spent, Member since | "About the client" sidebar. Country is always a full name, Total spent is 0 for a client with no hires. |
| Jobs posted, Hires, Hire rate, Payment/Phone verified | "About the client" sidebar |
| Profiles | Pre-ticked when the page names one, otherwise pick by hand |
| Received at, Accepted at | Accepted at = now; both editable |

## Privacy & security
- **Read-only on Upwork.** The extensions run only when you click them. They read the job page that's already open and send no requests to Upwork.
- **Only talk to Airtable.** All network traffic goes to `api.airtable.com`. There are no analytics or third-party servers.
- **No secrets in this repository.** The code contains only Airtable base, table and field IDs. They identify where to write, but they grant no access on their own. Access always requires a personal token with permission on the base.
- **Your token stays in your browser.** It's saved in Chrome's local extension storage on your computer and is sent only to Airtable. To revoke access at any time, delete the token at <https://airtable.com/create/tokens>.
- **Permissions:** `activeTab` + `scripting` read the current Upwork tab when you click the icon. `storage` saves your settings.

## Updating
1. Download the new ZIP and replace the contents of your folder with it.
2. On `chrome://extensions`, click the reload icon on each extension's card.

Your settings are kept.

## Troubleshooting
| Message | Fix |
|---|---|
| "Add your Airtable token…" | Open **Settings** and fill in the fields. |
| "Open an Upwork job page…" | Use it on a job page (`upwork.com/jobs/…`), not on search results or the proposal page. |
| "No submitted proposal found…" (Bid Logger) | Refresh the job page after sending the proposal, or paste the proposal link manually. |
| `Airtable 401` / `403` | The token is wrong, expired, or missing a scope or base access. Repeat step 3. |
| Profile not matched (Bid Logger) | Pick it from the list once. Use **Settings → Reset remembered profile matches** if you picked the wrong one. |
| "Not saved, column missing in Airtable: …" | A client column was removed from the base. The rest of the record was saved. |
| Fields are empty after Upwork changes its site | Report it to the maintainer. The page parser may need an update. |
