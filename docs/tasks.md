# Autonomous Execution Engine

Hatch executes a bounded plan in the foreground. It saves each verified result in the private SQLite journal and stops at decisions. No daemon, scheduler, public posting or background model loop is enabled. Run `npm run demo:tasks` for a disposable offline example that reopens the database, verifies one file and checks that a second run has no effect.

## What the offline demo shows

Look for these two lines in the output of `npm run demo:tasks`:

~~~text
Checkpoint saved { value: 72 }
Task verified after restart. Three steps, one file, no replay.
~~~

1. **Checkpoint saved.** The demo runs only the first step, six times twelve, saves its result in the journal and closes the database.
2. **Task verified after restart.** The demo opens the same journal again and continues from the second step without repeating the first. It adds three, writes "Pack 75 items." to a file and reads it back. Running the finished task once more changes nothing, which is the "no replay" part.

A normal task stops before it writes a file and waits for your review, as in the steps below. The demo stands in for the owner because it knows its own plan: it approves the action only after checking that the tool, file name and contents are exactly those of the packing note.

Everything happens in a temporary folder that the demo deletes when it ends, so no journal or packing note remains afterwards.

## Start with a local plan

Use one private `--home PATH` throughout. Replace THREAD with the thread ID and TASK with the task ID returned by the preceding command. A local thread never needs an inference endpoint.

~~~sh
npm start -- threads create-local
npm start -- permissions set THREAD 0 calculate create_file
npm start -- tasks create THREAD examples/task.json
npm start -- tasks step TASK
npm start -- tasks run TASK
~~~

[The sample plan](../examples/task.json) multiplies six by twelve, adds three to the result and proposes a packing note. The first command to step saves 72. Running the remaining steps produces 75 and waits for review. The waiting step includes a distinct action ID.

~~~sh
npm start -- tasks show TASK
npm start -- actions show ACTION
~~~

Check the exact contents, operation, destination and expiry. To accept, copy the digest from the reviewed record. To decline, use `actions deny ACTION`.

~~~sh
npm start -- actions approve ACTION DIGEST
npm start -- actions execute ACTION
npm start -- tasks run TASK
~~~

Only the explicit execution command can write. Running the task again checks the receipt and continues from the next step. A file receipt follows exclusive creation, flush and a read through the same file descriptor. The outbox records a local message with `sent: false`. There is no external delivery. See [permissions](tools.md).

## Ask a model to plan

Configure a [model endpoint](chat.md) and create a model-backed thread. You can also use an existing thread on that endpoint.

~~~sh
npm start -- threads create
npm start -- tasks plan THREAD "Multiply 12 by 8 then add 5."
npm start -- tasks show TASK
npm start -- tasks run TASK
~~~

Planning sends the goal, permitted tool schemas and planning instructions once, with a 60-second timeout. It sends no thread history, private notes or tool handles. The provider may charge for the request. Hatch records reported usage on an accepted plan. A refused, interrupted or malformed response creates no task and is never retried automatically. Check the plan for intent and accuracy. Validation checks structure, permissions and arguments, and cannot prove that a model understood your goal.

Plans have a goal of up to 2,000 UTF-16 code units and 1–8 ordered steps. Each step has exactly `tool` and `args`. A string such as `"{{1}}"` uses the first step's numeric output in a calculation. Text or file contents may include earlier numeric or UTC results. References cannot change a destination, operation or tool name. Unknown tools, invalid inputs, forward references and references to write results are rejected. The host checks real values again when executing each step.

## Process a responsibility offline

With a fresh profile, try the [sample contract](../examples/responsibility.json) and issue batch.

~~~sh
npm start -- responsibility create atlas examples/responsibility.json
npm start -- responsibility activate atlas 1
npm start -- tasks issues atlas examples/issues.json
npm start -- tasks run TASK
~~~

This path accepts active offline responsibilities. It filters unrelated projects, non-blockers, ignored issues and stale dated versions, then groups matching titles. A batch that produces no work returns `filtered`. A batch can have at most eight eligible groups. Split larger batches. A repeated normalized batch under the same responsibility revision returns the original task ID, even after cancellation or expiry. Use a new source version or a reviewed contract revision for a new plan. Identical observations still share the normal issue deduplication ledger.

Each draft checkpoint checks the current contract, quiet hours, source versions, memory and remaining monthly attempts. The run, usage, verified source links and checkpoint commit together. The task reads the draft from the original run so withdrawing a preference also withdraws the derived draft. No model or GitHub request is made.

## Control and recovery

- `tasks list` and `tasks show TASK` report progress, stable step IDs, events and any required action. `tasks step TASK` advances at most one checkpoint. `tasks run TASK` continues until completion or a gate.
- `tasks pause TASK` suspends progress and prevents action approval and execution. `tasks resume TASK` reopens the task. Use `tasks run TASK` to continue. `tasks cancel TASK` revokes open actions. Completed effects remain in place.
- A plan is valid for one hour, including pauses. An action expires after 15 minutes or at the task deadline, whichever comes first. Changing thread permissions invalidates the plan. Global pause blocks dispatch and revokes pending actions.
- On interruption, rerun the same task ID. Progress survives process restarts. A completed task is idempotent. Separate processes serialize local steps. A blocked task reports a reason, such as a quiet period or changed permissions. For temporary conditions rerun after they clear. For changed authority create a fresh plan.
- A missing or uncertain effect receipt requires manual investigation. Inspect the action and destination before considering a new plan. Hatch never retries a write. Exit code 2 from a run indicates unfinished work, pause or a gate. Code 1 indicates an error.
- The private journal stores goals, arguments, checkpoints and results in plaintext. Task steps are excluded from chat context and portable memory exports. Thread deletion removes its tasks and approvals. Already created files remain.

## Application interface

Use `HatchEngine.tasks` to call `create(thread, plan)`, `plan(thread, goal, model, signal)`, `issues(responsibility, batch)`, `run(id, { single, signal })`, `control(id, decision)`, `list()` and `show(id)`. The host supplies the owner interface through `HatchEngine.permissions`. See the [native planner](../packages/execution/plan.ts), [checkpoint store](../packages/sqlite/tasks.ts) and [example](../examples/tasks-demo.ts).
