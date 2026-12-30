import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { fingerprint } from "../core/index.ts";

type Access = "alerts" | "owner";
// A single phone per host profile. An alert grant cannot open a chat or authorize an action.
export class Devices {
  private db: DatabaseSync;
  private now: () => number;
  constructor(path: string, now: () => number) {
    this.now = now;
    this.db = new DatabaseSync(path);
    this.db.exec(
      "PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS mobile_grants(kind TEXT PRIMARY KEY,digest TEXT NOT NULL,expires INTEGER NOT NULL)",
    );
  }
  issue(kind: Access, origin: string) {
    const key = randomBytes(32).toString("base64url");
    this.db
      .prepare("INSERT OR REPLACE INTO mobile_grants VALUES(?,?,?)")
      .run(kind, fingerprint([origin, kind, key]), this.now() + 30 * 86400000);
    return key;
  }
  accepts(kind: Access, origin: string, key?: string) {
    return (
      !!key &&
      !!this.db
        .prepare(
          "SELECT 1 FROM mobile_grants WHERE kind=? AND digest=? AND expires>?",
        )
        .get(kind, fingerprint([origin, kind, key]), this.now())
    );
  }
  // This connection observes commits from the engine and briefing connections.
  version() {
    return this.db.prepare("PRAGMA data_version").get()!.data_version;
  }
  enabled() {
    return !!this.db
      .prepare("SELECT 1 FROM mobile_grants WHERE kind='alerts' AND expires>?")
      .get(this.now());
  }
  revoke(alertsOnly = false) {
    this.db.exec(
      alertsOnly
        ? "DELETE FROM mobile_grants WHERE kind='alerts'"
        : "DELETE FROM mobile_grants",
    );
  }
  close() {
    this.db.close();
  }
}
