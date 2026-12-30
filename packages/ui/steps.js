export function describeStep(step) {
  const a = step.args;
  const operand = (n) =>
    String(n).replace(/\{\{(\d+)\}\}/g, "result of step $1");
  if (step.tool === "calculate")
    return (
      operand(a.a) +
      " " +
      { add: "+", subtract: "−", multiply: "×", divide: "÷" }[a.operation] +
      " " +
      operand(a.b)
    );
  if (step.tool === "create_file") return a.name + "\n" + operand(a.content);
  if (step.tool === "queue_message")
    return "#" + a.issue + "\n" + operand(a.text);
  if (step.tool === "draft_issues")
    return a.map((i) => "#" + i.number + " · " + i.title).join("\n");
  return "Read current time";
}
export function outcome(step) {
  const o = step.output;
  if (o.skipped) return "Skipped · " + o.skipped;
  if (o.receipt)
    return o.receipt.created
      ? "File created and verified"
      : "Added to local outbox";
  if (o.sources)
    return [step.draft || "Draft withdrawn", ...o.sources].join("\n");
  return "Result · " + o.value;
}
