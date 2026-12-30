// Shared by the standalone desktop app and paired clients. Use text nodes for all imported fields.
const sample = {
  format: 1,
  id: "user-handoff",
  name: "Project handoff",
  description: "Summarize decisions and open questions for a teammate.",
  kinds: ["note"],
  instruction:
    "Group the selected facts into decisions, open questions and next steps. Cite each fact and mark missing owners or dates as unknown.",
  example: "What does a teammate need to know before taking over?",
};
function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}
const sourceNames = { note: "Notes", mail: "Mail", calendar: "Calendar" };
export function skillEditor({ api, show, action, entry, back }) {
  const field = (title, text, limit, multi = false) => {
    const label = node("label", title),
      input = node(multi ? "textarea" : "input");
    label.className = "skill-field";
    input.value = text;
    input.maxLength = limit;
    if (multi) input.rows = 4;
    label.append(input);
    return { label, input };
  };
  const error = node("p");
  error.role = "alert";
  function fail(text) {
    error.textContent = text;
    error.scrollIntoView({ block: "nearest" });
  }
  async function library() {
    const entries = await api("skillLibrary");
    show(
      "My skills",
      [
        node(
          "p",
          "Skills use a local model and only the records you select. Saved versions stay in this profile.",
        ),
        action("Create skill", () => edit(), true),
        action("Import JSON", importSkill),
        ...entries.map((s) =>
          entry(
            s.id,
            (s.active ? "Active v" + s.active : "Disabled") +
              " · Latest v" +
              s.latest,
            async () => inspect(await api("skillView", { id: s.id })),
          ),
        ),
      ],
      back,
    );
  }
  function importSkill() {
    const json = field("Skill JSON", "", 12000, true);
    error.textContent = "";
    const nodes = [
      node(
        "p",
        "Paste a format 1 definition. Review the instructions before saving. Importing grants no access.",
      ),
      json.label,
      error,
      action(
        "Review import",
        async () => {
          let spec;
          try {
            spec = JSON.parse(json.input.value);
            if (
              spec.format !== 1 ||
              Object.keys(spec).length !== 7 ||
              !["id", "name", "description", "instruction", "example"].every(
                (k) => typeof spec[k] === "string",
              ) ||
              !Array.isArray(spec.kinds) ||
              !spec.kinds.every(
                (k) => typeof k === "string" && Object.hasOwn(sourceNames, k),
              )
            )
              throw Error();
          } catch {
            return fail("Paste a valid format 1 skill.");
          }
          const exists = (await api("skillLibrary")).some(
            (s) => s.id === spec.id,
          );
          const current = exists
            ? await api("skillView", { id: spec.id })
            : undefined;
          compare(spec, current, () => importText());
          function importText() {
            show("Import skill", nodes, library);
          }
        },
        true,
      ),
    ];
    show("Import skill", nodes, library);
  }
  function edit(current, initial) {
    const spec = initial ?? sample;
    const id = field("Skill ID", spec.id, 48),
      name = field("Name", spec.name, 64),
      description = field("Description", spec.description, 240),
      instruction = field("Instructions", spec.instruction, 1600, true),
      example = field("Example question", spec.example, 240, true);
    id.input.disabled = !!current;
    const kinds = node("fieldset");
    kinds.className = "skill-kinds";
    kinds.append(node("legend", "Allowed source types"));
    const choices = Object.entries(sourceNames).map(([key, title]) => {
      const l = node("label", title),
        c = node("input");
      c.type = "checkbox";
      c.value = key;
      c.checked = spec.kinds.includes(key);
      l.prepend(c);
      kinds.append(l);
      return c;
    });
    const nodes = [
      node(
        "p",
        "Start with the handoff example or replace it. Use a unique user- ID. Saved versions are retained. Keep private data out of instructions.",
      ),
      id.label,
      name.label,
      description.label,
      kinds,
      instruction.label,
      example.label,
      error,
      action(
        "Review version",
        () => {
          const spec = {
            format: 1,
            id: id.input.value.trim(),
            name: name.input.value.trim(),
            description: description.input.value.trim(),
            kinds: choices.filter((c) => c.checked).map((c) => c.value),
            instruction: instruction.input.value.trim(),
            example: example.input.value.trim(),
          };
          if (
            !/^user-[a-z][a-z0-9-]{0,42}$/.test(spec.id) ||
            !spec.kinds.length ||
            !spec.name ||
            !spec.description ||
            !spec.instruction ||
            !spec.example
          )
            return fail(
              "Complete every field. Choose a source and use a lowercase user- ID with letters, digits or hyphens.",
            );
          compare(spec, current, draw);
        },
        true,
      ),
    ];
    const draw = () => {
      error.textContent = "";
      show(
        current ? "Edit skill" : "Create skill",
        nodes,
        current ? () => inspect(current) : library,
      );
    };
    draw();
  }
  function compare(spec, current, goBack, version) {
    error.textContent = "";
    const active = current?.versions.find((v) => v.version === current.active);
    const previous = active ?? current?.versions[0];
    const nodes = [
      node(
        "p",
        String(spec.id) +
          " · " +
          (version ? "Version " + version : "New version") +
          " · " +
          (active ? "Active v" + active.version : "No active version"),
      ),
    ];
    const titles = {
      name: "Name",
      description: "Description",
      instruction: "Instructions",
      kinds: "Sources",
      example: "Example question",
    };
    for (const [key, title] of Object.entries(titles)) {
      const block = node("section");
      block.className = "skill-diff";
      const before = previous?.spec[key],
        after = spec[key];
      block.append(node("strong", title));
      if (previous && JSON.stringify(before) !== JSON.stringify(after))
        block.append(
          node("small", "v" + previous.version + " · " + String(before)),
        );
      block.append(node("div", String(after)));
      nodes.push(block);
    }
    nodes.push(error);
    if (!version) {
      nodes.push(
        node(
          "p",
          "Saving does not activate this version or grant permissions.",
        ),
        action(
          "Save version",
          async () => {
            try {
              inspect(
                await api("skillSave", { spec, review: current?.review }),
              );
            } catch {
              fail(
                "Cannot save. Check the ID, fields and format. For an existing skill, open its latest version before editing.",
              );
            }
          },
          true,
        ),
      );
    } else {
      const enabled = current.active === version;
      nodes.push(
        node(
          "p",
          enabled
            ? "Disabling stops active runs on this profile."
            : "Activation replaces the active version and stops any runs using it. You still review sources on each run.",
        ),
        action(
          enabled ? "Disable skill" : "Activate version",
          async () => {
            try {
              inspect(
                await api("skillSelect", {
                  id: current.id,
                  version: enabled ? null : version,
                  review: current.review,
                }),
                version,
              );
            } catch {
              fail(
                "The profile is paused or the skill changed. Reopen My skills.",
              );
            }
          },
          true,
        ),
        action("Edit as new version", () => edit(current, spec)),
        action("Export JSON", () => {
          const output = field(
            "Skill JSON",
            JSON.stringify(spec, null, 2),
            12000,
            true,
          );
          output.input.readOnly = true;
          show(
            "Export skill",
            [
              output.label,
              action("Select all", () => {
                output.input.focus();
                output.input.select();
              }),
            ],
            () => inspect(current, version),
          );
        }),
      );
      for (const v of current.versions)
        if (v.version !== version)
          nodes.push(
            entry(
              "Version " + v.version,
              v.spec.name + (v.version === current.active ? " · Active" : ""),
              () => inspect(current, v.version),
            ),
          );
    }
    show("Review skill", nodes, goBack);
  }
  function inspect(current, version = current.versions[0].version) {
    compare(
      current.versions.find((v) => v.version === version).spec,
      current,
      library,
      version,
    );
  }
  return library;
}
