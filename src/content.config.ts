import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

// z.coerce.date() alone turns an empty value (null) into 1970-01-01
const dateField = z.union([z.date(), z.string()]).pipe(z.coerce.date());

const postsCollection = defineCollection({
	loader: glob({
		pattern: "**/[^_]*.{md,mdx}",
		base: "./src/content/posts",
	}),
	schema: z.strictObject({
		title: z.string(),
		published: dateField,
		updated: dateField.optional(),
		draft: z.boolean().optional().default(false),
		description: z.string().optional().default(""),
		image: z.string().optional().default(""),
		tags: z.array(z.string()).optional().default([]),
		category: z.string().optional().nullable().default(""),
		categoryPath: z.array(z.string()).optional().default([]),
		lang: z.string().optional().default(""),

		prevTitle: z.string().optional().default(""),
		prevSlug: z.string().optional().default(""),
		nextTitle: z.string().optional().default(""),
		nextSlug: z.string().optional().default(""),
	}),
});

const specCollection = defineCollection({
	loader: glob({
		pattern: "**/[^_]*.{md,mdx}",
		base: "./src/content/spec",
	}),
	schema: z.looseObject({}),
});

export const collections = {
	posts: postsCollection,
	spec: specCollection,
};
