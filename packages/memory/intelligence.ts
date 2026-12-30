import type { MemoryEntry } from "./index.ts";

// Project a small bilingual vocabulary onto shared concepts. Unknown terms
// (including names and codes) keep their spelling. No per-profile index on disk.
export function fold(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
const stop = new Set(
  (
    "the and for what which how when where who why with from would could should have has tell please can you your are was this that about does into want my know remind remember prefer " +
    "care cat cati cate cand cum unde cine din sau despre este sunt pentru prin lui mai fost asta aici doar fara rog vreau stii spune spui ajuta meu mea mele mei nostru noastra tine minte retine prefer proiect proiectul project note notita notite notitele raspunde"
  ).split(" "),
);
const concepts = new Map<string, string>();
for (const group of [
  "meeting meetings call appointment appointments sedinta sedinte sedintele intalnire intalnirea intalniri intalnirile reuniune programare",
  "calendar agenda program programul schedule evenimente eveniment",
  "email emails mail mails inbox mesaj mesaje mesajele corespondenta",
  "reply replies response responses raspuns raspunsuri raspunsurile",
  "deadline deadlines termen termenul termene scadenta limita",
  "release launch deploy lansare lansarii lansarea publicare livrare livrarea",
  "task tasks todo sarcini sarcina responsabilitati",
  "budget buget bugetul bugetului",
  "price cost pret pretul costul",
  "holiday vacation concediu concediul vacanta vacantei",
  "flight zbor zborul avion avionul",
  "travel calatorie calatoria deplasare",
  "office birou biroul sediu sediul",
  "home acasa domiciliu locuinta",
  "address adresa locatia locatie location",
  "name nume numele numesc cheama",
  "university universitate facultate facultatea",
  "company companie compania firma angajator employer",
  "work job serviciu munca lucrez lucrezi",
  "city oras orasul localitate",
  "coffee cafea cafeaua",
  "tea ceai ceaiul",
  "birthday aniversare aniversarea nastere",
  "book books carte carti cartile",
  "car cars auto masina masini autoturism",
  "favourite favorite preferat preferata preferate favoritele",
  "colour color culoare culoarea culori",
  "dog caine cainele catel catelul",
  "cats pisica pisicii motan motanul",
  "food mancare mancarea mananc alimentatie dieta",
  "language limba limbaj",
  "code cod codul codurile",
  "decision decisions decizie decizia decis hotarat hotarare stabilit agreed decided",
  "morning dimineata diminetile",
  "evening seara",
  "monday luni",
  "tuesday marti",
  "wednesday miercuri",
  "thursday joi",
  "friday vineri",
  "saturday sambata",
  "sunday duminica",
]) {
  const tokens = group.split(" ");
  for (const token of tokens) concepts.set(token, tokens[0]);
}
export function terms(text: string) {
  return new Set(
    fold(text)
      .split(" ")
      .filter((t) => t.length >= 3 && !stop.has(t))
      .map((t) => concepts.get(t) ?? t),
  );
}

export function relevance(query: string) {
  const words = terms(query),
    phrase = fold(query);
  return (value: string) => {
    const matches = terms(value);
    let count = 0;
    for (const word of words) if (matches.has(word)) count++;
    if (!count) return 0;
    return (
      count / Math.sqrt(4 + matches.size) +
      Number((" " + fold(value) + " ").includes(" " + phrase + " "))
    );
  };
}

export function ranked(entries: MemoryEntry[], query: string, search = false) {
  if (!query.trim()) return entries;
  const score = relevance(query),
    literal = query.trim().toLowerCase();
  return entries
    .map((entry) => {
      const value = entry.value!,
        key = entry.key!;
      const exact =
        search &&
        (key.toLowerCase().includes(literal) ||
          value.toLowerCase().includes(literal));
      return {
        entry,
        score:
          (exact ? 10 : 0) +
          (key.startsWith("note.")
            ? score(
                (/^note\.m[0-9a-f-]{12,}$/.test(key) ? "" : key.slice(5)) +
                  " " +
                  value,
              )
            : 0),
      };
    })
    .filter((x) => x.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(!!b.entry.repo) - Number(!!a.entry.repo) ||
        b.entry.updatedAt.localeCompare(a.entry.updatedAt),
    )
    .map((x) => x.entry);
}

// Only the owner's first-person statement or an explicit request can yield a
// proposal. Never extract from model output, attachments or quoted conversations.
export function candidate(prompt: string) {
  const text = prompt.trim();
  if (text.length > 500 || /[\x00-\x1f\x7f-\x9f?<>]/.test(text)) return;
  const form = fold(text);
  if (
    /\b(password|passphrase|parol[a-z]*|token|cheie|secret[a-z]*|credential[a-z]*|otp|pin|iban|cnp|card|seed|api key|private key|do not remember|never remember|nu retine|nu memora|nu tine minte)\b/.test(
      form,
    ) ||
    /https?:\/\/|[\w-]{32,}|\d{8,}/i.test(text)
  )
    return;
  const explicit = text.match(
    /^(?:[țţt]ine minte|re[țţt]ine|memoreaz[ăa]|remember)(?:\s+(?:that|c[ăa]))?[\s:,]+(.+)$/iu,
  );
  const value =
    explicit?.[1].trim() ??
    (/^(prefer |imi place |lucrez |ma numesc |am decis |i prefer |i work |my name is |we decided )/.test(
      form,
    )
      ? text
      : "");
  if (value.length >= 4) return value;
}

export type Pair = { id: string; prompt: string; answer: string };
export type Context = {
  memory: boolean;
  preferences: { id: string; version: number }[];
  sources: { id: string; version: number }[];
  recent: string[];
  summary: string[];
  offsets?: Record<string, [number, number]>;
  suggestion?: string;
};

// Extractive recap. Select whole turn IDs and render short paired excerpts
// afresh. Withdrawing a turn therefore leaves no stale summary to reindex.
export function recap(older: Iterable<Pair>, prompt: string) {
  const score = relevance(prompt);
  const best: {
    pair: Pair & { offsets: [number, number] };
    priority: number;
    matched: boolean;
  }[] = [];
  // Iterate newest first. Stable ties keep the more recent decision.
  for (const row of older) {
    const user = excerpt(row.prompt, score),
      assistant = excerpt(row.answer, score);
    const pair = {
      id: row.id,
      prompt: user.text,
      answer: assistant.text,
      offsets: [user.start, assistant.start] as [number, number],
    };
    const match = score(pair.prompt + " " + pair.answer);
    const decision =
      /\b(decis|stabilit|prefer|decided|deadline|agreed|termen|obiectiv|goal)\b/.test(
        fold(pair.prompt),
      );
    const priority =
      match * 4 +
      Number(decision) +
      Number(match > 0 && !pair.prompt.includes("?"));
    best.push({ pair, priority, matched: match > 0 });
    best.sort((a, b) => b.priority - a.priority);
    if (best.length > 4) best.pop();
  }
  // Drop the weakest first when a smaller model cannot fit all four.
  return {
    summary: best.map((x) => x.pair).reverse(),
    matched: best[0]?.matched ?? false,
  };
}

function excerpt(value: string, score: (text: string) => number) {
  const line = value.replace(/\s+/g, " ").trim();
  if (line.length <= 180) return { text: line, start: 0 };
  let start = 0,
    highest = -1;
  for (let i = 0; i < line.length; i += 120) {
    const weight = score(line.slice(i, i + 178));
    if (weight > highest) {
      highest = weight;
      start = i;
    }
  }
  if (start > 0 && /[\uDC00-\uDFFF]/.test(line[start])) start--;
  const end = start + 178;
  const text =
    (start ? "…" : "") +
    line.slice(start, end).toWellFormed() +
    (end < line.length ? "…" : "");
  return { text, start };
}
export function contextPrompt(
  prompt: string,
  notes: MemoryEntry[],
  summary: Pair[],
) {
  if (!notes.length && !summary.length) return prompt;
  return (
    JSON.stringify({
      ...(summary.length
        ? {
            earlier: summary.map((p) => ({
              user: p.prompt,
              assistant: p.answer,
            })),
          }
        : {}),
      ...(notes.length ? { notes: notes.map((m) => m.value) } : {}),
    }) +
    "\n\n" +
    prompt
  );
}
