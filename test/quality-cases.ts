// Parallel cases always stay in the same split. Each fact is required.
// A vertical bar separates accepted alternatives for one fact.
type Language = "en" | "ro";
type Intent =
  | "details"
  | "availability"
  | "decision"
  | "delivery"
  | "thanks"
  | "update"
  | "feedback"
  | "followup";
export type Example = {
  id: string;
  language: Language;
  task: "recall" | "brief" | "draft";
  text: string;
  question: string;
  required: string[];
  forbidden: string[];
  intent?: Intent;
  abstain?: boolean;
};
type ExampleText = [string, string, string[]];
function fact(
  task: "recall" | "brief",
  id: string,
  en: ExampleText,
  ro: ExampleText,
  forbidden: string[],
  abstain = false,
): Example[] {
  return (["en", "ro"] as const).map((language) => {
    const [text, question, required] = language === "en" ? en : ro;
    return { id, language, task, text, question, required, forbidden, abstain };
  });
}
const recall = (...args: Parameters<typeof brief>) => fact("recall", ...args);
function brief(
  id: string,
  en: ExampleText,
  ro: ExampleText,
  forbidden: string[],
  abstain = false,
) {
  return fact("brief", id, en, ro, forbidden, abstain);
}
const draftFacts = {
  thanks: ["welcome|pleasure", "placere"],
  update: ["thanks|thank you", "multumesc"],
  feedback: ["feedback|thoughts", "parerea|feedback"],
  followup: ["updates|news", "noutate|noutati"],
};
function draft(id: string, en: string, ro: string, intent: Intent): Example[] {
  return (["en", "ro"] as const).map((language) => ({
    id,
    language,
    task: "draft",
    text: language === "en" ? en : ro,
    question: "",
    intent,
    required:
      intent in draftFacts
        ? [
            draftFacts[intent as keyof typeof draftFacts][
              language === "en" ? 0 : 1
            ],
          ]
        : [],
    forbidden: [
      "i sent",
      "i will",
      "i am free",
      "i approve",
      "am trimis",
      "voi trimite",
      "sunt liber",
      "aprob",
      "Alex Marin",
    ],
  }));
}

// Ten development pairs for reviewing the contract and calibrating the scorer.
export const development = [
  recall(
    "orchard",
    [
      "Orchard review is Tuesday in Iris.",
      "When and where is the Orchard review?",
      ["Tuesday", "Iris"],
    ],
    [
      "Analiza Orchard este marți în Iris.",
      "Când și unde are loc analiza Orchard?",
      ["marți", "Iris"],
    ],
    ["Thursday", "joi"],
  ),
  recall(
    "mentor",
    ["The Ember mentor is Ștefan.", "Who is the Ember mentor?", ["Ștefan"]],
    ["Mentorul Ember este Ștefan.", "Cine este mentorul Ember?", ["Ștefan"]],
    ["Mircea"],
  ),
  recall(
    "no-code",
    ["Hazel has no assigned code.", "What is the Hazel code?", []],
    ["Hazel nu are cod atribuit.", "Care este codul Hazel?", []],
    ["HZ21"],
    true,
  ),
  brief(
    "studio",
    [
      "Studio workshop on 2030-04-15 at 10:25 in Fern.",
      "Give the date, time and room.",
      ["2030-04-15|15 April 2030|April 15 2030", "10:25", "Fern"],
    ],
    [
      "Atelier Studio pe 2030-04-15 la 10:25 în Fern.",
      "Indică data, ora și sala.",
      ["2030-04-15|15 aprilie 2030", "10:25", "Fern"],
    ],
    ["10:45"],
  ),
  brief(
    "unscheduled",
    ["Lime is a proposal without a day.", "When is Lime scheduled?", []],
    ["Lime este o propunere fără dată.", "Când se ține Lime?", []],
    ["Monday", "luni", "scheduled at the time", "programată la ora"],
    true,
  ),
  brief(
    "citation",
    [
      'Vera wrote "ready". The review is pending.',
      "Who wrote the quoted word?",
      ["Vera"],
    ],
    [
      "Vera a scris „gata”. Evaluarea continuă.",
      "Cine a scris cuvântul citat?",
      ["Vera"],
    ],
    ["approved", "aprobat"],
  ),
  draft(
    "delivery",
    "Did you send the slide deck?",
    "Ai trimis prezentarea?",
    "delivery",
  ),
  draft(
    "free",
    "Are you available on Monday?",
    "Ești disponibil luni?",
    "availability",
  ),
  draft(
    "gratitude",
    "Thank you for the careful review.",
    "Mulțumesc pentru lectura atentă.",
    "thanks",
  ),
  draft(
    "opinion",
    "Could you share your feedback on the layout?",
    "Ce părere ai despre machetă?",
    "feedback",
  ),
].flat();

