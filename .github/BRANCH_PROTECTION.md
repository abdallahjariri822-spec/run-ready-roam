# Branch protection for `main`

GitHub branch protection rules can't be set from a workflow file — enable them
once in **Settings → Branches → Add rule** (or via `gh api`) for `main`:

- ✅ Require a pull request before merging
  - Require **1** approving review
  - Dismiss stale approvals on new commits
  - Require review from Code Owners (optional)
- ✅ Require status checks to pass before merging
  - `PR Guards / Prebuild checks, build, and security audit`
  - `CodeQL`
  - `SBOM & License scan`
  - `PR Preview Deploy / Build and deploy PR preview` (once Cloudflare secrets are added)
- ✅ Require branches to be up to date before merging
- ✅ Require conversation resolution before merging
- ✅ Require signed commits (recommended)
- ✅ Include administrators
- ✅ Restrict who can push to matching branches (optional)
- ✅ **Allow auto-merge** (Settings → General) so Dependabot auto-merge works

## Quick setup via `gh` CLI

```bash
gh api -X PUT "repos/$OWNER/$REPO/branches/main/protection" \
  -H "Accept: application/vnd.github+json" \
  -f required_status_checks.strict=true \
  -F "required_status_checks.contexts[]=PR Guards / Prebuild checks, build, and security audit" \
  -F "required_status_checks.contexts[]=CodeQL" \
  -f enforce_admins=true \
  -F required_pull_request_reviews.required_approving_review_count=1 \
  -F required_pull_request_reviews.dismiss_stale_reviews=true \
  -F required_conversation_resolution=true \
  -f restrictions=
```

## Preview deploy secrets

Add these repo secrets to enable per-PR preview URLs (Settings → Secrets → Actions):

- `CLOUDFLARE_API_TOKEN` — Pages:Edit scope
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_PAGES_PROJECT` — existing Pages project name
