// Every call that asks GitHub sends the project's own token, not another project's.

import { expect, test } from "bun:test";
import { data } from "./fake-github";
import { folderWith } from "./folders";
import { started } from "./support";

test("merged, tracked, issues, openPull and pullState ask GitHub with the token of their project", async () => {
	const { bench, host, github } = await started();
	bench.setKey("token", "token-of-alpha", "alpha");
	bench.projects.push({ name: "alpha", folder: folderWith("https://github.com/acme/alpha.git") });
	github.answer = ({ query }) => {
		if (query.includes("collaborators(")) return data({ repository: { collaborators: { edges: [{ permission: "ADMIN" }] } } });
		if (query.startsWith("mutation")) return data({ createPullRequest: { pullRequest: { number: 8, url: "https://github.com/acme/alpha/pull/8" } } });
		return data({
			search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
			repository: { id: "R_1", issues: { nodes: [] }, pullRequests: { nodes: [] }, pullRequest: { state: "OPEN" } },
		});
	};
	const calls = {
		merged: () => host.merged("alpha", "ada", "2026-09-07"),
		tracked: () => host.tracked("alpha", ["main"], Date.parse("2026-10-20T00:00:00Z")),
		issues: () => host.issues("alpha", "sonar"),
		openPull: () => host.openPull("alpha", { base: "main", head: "topic", title: "T", body: "B" }),
		pullState: () => host.pullState("alpha", 8),
	};
	for (const [name, call] of Object.entries(calls)) {
		github.asked.length = 0;
		await call();
		expect(github.asked.length, name).toBeGreaterThan(0);
		expect(new Set(github.asked.map((each) => each.token)), name).toEqual(new Set(["token-of-alpha"]));
	}
	// The same call for the project "shop" carries its own token: the one above was not kept from a call to another.
	github.asked.length = 0;
	await host.pullState("shop", 8);
	expect(github.asked.map((each) => each.token)).not.toContain("token-of-alpha");
});
