import { h } from "hastscript";
import { visit } from "unist-util-visit";

export function parseDirectiveNode() {
	return (tree, file) => {
		visit(tree, (node, index, parent) => {
			// ":spoiler[...]" is the only text directive in use. Anything else is
			// ordinary text such as "1:1", so put the source back.
			if (node.type === "textDirective" && node.name !== "spoiler") {
				const { start, end } = node.position;
				const value = String(file).slice(start.offset, end.offset);
				parent.children[index] = { type: "text", value };
				return;
			}
			if (
				node.type === "containerDirective" ||
				node.type === "leafDirective" ||
				node.type === "textDirective"
			) {
				// biome-ignore lint/suspicious/noAssignInExpressions: <check later>
				const data = node.data || (node.data = {});
				node.attributes = node.attributes || {};
				if (
					node.children.length > 0 &&
					node.children[0].data &&
					node.children[0].data.directiveLabel
				) {
					// Add a flag to the node to indicate that it has a directive label
					node.attributes["has-directive-label"] = true;
				}
				const hast = h(node.name, node.attributes);

				data.hName = hast.tagName;
				data.hProperties = hast.properties;
			}
		});
	};
}
