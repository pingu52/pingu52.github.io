import rss from "@astrojs/rss";
import { getSortedPosts } from "@utils/content-utils";
import { getPostSlug } from "@utils/post-utils";
import { url } from "@utils/url-utils";
import type { APIContext } from "astro";
import { siteConfig } from "@/config";

export async function GET(context: APIContext): Promise<Response> {
	const blog = await getSortedPosts();

	return rss({
		title: siteConfig.title,
		description: siteConfig.subtitle || "No description",
		site: context.site ?? "https://pingu52.github.io",
		// Summary only: the raw body needs the site's plugins, CSS and JS
		// (admonitions, KaTeX, GitHub cards) and has relative image paths.
		items: blog.map((post) => ({
			title: post.data.title,
			pubDate: post.data.published,
			description: post.data.description,
			link: url(`/posts/${getPostSlug(post)}/`),
		})),
		customData: `<language>${siteConfig.lang}</language>`,
	});
}
