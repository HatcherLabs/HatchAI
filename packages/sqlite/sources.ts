// The backup drill also checks profiles that have never run a mobile host.
export const sourceSchema =
  "CREATE TABLE IF NOT EXISTS mobile_sources(id TEXT PRIMARY KEY, enabled INTEGER DEFAULT 0, refusals INTEGER DEFAULT 0);";
