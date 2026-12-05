# 18. GitHub access: a read-only GitHub App on the Course's organization; staff invite Students from their own machine

Date: 2026-12-05

## Status

Accepted

## Context

A **Project Milestone** is sent by a **Team** from its GitHub repository. The platform
has to read that repository at a tag (the code at a fixed commit, and the commit list
with each commit's GitHub account). The repository holds course work, so it is private.

The platform runs on one VPS whose secrets sit in `.env`, next to `RUNNER_TOKEN`. The
repo `khthana/grader` is public. Whatever GitHub credential the VPS holds is what an
attacker gets if the VPS leaks.

We also need Students' GitHub accounts: to invite them into the organization, to check
that every member can reach the Team's repository, and to count each Student's own
commits. A username a Student types could be someone else's.

Options considered:

- **A personal access token of the Instructor.** Easiest. But a classic token reaches every
  repository the Instructor can reach (their own private work and this platform's repo
  included), and a fine-grained token cannot read repositories the Instructor does not own.
- **A GitHub App with Members: Write**, so the platform could invite Students into the
  organization itself when they link their account. Fewer manual steps, but the VPS
  would then hold a credential that can change the organization's membership.
- **A GitHub App with read-only rights**, with the invitations done by staff.

## Decision

1. **Each Course's work lives in one GitHub organization** created for it, with base
   permissions "No permission", only private repositories allowed, and forking of private
   repositories off — so one Team cannot see another's code.
2. **The platform reads through a GitHub App installed on that organization with
   Contents: Read and Metadata: Read only.** Its private key and its OAuth client secret
   are server-side secrets in `.env`; they never reach the browser or a check container.
   Every use takes a short-lived installation token.
3. **A Student proves their account by signing in with GitHub through the same App**
   (the **GitHub Link**). The platform keeps the account's fixed number and its username.
   The OAuth token is used once to read them and then dropped — it is never stored.
4. **Staff invite Students into the organization themselves**, with a one-off script run
   on their own machine through `gh` (signed in as the Instructor). It reads the linked
   usernames that staff download from the platform, skips people already in the
   organization, and reports each invitation that failed. No credential that can change
   the organization is ever stored on the VPS.

## Consequences

- A leaked VPS secret exposes read access to Students' project repositories, and nothing
  else; revoking the App's installation cuts it off at once.
- Inviting is a manual step each time more Students link their accounts. The script can be
  run again safely.
- Students must link their GitHub account before they can be invited, so linking has to
  work in week 1, before the first Milestone (week 3).
- A commit GitHub cannot tie to an account (its author email is not on any account)
  counts for no one; the result page tells the Student how to fix it.
