// Invite a course's linked GitHub usernames into its organization (#210, ADR 0018).
// Runs on the instructor's own machine through the GitHub CLI, signed in as an
// owner of the organization — the platform's GitHub App never gets Members: Write.
//
//   gh auth login -s admin:org         (once, as an owner of the organization;
//                                       already signed in: gh auth refresh -s admin:org)
//   npx tsx scripts/github-invite.ts <organization> <usernames.txt> [--dry-run]
//
// <usernames.txt> is the file from the Roster's "รายชื่อ GitHub" button. Current
// members and pending invitations are skipped, so the script can be run again —
// e.g. the next day, when GitHub's daily invitation limit stopped a run.
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { parseUsernameList, planInvites } from "../src/lib/github/invite-plan"

class GhError extends Error {}

function gh(args: string[]): string {
  const r = spawnSync("gh", args, { encoding: "utf8" })
  if (r.error) throw new GhError(`cannot run gh — is the GitHub CLI installed? (${r.error.message})`)
  if (r.status !== 0) throw new GhError((r.stderr || r.stdout).trim() || `gh exited with ${r.status}`)
  return r.stdout
}

const lines = (out: string) => out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

function main(): number {
  const args = process.argv.slice(2)
  const dryRun = args.includes("--dry-run")
  const [org, file] = args.filter((a) => a !== "--dry-run")
  if (!org || !file) {
    console.error("usage: npx tsx scripts/github-invite.ts <organization> <usernames.txt> [--dry-run]")
    return 2
  }

  if (!/^[A-Za-z0-9-]+$/.test(org)) {
    console.error(`not an organization name: ${org}`)
    return 2
  }
  const wanted = parseUsernameList(readFileSync(file, "utf8"))
  gh(["auth", "status"])
  const members = lines(gh(["api", "--paginate", `orgs/${org}/members`, "--jq", ".[].login"]))
  const pending = lines(gh(["api", "--paginate", `orgs/${org}/invitations`, "--jq", ".[] | .login // empty"]))
  const plan = planInvites(wanted, members, pending)

  console.log(`${wanted.length} in the file · ${plan.members.length} already members · ${plan.pending.length} already invited · ${plan.invite.length} to invite`)
  for (const name of plan.invalid) console.log(`  ✗ ${name}: not a GitHub username — skipped`)
  if (dryRun) {
    for (const name of plan.invite) console.log(`  would invite ${name}`)
    return plan.invalid.length > 0 ? 1 : 0
  }

  const failed: string[] = []
  for (const [i, name] of plan.invite.entries()) {
    try {
      const id = gh(["api", `users/${name}`, "--jq", ".id"]).trim()
      gh(["api", "-X", "POST", `orgs/${org}/invitations`, "-F", `invitee_id=${id}`, "-f", "role=direct_member"])
      console.log(`  ✓ ${name}: invited`)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      console.log(`  ✗ ${name}: ${reason}`)
      failed.push(name)
      // GitHub caps invitations per day; the rest would fail the same way.
      if (/invit/i.test(reason) && /limit/i.test(reason)) {
        const rest = plan.invite.slice(i + 1)
        if (rest.length > 0) console.log(`  … stopped: ${rest.length} not tried — run the script again later`)
        failed.push(...rest)
        break
      }
    }
  }

  const problems = failed.length + plan.invalid.length
  console.log(problems === 0 ? "Done — no failures." : `Done — ${problems} not invited (see ✗ above).`)
  return problems === 0 ? 0 : 1
}

try {
  process.exitCode = main()
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
}
