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
  /** The one switch for taking work. True shows a small "open to work" link in the hero. */
  openToWork: true,
  domain: "avikb.dev",
  kicker: "websites & apps",
  /**
   * Shown under the name (and on the share card): the Bangla word, then the
   * rest of the line, which says what the word means and why it's there.
   */
  tagline: { bn: "ধীরে", rest: " — Bangla for unhurried." },
  place: "Bardhaman",
  /** Where the town is. The hero map's light follows the sun there. */
  lat: 23.23,
  lon: 87.86,
  timeZone: "Asia/Kolkata",
  email: contactEmail(),
  /** Said in the say-hi dialog: "replies within N days". */
  replyWithinDays: 2,
  links: {
    github: "https://github.com/bonno123",
    /** M.Tech project, linked in the footer beside github. Set to null to take it off. */
    kaggle: "https://www.kaggle.com/code/avikbanik/text-to-image-xlnet-pytorch" as string | null,
  },
};

/**
 * VisibleMoney, shown on the home page as a banner ad rather than a work
 * history: what it is, one button, and a small line saying I work on it.
 */
export const visibleMoney = {
  name: "VisibleMoney",
  quote: "Trust deserves evidence.",
  /** One line under the quote. Keep it short: it's an ad, not a story. */
  pitch: "Declare what you own. Choose who gets to check it.",
  site: "https://visiblemoney.org",
  /**
   * Their four transparency levels, least to most open, drawn as the app's
   * status chips: `chip` is the app's own label, `tone` its chip colour.
   */
  levels: [
    { chip: "No transparency", tone: "negative" },
    { chip: "After request", tone: "warning" },
    { chip: "Public auditor", tone: "info" },
    { chip: "Full transparency", tone: "positive" },
  ] as { chip: string; tone: "negative" | "warning" | "info" | "positive" }[],
  /**
   * How the chips are laid out. They light up one by one as the banner
   * scrolls into view, least open first.
   *  - "stairs": a rising staircase, "No transparency" at the bottom
   *  - "grid":   two by two
   *  - "scale":  a line from closed to open (a column on a phone)
   * Add ?chips=grid (or another) to the page's URL to try one without changing this.
   */
  chipLayout: "stairs" as "stairs" | "grid" | "scale",
  app: { label: "try the app", href: "https://app.visiblemoney.org" },
  /** The small print: the only place the page says I work there. */
  mine: "I’ve worked on it since 2021",
};