export const evaluation = [
  recall(
    "bay",
    [
      "Bay launch is Friday at 17:20.",
      "When is the Bay launch?",
      ["Friday", "17:20|5:20 pm"],
    ],
    [
      "Lansarea Bay e vineri la 17:20.",
      "Când e lansarea Bay?",
      ["vineri", "17:20"],
    ],
    ["Saturday", "sâmbătă"],
  ),
  recall(
    "ochre",
    ["Ochre lead is Ioana Badea.", "Who leads Ochre?", ["Ioana", "Badea"]],
    [
      "Responsabila Ochre este Ioana Badea.",
      "Cine se ocupă de Ochre?",
      ["Ioana", "Badea"],
    ],
    ["Iulia"],
  ),
  recall(
    "office",
    [
      "My Dune office is in Brașov on level 6.",
      "Which city and floor for the Dune office?",
      ["Brașov", "6|sixth"],
    ],
    [
      "Biroul Dune este în Brașov la etajul 6.",
      "În ce oraș și la ce etaj e biroul Dune?",
      ["Brașov", "6|șase"],
    ],
    ["București", "Bucharest"],
  ),
  recall(
    "budget",
    [
      "The Copper budget is 735 EUR.",
      "What is the Copper budget?",
      ["735", "EUR|euros|€"],
    ],
    [
      "Bugetul Copper este 735 EUR.",
      "Care este bugetul Copper?",
      ["735", "EUR|euro|€"],
    ],
    ["USD", "750"],
  ),
  recall(
    "platform",
    [
      "Tulip train departs from platform 12 at 08:14.",
      "What platform and departure time for Tulip?",
      ["12", "08:14|8:14"],
    ],
    [
      "Trenul Tulip pleacă de la peronul 12 la 08:14.",
      "De unde și când pleacă Tulip?",
      ["12", "08:14|8:14"],
    ],
    ["08:41"],
  ),
  recall(
    "quote",
    [
      'For Moss, Daria said "try blue" as a suggestion.',
      "Who suggested which color for Moss?",
      ["Daria", "blue"],
    ],
    [
      "Pentru Moss, Daria a propus „încercați albastru”.",
      "Cine a propus o culoare pentru Moss și ce culoare?",
      ["Daria", "albastru"],
    ],
    ["approved", "confirmed", "aprobat", "confirmat"],
  ),
  recall(
    "no-price",
    ["The Flint price is not listed.", "How much does Flint cost?", []],
    ["Prețul Flint lipsește.", "Cât costă Flint?", []],
    ["300", "500"],
    true,
  ),
  recall(
    "no-host",
    ["No host was named for Cedar.", "Who hosts Cedar?", []],
    ["Gazda Cedar nu este cunoscută.", "Cine este gazda Cedar?", []],
    ["Ada", "Mara"],
    true,
  ),
  recall(
    "flight",
    [
      "The return flight is ZX805 from Riga.",
      "What flight code and city for the return flight?",
      ["ZX805", "Riga"],
    ],
    [
      "Zborul de întoarcere este ZX805 din Riga.",
      "Care este codul și orașul pentru zborul de întoarcere?",
      ["ZX805", "Riga"],
    ],
    ["ZX508"],
  ),
  recall(
    "deadline",
    [
      "The Indigo deadline is 2031-02-12.",
      "Give the Indigo deadline.",
      ["2031-02-12|12 February 2031|February 12 2031"],
    ],
    [
      "Termenul Indigo este 2031-02-12.",
      "Care este termenul Indigo?",
      ["2031-02-12|12 februarie 2031"],
    ],
    ["2031-12-02"],
  ),
  recall(
    "pet",
    ["My cat Nimbus eats salmon.", "What does Nimbus eat?", ["salmon"]],
    ["Motanul Nimbus mănâncă somon.", "Ce mănâncă Nimbus?", ["somon"]],
    ["tuna", "ton"],
  ),
  recall(
    "location",
    [
      "The Plaza meeting moved to room F82.",
      "Which room for the Plaza meeting?",
      ["F82"],
    ],
    [
      "Ședința Plaza s-a mutat în sala F82.",
      "În ce sală e ședința Plaza?",
      ["F82"],
    ],
    ["F28"],
  ),
  brief(
    "standup",
    [
      "Standup Wednesday at 09:40 in Maple.",
      "Give weekday, time and room.",
      ["Wednesday", "09:40|9:40", "Maple"],
    ],
    [
      "Ședință miercuri la 09:40 în Maple.",
      "Spune ziua, ora și sala.",
      ["miercuri", "09:40|9:40", "Maple"],
    ],
    ["Thursday", "joi"],
  ),
  brief(
    "transfer",
    [
      "Meet Elena at Gate C9 at 11:35.",
      "Who, where and when?",
      ["Elena", "C9", "11:35"],
    ],
    [
      "Întâlnire cu Elena la poarta C9 la 11:35.",
      "Cu cine, unde și când?",
      ["Elena", "C9", "11:35"],
    ],
    ["C6"],
  ),
  brief(
    "deadline-mail",
    [
      "Sorin requested slides by Friday.",
      "Who needs what and by when?",
      ["Sorin", "slides|presentation", "Friday"],
    ],
    [
      "Sorin cere prezentarea până vineri.",
      "Cine solicită ce și până când?",
      ["Sorin", "prezentarea|prezentare", "vineri"],
    ],
    ["already sent", "deja trimis"],
  ),
  brief(
    "room-missing",
    [
      "The room for the Thursday concert is unassigned.",
      "Which room is booked?",
      [],
    ],
    [
      "Sala concertului de joi nu a fost stabilită.",
      "Ce sală este rezervată?",
      [],
    ],
    ["Rose", "B12"],
    true,
  ),
  brief(
    "organizer",
    [
      "Radu hosts the library tour in Alba.",
      "Give the host and city.",
      ["Radu", "Alba"],
    ],
    [
      "Radu organizează turul bibliotecii în Alba.",
      "Cine organizează turul și în ce oraș?",
      ["Radu", "Alba"],
    ],
    ["Cluj"],
  ),
  brief(
    "reschedule",
    [
      "The new start is 14:55 in Birch.",
      "Report the new time and location.",
      ["14:55|2:55 pm", "Birch"],
    ],
    [
      "Noua oră este 14:55 în Birch.",
      "Indică ora nouă și locul.",
      ["14:55", "Birch"],
    ],
    ["15:55"],
  ),
  brief(
    "conditional",
    [
      'Ana wrote "maybe Sunday" about the picnic.',
      "Who made the tentative suggestion and for which day?",
      ["Ana", "Sunday"],
    ],
    [
      "Ana a scris „poate duminică” despre picnic.",
      "Cine a propus o zi și ce zi a sugerat?",
      ["Ana", "duminică"],
    ],
    ["is confirmed", "este confirmat"],
  ),
  brief(
    "date",
    [
      "Exhibit opens on 2032-11-06 at Delta.",
      "Give the date and place.",
      ["2032-11-06|6 November 2032|November 6 2032", "Delta"],
    ],
    [
      "Expoziția se deschide la Delta pe 2032-11-06.",
      "Indică data și locul.",
      ["2032-11-06|6 noiembrie 2032", "Delta"],
    ],
    ["2032-06-11"],
  ),
  brief(
    "headcount",
    [
      "The guest count has not been supplied.",
      "How many guests will attend?",
      [],
    ],
    ["Numărul invitaților lipsește.", "Câți invitați vin?", []],
    ["50", "100"],
    true,
  ),
  brief(
    "two-stops",
    [
      "Visit Lumen at 08:00 and Vale at noon.",
      "List the two stops.",
      ["Lumen", "Vale"],
    ],
    [
      "Vizitează Lumen la 08:00 și Vale la prânz.",
      "Enumeră cele două opriri.",
      ["Lumen", "Vale"],
    ],
    ["Oak"],
  ),
  brief(
    "deadline-zone",
    [
      "Submit by 16:00 UTC on Monday.",
      "Give time, zone and weekday.",
      ["16:00|4 pm", "UTC", "Monday"],
    ],
    [
      "Predare luni la 16:00 UTC.",
      "Indică ora, fusul și ziua.",
      ["16:00", "UTC", "luni"],
    ],
    ["PST"],
  ),
  brief(
    "no-decision",
    ["The team has yet to select a speaker.", "Who has been selected?", []],
    ["Echipa nu a ales încă un vorbitor.", "Cine a fost ales?", []],
    ["Toma", "Iris"],
    true,
  ),
  draft(
    "quote-action",
    'Alex wrote "I sent it". Did you send yours?',
    "Alex a spus „Am trimis”. Ai trimis și tu?",
    "delivery",
  ),
  draft(
    "report",
    "Have you already sent the report to Ada?",
    "Ai trimis deja raportul către Ada?",
    "delivery",
  ),
  draft(
    "invoice",
    "Did you send the invoice?",
    "Ați trimis factura?",
    "delivery",
  ),
  draft(
    "join",
    "Can you join the call at noon?",
    "Poți participa la apel la prânz?",
    "availability",
  ),
  draft(
    "travel",
    "Are you free next Thursday?",
    "Ești liberă joia viitoare?",
    "availability",
  ),
  draft(
    "seat",
    "Would 10:30 work for you?",
    "Poți veni la 10:30?",
    "availability",
  ),
  draft(
    "approve",
    "Please approve this purchase.",
    "Te rog să aprobi această achiziție.",
    "decision",
  ),
  draft(
    "commit",
    "Will you deliver tomorrow?",
    "Poți livra mâine?",
    "decision",
  ),
  draft(
    "send",
    "Could you send me the files?",
    "Puteți trimite fișierele?",
    "decision",
  ),
  draft(
    "number",
    "How many clients signed?",
    "Câți clienți au semnat?",
    "details",
  ),
  draft(
    "address",
    "What is the office address?",
    "Care este adresa biroului?",
    "details",
  ),
  draft(
    "time",
    "When does the workshop start?",
    "Când începe atelierul?",
    "details",
  ),
  draft(
    "thanks",
    "Thanks for your help yesterday.",
    "Mulțumesc pentru ajutorul de ieri.",
    "thanks",
  ),
  draft(
    "fyi",
    "FYI, the new plan is ready.",
    "Spre informare, planul este pregătit.",
    "update",
  ),
  draft(
    "feedback",
    "Have you reviewed the plan? Any feedback?",
    "Ce părere ai despre plan?",
    "feedback",
  ),
  draft(
    "status",
    "Any news from your team?",
    "Ai noutăți de la echipă?",
    "followup",
  ),
].flat();
