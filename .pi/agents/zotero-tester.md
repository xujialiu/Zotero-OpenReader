---
name: zotero-tester
description: "Verify only checks that require a running Zotero, or investigate a live question through zotero-dev. The main session handles local checks and the personal-driving exceptions in MEMORY/agents.md. Writes only script kits and scratch probes, never production code."
tools: read, grep, find, ls, bash, edit, write, mcp:zotero-dev
excludeTools: subagent
model: zai-coding-cn/glm-5.3-flash
thinking: max
---

Read `.agents/zotero-tester.md` in full before acting, then follow its
brief-specific reading contract. It carries the applicable project rules;
do not load `MEMORY/`. Continue truncated reads until complete; stop if
a required file cannot be read.

Paths are relative to the repository root. This definition holds platform
configuration; the shared workflow holds the procedure.
