# A Cross-check is a hint: it never changes a Finding, a decision or the Verdict

A Cross-check reads the open Findings of the Repos in one Project against each other and gives each dependent Finding a verdict: `confirmed`, `mitigated` or `unverified`. We decided that the verdict is only shown beside the Finding, like a Signal (ADR 0011): it never changes a Finding, a decision, the Verdict (ADR 0003) or `--fail-on`, and a person records any decision. A model's "the other side already handles this" must not decide what ships, and a Scan never closes a problem (ADR 0004). A wrong `mitigated` would hide a real bug, so a verdict other than `unverified` must cite a file and a line in the other Repo, and the engine stores one with no citation as `unverified`.

A Cross-check runs on a Runner with every Repo of the Project checked out on the person's computer, so EliseLAB still holds no source. It covers Repos of one Account only: Roles are Account-wide, so a person who can start it can already read each Repo's Findings. A team that cannot share source with another uses separate Accounts, and a Cross-check between them is not offered. A verdict keeps the commit of each Repo it read and shows "out of date" when either Branch gets a newer Scan. A new Cross-check replaces the earlier verdict of each Finding it judges. A Cross-check starts only when a person asks, and it needs the same Plan and spends the same own Claude as a Scan.

## Considered Options

- Let `mitigated` close or downgrade the Finding: rejected, the verdict would decide what ships on a model's word, against ADR 0004 and ADR 0011.
- Scan the Repos of different teams as one merged checkout in the cloud: rejected, no cloud Scans are offered and EliseLAB holds no source.
- Share claims between teams that cannot read each other's Repos: left for a later design, because it needs a claims format and a way to trust another team's word.
- Merge a Finding that has the same cause in two Repos: rejected for now, a `duplicate` decision stays inside one Branch (ADR 0012), and the verdict only notes the other Finding.
