---
name: add-tool
description: Add or change an observability tool on the incident-agent MCP server (schema, description, result shape, errors, tests). Use when the agent needs a new kind of evidence or an existing tool returns too much or too little.
---

# Adding a tool

Tools are the agent's only window into the system. A tool's description and result shape matter
as much as its logic.

1. **Query logic first**, in `ScenarioSource` (`src/observability/source.ts`), as a pure method
   over `ObservabilityData`. Add the method to the `ObservabilitySource` interface.

2. **Register it** in `src/mcp/server.ts` with `server.registerTool`:
   - `description`: what question it answers, when to use it instead of the others, and argument
     formats. Write it for a model that has never seen the codebase.
   - `inputSchema`: Zod, every field `.describe()`d. Prefer optional filters with sensible
     defaults over required arguments.
   - `annotations: readOnly`. Write tools need a human-approval design first; don't add them here.

3. **Shape the result for a model:**
   - Summarise. Counts, top values and baseline-vs-recent comparisons beat raw rows.
   - Cap it. Fixed maximum items and characters. The agent also truncates at 12k characters, but
     a tool that relies on that wastes context.
   - Return compact JSON with stable key order.
   - Errors throw `QueryError` with a recovery hint ("unknown metric; use list_metrics").

4. **Tests:**
   - Query behaviour in `test/source.test.ts`.
   - In `test/mcp.test.ts`, update the tool list assertion and add one call through MCP.
   - Agent tests that list tool names (the request-shape test) need the new name in sorted order.

5. Mention the tool in `README.md` and `docs/DESIGN.md` (tool table). Tool changes affect every
   scenario: ask the user before running a paid eval to compare before and after.
