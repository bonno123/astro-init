import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

/**
 * Essays: one Markdown file each in src/content/writing/. The file name is the
 * URL (/writing/<name>/). A draft shows while running `astro dev`, marked as a
 * draft, and is left out of the built site until `draft: false`.
 */
const writing = defineCollection({
  loader: glob({ pattern: "**/*.md", base: "./src/content/writing" }),
  schema: z.object({
    title: z.string(),
    /** One or two sentences under the title, and on the home page. */
    dek: z.string(),
    date: z.coerce.date(),
    draft: z.boolean().default(true),
  }),
});

export const collections = { writing };
