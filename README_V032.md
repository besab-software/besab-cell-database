# BESAB private candidate intake V0.3.2 TEST
The published GitHub main branch is not changed. The Worker has no publication code or GitHub token dependency. The old /upload route is disabled. /v2/intake starts paused. No daily user or product quota.

## Cloudflare one-time setup
1. Create a private D1 database named besab-cell-candidates (Free plan). Run schema.sql in its SQL console.
2. On the besab-cell-database Worker add D1 binding CANDIDATES to this database. For reproducible future Git builds, add the database ID to wrangler.jsonc under d1_databases (see wrangler.example.toml for syntax). The identifier is a resource ID, not a password. Do not copy any account API token into repo.
3. Confirm GET / reports configured:true, intake:paused, publication:disabled. Keep paused until the device test and privacy policy/retention are agreed.
4. To run a private test, set runtime variable INTAKE_MODE to open (and ensure the Git configuration matches before later deployments). To stop intake immediately, set paused again. No user password is necessary.
5. Check D1 candidates using SELECT profile_key, profile_json, sources FROM candidates LIMIT 100; sources 1=BESAB, 2=NetMonster, 3=both. Review manually; do not publish NetMonster imports without verified rights. Public release workflow is intentionally not implemented in the intake.
6. This minimal test stores no upload-ID association, timestamps, or IP in D1. ID only used by the rate limiter, therefore candidate rows cannot be deleted by installation ID. For test cleanup, clear all candidates after export/review as appropriate. Define retention and review privacy notice before opening to public users. Do not enable request-body logging. No raw GPS or user metadata.
7. Monitor Workers and D1 Row Metrics; 100k writes/day Free includes indexes and maintenance, not 100k profiles. Provider errors are handled with retries. Keep free plan unless operator approves change.

Protocol: 50 profiles per request; 64 KiB body; temporary per-ID rate limiter (approximate per Cloudflare location, not a daily quota). ID is not authentication. Abuse can exhaust shared free quota; stop intake if needed. No automatic publication. Partial item statuses and targeted profile upsert; duplicates return 200. Tests use actual Node SQLite, not live D1. Node 24+ run node test.mjs.
