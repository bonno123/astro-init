import { getCollection, type CollectionEntry } from "astro:content";

export type Essay = CollectionEntry<"writing">;

/** Essays newest first. Drafts only while running `astro dev`. */
export async function essays(): Promise<Essay[]> {
  const all = await getCollection("writing", (e) => import.meta.env.DEV || !e.data.draft);
  return all.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

/** Rough reading time at 220 words a minute. */
export function minutes(e: Essay): number {
  const words = (e.body ?? "").split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

export const monthYear = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric" }).format(d);
