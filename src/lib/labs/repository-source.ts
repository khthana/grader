// What the lab-worker checks for a Lab Submission (#215): an upload's stored
// files, or a GitHub send's repository downloaded at the commit recorded when
// it was sent — never the tag, so moving the tag later changes nothing and a
// re-check sees the same code. GitHub out of reach throws a GitHubError (the
// queue retries the run); a repository that can't be read safely throws a
// plain error (the submission notes why). Its commits are counted per member
// (#216) by the account GitHub ties to each, against their GitHub Link.
import type { Queryable } from "@/lib/db"
import { getGitHub } from "@/lib/github/client"
import { listGitHubLinks } from "@/lib/github/links"
import { tallyCommits, type CommitTally } from "./commits"
import { REPO_MAX_MB, type LabPack } from "./pack"
import type { SubmissionToCheck } from "./submissions"
import { readRepositoryTarball } from "./tarball"

export async function filesToCheck(submission: SubmissionToCheck, pack: LabPack): Promise<Record<string, Uint8Array>> {
  if (!submission.commit) return submission.files
  const { owner, name, sha } = submission.commit
  const maxBytes = (pack.github?.repoMaxMb ?? REPO_MAX_MB) * 1024 * 1024
  // The .tar.gz is smaller than what it unpacks to: the same cap bounds the download.
  const gz = await getGitHub().downloadTarball(owner, name, sha, maxBytes)
  if (!gz) throw new Error(`ไม่พบ commit ${sha.slice(0, 7)} ใน ${owner}/${name} แล้ว`)
  return readRepositoryTarball(gz, maxBytes)
}

/** A GitHub send's commits up to the sent one, per member (#216); undefined for an upload. */
export async function commitsToCount(db: Queryable, submission: SubmissionToCheck): Promise<CommitTally | undefined> {
  if (!submission.commit) return undefined
  const { owner, name, sha } = submission.commit
  const links = await listGitHubLinks(db, submission.members)
  const authors = await getGitHub().listCommitAuthors(owner, name, sha)
  return tallyCommits(
    authors,
    submission.members.map((userId) => ({ userId, githubId: links.get(userId)?.githubId ?? null }))
  )
}
