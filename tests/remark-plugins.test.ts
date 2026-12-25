import assert from "node:assert/strict";
import { it } from "node:test";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import remarkDirective from "remark-directive";
import remarkMath from "remark-math";
import { remarkCjkStrong } from "../src/plugins/remark-cjk-strong.js";
import { parseDirectiveNode } from "../src/plugins/remark-directive-rehype.js";

const processor = await createMarkdownProcessor({
	remarkPlugins: [
		remarkMath,
		remarkCjkStrong,
		remarkDirective,
		parseDirectiveNode,
	],
});
const render = async (markdown: string) =>
	(await processor.render(markdown)).code;

it("bolds a term that ends in punctuation before a Korean particle", async () => {
	assert.equal(
		await render(
			"**시분할(time sharing)**이라고 **선형(O(N))**에 **굵게** 쓴다",
		),
		"<p><strong>시분할(time sharing)</strong>이라고 <strong>선형(O(N))</strong>에 <strong>굵게</strong> 쓴다</p>",
	);
	assert.equal(
		await render("`**a(b)**는` 2**3 (x)**y"),
		"<p><code>**a(b)**는</code> 2**3 (x)**y</p>",
	);
});

it("keeps text such as 1:1 and still handles real directives", async () => {
	assert.equal(
		await render("1:1 매칭, 75:25에, 10:30, a:b[c]{d=e}"),
		"<p>1:1 매칭, 75:25에, 10:30, a:b[c]{d=e}</p>",
	);
	assert.match(
		await render(":spoiler[**숨김**]"),
		/<spoiler><strong>숨김<\/strong><\/spoiler>/,
	);
	assert.match(
		await render(":::note[제목]\n본문 1:1\n:::"),
		/<note.*본문 1:1/s,
	);
});
