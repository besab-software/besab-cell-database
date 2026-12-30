-- Private D1 only. No raw location, measurement time, upload ID or GitHub token.
CREATE TABLE IF NOT EXISTS candidates (
  profile_key TEXT PRIMARY KEY NOT NULL,
  profile_json TEXT NOT NULL CHECK(json_valid(profile_json)),
  sources INTEGER NOT NULL CHECK(sources BETWEEN 1 AND 3)
) WITHOUT ROWID;
