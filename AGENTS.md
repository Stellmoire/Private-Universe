# Private Universe development contract

- This repository is public and independent. Never commit actual story content, photos, audio, real account IDs, runtime configuration or secrets. Use neutral generated fixtures only.
- Each change has an owner issue, bounded branch/PR, worklog and explicit acceptance evidence. Do not equate merge with live acceptance.
- Use GitHub-hosted CI, pinned actions and dependency lockfiles. Do not use self-hosted runners, production secrets, privileged fork workflows, or checkout of private repositories in public CI.
- Server authorization and media ACL are mandatory. Never trust client roles or fictional phone identity. No runtime credential in browser code.
- Changes to existing bots, real hosting, readers' access and deployments are separate operational changes; no production mutation from CI.
