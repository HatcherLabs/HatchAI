import { randomUUID } from "node:crypto";
import { fingerprint } from "../core/index.ts";
import { project, preferences } from "../memory/index.ts";
import {
  converse,
  modelName,
  type Model,
  type Message,
  type Options,
  type ChatEvent,
} from "../conversation/index.ts";
import type { Journal } from "./index.ts";

export const chatSchema = `
 CREATE TABLE IF NOT EXISTS chat_threads(
  id TEXT PRIMARY KEY,repo TEXT,endpoint TEXT NOT NULL,created TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS chat_turns(
  id TEXT PRIMARY KEY,thread TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  model TEXT NOT NULL,prompt TEXT NOT NULL,answer TEXT,status TEXT NOT NULL,
  created TEXT NOT NULL,usage TEXT,tools TEXT);
 CREATE INDEX IF NOT EXISTS chat_history ON chat_turns(thread,status);
 CREATE UNIQUE INDEX IF NOT EXISTS chat_one_active ON chat_turns(thread) WHERE status='running';
 CREATE TABLE IF NOT EXISTS chat_memory(
  turn TEXT REFERENCES chat_turns(id) ON DELETE CASCADE,memory TEXT REFERENCES memories(id),PRIMARY KEY(turn,memory));
 CREATE INDEX IF NOT EXISTS chat_dependency ON chat_memory(memory);
`;

