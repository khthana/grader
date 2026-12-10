# GitHub organization + App setup (ADR 0018, #209, #210)

One-off setup for a course whose Project Milestones come from GitHub, then the
invitation step each term. The course organization used in 2569 is
**`Cyber-OOP-69`** (`https://github.com/Cyber-OOP-69`); substitute your own.

GitHub renames its settings pages from time to time — the names below are the
ones seen in December 2026.

## 1. The organization

1. Signed in as the instructor: <https://github.com/account/organizations/new> → **Create a free organization**; it belongs to *My personal account*. Skip inviting members.
2. Organization → **Settings → Member privileges**, saving each section:
   - **Base permissions: No permission** — a member sees only the repositories they own or were added to.
   - **Repository creation:** Private only (Public unticked) — Teams create their repository in the organization.
   - **Repository forking:** *Allow forking of private repositories* unticked — no copying another Team's work.
   - Recommended: members may not change repository visibility, and may not delete or transfer repositories.

## 2. The GitHub App

Organization → **Settings → Developer settings → GitHub Apps → New GitHub App** (`github.com/organizations/<org>/settings/apps`). An App made here belongs to the organization, so the owner's own Developer settings show "No GitHub Apps" — edit it from this page:

| Field | Value |
|---|---|
| GitHub App name | e.g. `Cyber-OOP-69` — short, the course's name (unique on GitHub, up to 34 characters; Students see it when they authorize). Renaming later is safe: the platform uses the Client ID and App ID, not the name |
| Homepage URL | any page about the course |
| **Redirect URI** (callback) | `{NEXTAUTH_URL}/api/github/callback` — one per place the platform runs, e.g. the VPS `https://…/api/github/callback`, `http://localhost:3000/…` (`npm run dev`), `http://localhost:3300/…` (local Compose). Exact match, no trailing `/` |
| Allow wildcard matching | **off** |
| Request user authorization during installation · Device Flow | off |
| Setup URL | empty |
| Webhook → Active | **off** |
| Repository permissions | **Contents: Read-only** and **Metadata: Read-only** — nothing else |
| Organization / Account permissions | none — never **Members** (ADR 0018: invitations are sent by the instructor's own `gh`, below) |
| Where can it be installed | **Only on this account** |

Then, on the App's settings page:

- **App ID** and **Client ID** are shown under *About* — not secret.
- **Credentials → New secret** gives the **client secret**, shown once.
- **Credentials → Key pairs → New key** gives the **private key** (PEM) — only needed from #212 on (reading Team repositories). Put it in `.env` / `.env.local` as one line, each newline written `\n`; keep the `.pem` file in `local/` or delete it.
- **Install App → Install** on the organization (all repositories) — the App reads Team repositories only through this installation (#212 on); linking accounts works without it.

## 3. Where the values go

`.env.local` (host `npm run dev`) and `.env` (Docker Compose, on the VPS) — both gitignored:

```
GITHUB_CLIENT_ID=        # App → About → Client ID
GITHUB_CLIENT_SECRET=    # App → Credentials → New secret
GITHUB_APP_ID=           # App → About → App ID          (#212 on)
GITHUB_APP_PRIVATE_KEY=  # App → Credentials → Key pairs (#212 on)
GITHUB_ORG=              # the organization's name       (#212 on)
```

Unset `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` = GitHub Link is off. After editing `.env` on the VPS, `docker compose up -d` recreates `app` with the new values. `NEXTAUTH_URL` must match one Redirect URI exactly.

Students link their account at **โปรไฟล์ → การ์ด "บัญชี GitHub" → ผูกบัญชี GitHub** (the card shows for users with the Student role once the client id + secret are set).

## 4. Inviting Students into the organization

The platform cannot invite anyone (its App has no Members permission); the instructor does it from their own machine with the [GitHub CLI](https://cli.github.com/):

1. Once: `gh auth login -s admin:org`, signed in as an **owner** of the organization (already signed in: `gh auth refresh -s admin:org`).
2. Course → **รายชื่อนักศึกษา** → **รายชื่อ GitHub** downloads `github-usernames-<code>-<year>-<semester>.txt` — the linked usernames of the course's enrolled Students, one per line (staff only; the button shows when the Lab feature is on).
3. In a clone of this repository: `npx tsx scripts/github-invite.ts Cyber-OOP-69 github-usernames-….txt --dry-run` shows who would be invited; without `--dry-run` it invites them.

The script skips current members and pending invitations (case-insensitive), so it is safe to run again whenever more Students have linked. It reports each failure with GitHub's reason and exits non-zero. GitHub limits how many invitations an organization may send per day (lower for new, free organizations); when that limit is hit the script stops — run it again the next day. A Student who renamed their GitHub account after linking fails with GitHub's *Not Found* — they sign in to the platform's profile page again with the same account (the stored username is refreshed), then download the list again. Students accept the invitation from their GitHub email or <https://github.com/Cyber-OOP-69>.
