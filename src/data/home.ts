/**
 * Content for the one-page site.
 *
 * Everything the page says lives here; nothing else needs to change.
 * Essays live in src/content/writing/ instead.
 */

/** PUBLIC_CONTACT_EMAIL if it is a real address, else the one the old site used. */
function contactEmail() {
  const v = (import.meta.env.PUBLIC_CONTACT_EMAIL ?? "").trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : "hello@avikb.dev";
}

export const site = {
  name: "Avik Banik",
  /** Used in the page title, not shown big. */
  role: "Product engineer",
  /**
   * The one switch for taking work. True shows the chip in the hero and opens
   * the "Now" line with it.
   */
  openToWork: true,
  /** Shows the Sketches list. False hides it; the list below stays as is. */
  showSketches: false,
  domain: "avikb.dev",
  kicker: "websites & apps",
  /** Shown under the name: the Bangla word, then the rest of the line. */
  tagline: { bn: "ধীরে", rest: " — slowly, from Bardhaman." },
  place: "Bardhaman",
  timeZone: "Asia/Kolkata",
  replyWithinDays: 2,
  email: contactEmail(),
  links: {
    github: "https://github.com/bonno123",
    /** M.Tech project. Delete this line to take it off the page. */
    kaggle: "https://www.kaggle.com/code/avikbanik/text-to-image-xlnet-pytorch" as string | null,
  },
};

export const currently = {
  month: "DEC 2026",
  /** Write `{bc}` anywhere to show an accented "Bardhaman Connect". */
  text: "Mostly VisibleMoney, and something of my own.",
  /** Put in front of `text` while `site.openToWork` is true. */
  openLine: "Taking on new work.",
};

export const visibleMoney = {
  years: "since 2021",
  name: "VisibleMoney",
  quote: "Trust deserves evidence.",
  /** The quote quietly links here: the evidence is on their site. */
  site: "https://visiblemoney.org",
  body: "Saying you’re honest is easy; showing it is harder. VisibleMoney lets people declare what they own and open it to checking, on their own terms. Peter Boško started it in Slovakia; I work on the app from India.",
  /**
   * Their four transparency levels, least to most open, drawn as the app's
   * status chips: `chip` is the app's own label, `tone` its chip colour, and
   * `line` the plain words under it (where the app shows "147 records").
   */
  levels: [
    { chip: "No transparency", tone: "negative", line: "nobody" },
    { chip: "Transparency after request", tone: "warning", line: "only if you agree" },
    { chip: "Public auditor", tone: "info", line: "an auditor you trust" },
    { chip: "Full transparency", tone: "positive", line: "anyone" },
  ] as { chip: string; tone: "negative" | "warning" | "info" | "positive"; line: string }[],
  /** Where the books sit on their site. */
  books: "https://visiblemoney.org/#author",
  /**
   * The founder's books. Each row links to `books`, where the PDFs are.
   * `year` and `role` are optional; the year column only shows if a row has one.
   */
  around: [
    {
      name: "Rethinking Society",
      line: "How the idea of VisibleMoney came about, in the founder’s words.",
    },
    {
      name: "The Chronicles of Elarion",
      line: "The same idea as a novel. Money kept out of sight, on two worlds.",
    },
  ] as { name: string; line: string; year?: string; role?: string }[],
  /** The one link shown plainly. */
  app: { label: "try the app", href: "https://app.visiblemoney.org" },
};

export const bardhamanConnect = {
  status: "side project · no launch date",
  name: "Bardhaman Connect",
  body: "A marketplace for my own district. Bangla and English. No hurry.",
};

/**
 * The story in years, told by what changed rather than explained.
 * The last row is left open on purpose.
 */
export const soFar: { year: string; line: string }[] = [
  { year: "2017", line: "first folder" },
  { year: "2021", line: "first contract · junior, frontend" },
  { year: "2023", line: "fewer calls, more alone" },
  { year: "2025", line: "AI joins" },
  { year: "now", line: "?" },
];

/** Small experiments. Listed as what they are, with no promise to continue. */
export const sketches: { year: string; name: string; line: string }[] = [
  { year: "2026", name: "Gachh", line: "A Bangla-first plant shop for Bardhaman." },
  { year: "2026", name: "Compiler", line: "A compiler inside a 32-bit container. No reason." },
  { year: "2024", name: "Shader lab", line: "Light, noise, and The Book of Shaders." },
  { year: "2017", name: "Algorithms", line: "The oldest folder I still open." },
];

/** Short on purpose: who I work for, what I studied, and where else I am. */
export const declared: { k: string; v?: string; links?: { label: string; href: string }[] }[] = [
  { k: "WORK", v: "mostly for VisibleMoney" },
  { k: "STUDIED", v: "computer science, B.Tech & M.Tech" },
  {
    k: "ELSEWHERE",
    links: [
      { label: "github", href: site.links.github },
      ...(site.links.kaggle ? [{ label: "kaggle", href: site.links.kaggle }] : []),
    ],
  },
];
