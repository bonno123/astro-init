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
  body: "People declare what they own, and let others check it. I built most of the web side.",
  around: [
    {
      year: "2026",
      name: "Enroute to a Better Society",
      line: "The founder’s book, from Slovak into English.",
      role: "English edition" as string | null,
    },
  ],
  links: [
    { label: "visiblemoney.org", href: "https://visiblemoney.org" },
    { label: "try the app", href: "https://app.visiblemoney.org" },
  ],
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

/** Short on purpose: who I work for, and what I studied. */
export const declared: { k: string; v: string; link?: { label: string; href: string } }[] = [
  { k: "WORK", v: "mostly for VisibleMoney" },
  {
    k: "STUDIED",
    v: "CS, B.Tech & M.Tech · both projects in AI",
    ...(site.links.kaggle ? { link: { label: "kaggle", href: site.links.kaggle } } : {}),
  },
];