export class Conversations {
  private journal: Journal;
  private clock: () => Date;
  constructor(journal: Journal, clock = () => new Date()) {
    this.journal = journal;
    this.clock = clock;
  }
  private get db() {
    return this.journal.db;
  }
  private thread(id: string) {
    const row = this.db
      .prepare("SELECT * FROM chat_threads WHERE id=?")
      .get(id);
    if (!row) throw Error("Unknown thread");
    return {
      id,
      repo: row.repo === null ? undefined : String(row.repo),
      endpoint: String(row.endpoint),
    };
  }
  create(model: Model, repo?: string) {
    const id = randomUUID();
    if (!model.endpoint) throw Error("Expected model endpoint");
    this.db
      .prepare("INSERT INTO chat_threads VALUES(?,?,?,?)")
      .run(
        id,
        repo === undefined ? null : project(repo),
        fingerprint(model.endpoint),
        this.clock().toISOString(),
      );
    return id;
  }
  list() {
    return this.db
      .prepare(
        `SELECT t.id,t.repo,t.created,count(c.id) AS turns,max(c.created) AS updated,
    max(CASE WHEN c.status='running' THEN c.id END) AS running
    FROM chat_threads t LEFT JOIN chat_turns c ON t.id=c.thread GROUP BY t.id ORDER BY coalesce(max(c.created),t.created) DESC`,
      )
      .all();
  }
  history(id: string) {
    return this.journal.atomic(() => {
      this.thread(id);
      this.journal.memory.expire();
      return this.db
        .prepare("SELECT * FROM chat_turns WHERE thread=? ORDER BY rowid")
        .all(id)
        .map((row) => ({
          ...row,
          id: String(row.id),
          status: String(row.status),
          answer: row.answer,
          usage: JSON.parse(String(row.usage)),
          tools: JSON.parse(String(row.tools)),
        }));
    });
  }
  cancel(thread: string, turn: string) {
    if (
      !this.db
        .prepare(
          "UPDATE chat_turns SET status='cancelled' WHERE thread=? AND id=? AND status='running'",
        )
        .run(thread, turn).changes
    )
      throw Error("No matching active turn");
  }
  delete(id: string) {
    if (!this.db.prepare("DELETE FROM chat_threads WHERE id=?").run(id).changes)
      throw Error("Unknown thread");
  }
  private prepare(id: string, prompt: string, model: Model) {
    return this.journal.atomic(() => {
      const { repo, endpoint } = this.thread(id);
      if (fingerprint(model.endpoint) !== endpoint)
        throw Error("Endpoint changed. Start a new thread.");
      if (
        this.db
          .prepare(
            "SELECT 1 FROM chat_turns WHERE thread=? AND status='running'",
          )
          .get(id)
      )
        throw Error("Thread busy. Check the active turn before cancelling it.");
      const selected = this.journal.memory.replyEntries(repo);
      const prefs = preferences(selected);
      const turn = randomUUID();
      this.db
        .prepare(
          "INSERT INTO chat_turns(id,thread,model,prompt,status,created) VALUES(?,?,?,?,'running',?)",
        )
        .run(
          turn,
          id,
          modelName(model.name),
          prompt,
          this.clock().toISOString(),
        );
      for (const entry of selected)
        this.db
          .prepare("INSERT INTO chat_memory VALUES(?,?)")
          .run(turn, entry.id);
      let remaining = 24000 - prompt.length;
      const messages: Message[] = [];
      const previous = this.db
        .prepare(
          "SELECT id,prompt,answer FROM chat_turns WHERE thread=? AND status='done' ORDER BY rowid DESC LIMIT 20",
        )
        .all(id);
      for (const prior of previous) {
        const user = String(prior.prompt),
          answer = String(prior.answer);
        remaining -= user.length + answer.length;
        if (remaining < 0) break;
        messages.unshift(
          { role: "user", content: user },
          { role: "assistant", content: answer },
        );
        // Carry dependencies forward so forgetting a preference also withdraws replies that quoted it.
        this.db
          .prepare(
            "INSERT OR IGNORE INTO chat_memory SELECT ?,memory FROM chat_memory WHERE turn=?",
          )
          .run(turn, prior.id);
      }
      const system = [
        "You are Hatch, a personal assistant. Answer the user directly. Only use tools provided in this request. Do not claim actions you have not performed.",
        prefs.language === "ro"
          ? "Reply in Romanian."
          : prefs.language === "en"
            ? "Reply in English."
            : "Reply in the user's language.",
        prefs.style === "brief" ? "Keep replies brief." : "",
      ]
        .filter(Boolean)
        .join(" ");
      messages.unshift({ role: "system", content: system });
      messages.push({ role: "user", content: prompt });
      return { messages, turn, repo, preferences: JSON.stringify(prefs) };
    });
  }
  async send(id: string, prompt: string, model: Model, options: Options = {}) {
    if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 12000)
      throw Error("Expected a message of 1–12000 characters");
    const timeout = options.timeoutMs ?? 120000;
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 600000)
      throw Error("Invalid turn timeout");
    options.signal?.throwIfAborted();
    const pending = this.prepare(id, prompt, model);
    const { turn, messages } = pending;
    const cancel = new AbortController();
    const deadline = AbortSignal.timeout(timeout);
    const signal = AbortSignal.any([
      cancel.signal,
      deadline,
      ...(options.signal ? [options.signal] : []),
    ]);
    const active = this.db.prepare(
      "SELECT 1 FROM chat_turns WHERE id=? AND status='running'",
    );
    const emit = (event: ChatEvent) => {
      if (event.type !== "done" && !active.get(turn)) {
        cancel.abort();
        signal.throwIfAborted();
      }
      options.onEvent?.(event);
    };
    const valid = () =>
      JSON.stringify(
        preferences(this.journal.memory.replyEntries(pending.repo)),
      ) === pending.preferences && !!active.get(turn);
    const timer = setInterval(() => {
      try {
        if (!valid()) cancel.abort();
      } catch {
        cancel.abort();
      }
    }, 200);
    try {
      emit({ type: "start", turn, thread: id });
      if (!valid()) throw Error("Turn cancelled or context changed");
      const result = await converse(
        model,
        messages,
        options.tools ?? [],
        signal,
        emit,
        this.clock,
      );
      signal.throwIfAborted();
      const saved = this.journal.atomic(() => {
        if (!valid()) return false;
        return (
          this.db
            .prepare(
              "UPDATE chat_turns SET status='done',answer=?,tools=?,usage=? WHERE id=? AND status='running'",
            )
            .run(
              result.text,
              JSON.stringify(result.tools),
              JSON.stringify(result.usage),
              turn,
            ).changes === 1
        );
      });
      if (!saved) throw Error("Turn cancelled or context changed");
      emit({ type: "done", turn, usage: result.usage });
      return { thread: id, turn, ...result };
    } catch (error) {
      const state = deadline.aborted
        ? "timeout"
        : signal.aborted
          ? "cancelled"
          : "failed";
      this.db
        .prepare(
          "UPDATE chat_turns SET status=? WHERE id=? AND status='running'",
        )
        .run(state, turn);
      if (signal.aborted)
        throw Error(state === "timeout" ? "Turn timed out" : "Turn cancelled");
      throw error;
    } finally {
      clearInterval(timer);
    }
  }
}
