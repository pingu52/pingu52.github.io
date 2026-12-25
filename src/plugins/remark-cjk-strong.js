import { visit } from "unist-util-visit";

// CommonMark does not close "**용어(term)**는": the closing ** sits between
// punctuation and a letter, so it is left as plain text. Restore the bold.
const UNCLOSED_STRONG =
	/\*\*(?!\s)([^*]+[\p{P}\p{S}])\*\*(?=\p{Script=Hangul})/gu;

export function remarkCjkStrong() {
	return (tree) => {
		visit(tree, "text", (node, index, parent) => {
			const parts = node.value.split(UNCLOSED_STRONG);
			if (parts.length === 1) return;

			// split() with one capture group puts the bold text at odd indexes
			const nodes = parts
				.map((value, i) =>
					i % 2 === 1
						? { type: "strong", children: [{ type: "text", value }] }
						: { type: "text", value },
				)
				.filter((n) => n.type === "strong" || n.value !== "");
			parent.children.splice(index, 1, ...nodes);
			return index + nodes.length;
		});
	};
}
