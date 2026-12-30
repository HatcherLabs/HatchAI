import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { fingerprint } from "../core/index.ts";

const secret = () => randomBytes(32).toString("base64url");
const day = 86400000;
type Device = {
  id: string;
  label: string;
  expires: number;
  notifications: number;
};

// The local operator and the service share a registry separate from the journal.
// No remote operation can issue invitations or enumerate other devices.
export class Registry {
  private db: DatabaseSync;
  private now: () => number;
  constructor(path: string, now = Date.now) {
    this.now = now;
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000;
   PRAGMA foreign_keys=ON;
   CREATE TABLE IF NOT EXISTS invitation(slot INTEGER PRIMARY KEY CHECK(slot=1), digest TEXT NOT NULL, label TEXT NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, label TEXT NOT NULL, expires INTEGER NOT NULL, cookie TEXT UNIQUE, alerts TEXT UNIQUE);
   CREATE TABLE IF NOT EXISTS muted_default(device TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE);
   CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY, device TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS device_sessions ON sessions(device);`);
  }
  private atomic<T>(fn: () => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  invite(label: string) {
    if (!label?.trim() || label.length > 64 || /[\x00-\x1f\x7f]/.test(label))
      throw Error("Supply a device name (1–64 characters)");
    const code = randomBytes(8).toString("hex");
    this.db
      .prepare("INSERT OR REPLACE INTO invitation VALUES(1,?,?,?,0)")
      .run(fingerprint(code), label.trim(), this.now() + 300000);
    return code;
  }
  private issue(id: string, origin: string) {
    const session = secret();
    this.db.prepare("DELETE FROM sessions WHERE expires<=?").run(this.now());
    this.db
      .prepare("INSERT INTO sessions VALUES(?,?,?)")
      .run(fingerprint([origin, "session", session]), id, this.now() + day);
    return session;
  }
  pair(origin: string, code: unknown, remember: boolean) {
    return this.atomic(() => {
      const row = this.db
        .prepare(
          "UPDATE invitation SET attempts=attempts+1 WHERE slot=1 AND expires>? AND attempts<8 RETURNING digest,label",
        )
        .get(this.now());
      if (!row || typeof code !== "string" || row.digest !== fingerprint(code))
        return;
      this.db.exec("DELETE FROM invitation");
      this.db.prepare("DELETE FROM devices WHERE expires<=?").run(this.now());
      const id = randomBytes(8).toString("hex");
      const cookie = remember && origin.startsWith("https://") ? secret() : "";
      this.db
        .prepare("INSERT INTO devices VALUES(?,?,?,?,NULL)")
        .run(
          id,
          row.label,
          this.now() + day * (cookie ? 30 : 1),
          cookie ? fingerprint([origin, "cookie", cookie]) : null,
        );
      return { session: this.issue(id, origin), cookie };
    });
  }
  resume(origin: string, cookie?: string) {
    if (!cookie || !origin.startsWith("https://")) return;
    return this.atomic(() => {
      const row = this.db
        .prepare("SELECT id FROM devices WHERE cookie=? AND expires>?")
        .get(fingerprint([origin, "cookie", cookie]), this.now());
      if (row) return this.issue(String(row.id), origin);
    });
  }
  identify(origin: string, authorization?: string) {
    if (!authorization?.startsWith("Bearer ")) return;
    const now = this.now();
    return this.db
      .prepare(
        `SELECT d.id,d.label,d.expires,d.alerts IS NOT NULL AS notifications
    FROM sessions s JOIN devices d ON s.device=d.id WHERE s.digest=? AND s.expires>? AND d.expires>?`,
      )
      .get(
        fingerprint([origin, "session", authorization.slice(7)]),
        now,
        now,
      ) as Device | undefined;
  }
  // One count-only Android channel per device. Existing devices retain
  // default alerts. A new channel requested by a child starts default-muted.
  defaultAlerts(id: string) {
    return !!this.db
      .prepare(
        "SELECT 1 FROM devices WHERE id=? AND alerts IS NOT NULL AND NOT EXISTS(SELECT 1 FROM muted_default WHERE device=devices.id)",
      )
      .get(id);
  }
  delivery(
    origin: string,
    id: string,
    enable: boolean,
    child: boolean,
    hasSubscriptions: boolean,
  ) {
    return this.atomic(() => {
      const root = child ? this.defaultAlerts(id) : enable;
      const active = root || hasSubscriptions;
      let key = "";
      if (enable || !active) key = this.notifications(origin, id, enable);
      if (root || !active)
        this.db.prepare("DELETE FROM muted_default WHERE device=?").run(id);
      else
        this.db
          .prepare("INSERT OR IGNORE INTO muted_default VALUES(?)")
          .run(id);
      return { key, active };
    });
  }
  notifications(origin: string, id: string, enable: boolean) {
    const key = enable ? secret() : "";
    if (
      !this.db
        .prepare("UPDATE devices SET alerts=? WHERE id=? AND expires>?")
        .run(key ? fingerprint([origin, "alerts", key]) : null, id, this.now())
        .changes
    )
      throw Error("Device expired");
    return key;
  }
  alertDevice(origin: string, token: string) {
    return this.db
      .prepare("SELECT id FROM devices WHERE alerts=? AND expires>?")
      .get(fingerprint([origin, "alerts", token]), this.now())?.id as
      string | undefined;
  }
  list() {
    return this.db
      .prepare(
        "SELECT id,label,expires,alerts IS NOT NULL AS notifications FROM devices WHERE expires>? ORDER BY rowid",
      )
      .all(this.now()) as Device[];
  }
  revoke(id: string) {
    return !!this.db.prepare("DELETE FROM devices WHERE id=?").run(id).changes;
  }
  active(id: string) {
    return !!this.db
      .prepare("SELECT 1 FROM devices WHERE id=? AND expires>?")
      .get(id, this.now());
  }
  close() {
    this.db.close();
  }
}
