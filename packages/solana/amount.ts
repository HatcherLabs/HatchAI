export function sol(value: bigint) {
  const n = value < 0n ? -value : value;
  const fraction = (n % 1000000000n)
    .toString()
    .padStart(9, "0")
    .replace(/0+$/, "");
  return (
    (value < 0n ? "-" : "") +
    (n / 1000000000n).toString() +
    (fraction ? "." + fraction : "")
  );
}

export function minimum(input: unknown): string | null {
  if (input === "") return null;
  if (
    typeof input !== "string" ||
    !/^(0|[1-9]\d{0,10})(\.\d{1,9})?$/.test(input)
  )
    throw Error("Invalid SOL threshold");
  const [whole, fraction = ""] = input.split(".");
  const amount = BigInt(whole) * 1000000000n + BigInt(fraction.padEnd(9, "0"));
  if (amount === 0n || amount > 18446744073709551615n)
    throw Error("Invalid SOL threshold");
  return amount.toString();
}
