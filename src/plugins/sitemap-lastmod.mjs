import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "@astrojs/markdown-remark";

const POSTS_DIR = "src/content/posts";

const lastmodByPath = new Map(
	globSync("**/*.{md,mdx}", { cwd: POSTS_DIR }).map((file) => {
		const { frontmatter } = parseFrontmatter(
			readFileSync(join(POSTS_DIR, file), "utf8"),
		);
		const slug = file.replace(/(\/index)?\.mdx?$/, "");
		return [`/posts/${slug}/`, frontmatter.updated ?? frontmatter.published];
	}),
);

/* Set lastmod on post URLs from the frontmatter (updated, else published) */
export function addPostLastmod(item) {
	const date = lastmodByPath.get(decodeURI(new URL(item.url).pathname));
	if (date) item.lastmod = new Date(date).toISOString();
	return item;
}
