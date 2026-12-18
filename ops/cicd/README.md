# SCMU verified releases

## Design

Push/merge main -> isolated application tests + Windows launcher contract -> SHA-tagged Docker images + source archive -> immutable GitHub artifact -> production environment human approval -> outbound-only server poller -> backup/restore validation -> scoped cutover -> health verification/rollback -> GitHub Deployment status.

No public SSH/webhook is needed. Server only opens HTTPS connections to GitHub; production secrets never enter Actions. GitHub-hosted runners never execute on the production host. Do not install a general-purpose self-hosted runner on this server.

`approve-production` signals approval only, NOT actual deployment completion. The **production Deployment** status is authoritative for server outcome. Poller checks successful exact workflow/current main SHA, explicit production environment approval and artifact digest; no approval means no deployment even if the environment is accidentally unprotected. Older successful commits cannot supersede current main.

## Safety boundaries

- Only SCMU `scmu-production` frontend/backend may stop or restart. DB/uploads volumes stay intact; no seed/reset.
- Changes to `backend/prisma` block automatic deployment. Reviewed Dockerfile, runtime command/user/entrypoint and Compose startup guards also apply. Pre/post schema fingerprints detect schema drift. These bounded checks do not prove arbitrary approved application code cannot write data; live database contents are not compared. Schema changes require separate review and authorization; application rollback does not restore schema.
- Source manifest, private configuration hashes and unrelated container IDs must match before/after.
- Backups contain private data: directories0700/files0600. Retain prior image tags.
- Any failed cutover must roll back application files/images; no database migration is performed. Never assume image rollback reverses schema changes.
- Failed or interrupted run markers prevent blind repeated deployments. Investigate private deployment log and current production state before explicitly retrying.
- Trusted deployed poller/executor are installed from reviewed code, not executed from downloaded artifacts. Updates to deployment logic require manual review/reinstallation.
- GitHub Actions artifact retention:7days. Server backups/release archives need disk monitoring and an explicit retention policy; this implementation never deletes data backups automatically.

## Server installation

Install reviewed `poller.py` and `deployer.py` into dedicated `/home/niko/.local/share/scmu-cicd/` (not production source). A mode0600 config file contains only paths:

```json
{
  "token_file": "/home/niko/.local/share/scmu-cicd/private/github-token",
  "state_dir": "/home/niko/.local/share/scmu-cicd/state",
  "production": "/data/projects/scmu-manage",
  "backup_root": "/data/backups/scmu-manage",
  "python": "/usr/bin/python3",
  "approval_environment_id": 31255761811
}
```

Prefer a fine-grained repository-only GitHub credential with Actions read, Contents read, and Deployments read/write. Environment administration is only needed during setup, not at runtime. Never paste token values into issues, workflow files or chat. Runtime credentials require rotation/expiry monitoring.

Cron every minute runs `poller.py --config <private-config> --apply`; cron is installed only after reviewing and testing executor. Poller lock prevents overlap. To pause remove only the SCMU-specific cron entry; do not alter other jobs.

Initial environment must require a reviewer and restrict deployments to main. On this single-maintainer repository reviewer may approve their own push, but cannot skip required approval. Branch protection + PR checks are recommended separately; no setting change should silently lock out the owner.

## Verification

```sh
python3 -m unittest discover -s ops/cicd -p 'test_*.py'
actionlint .github/workflows/scmu-release.yml
python3 ops/cicd/poller.py --config <config>    # read-only eligibility check
python3 ops/cicd/deployer.py --artifact <dir> --production <target> --backup-root <backups> # plan only
```

First real release is not complete until GitHub checks, approval, server backup restore, actual cutover, read-only authenticated API and desktop/mobile page verification all pass. Record exact commit and production manifest. Workflow success alone is not deployment success.
