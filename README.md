# Specimo CLI

Pull your design system and approved screens straight into your repo, so files never pass through an AI agent's
context. A thin client over the [Specimo](https://specimo.design) MCP server: every command calls the same tools.

```bash
npm i -g @specimo/cli                # Node 20+, no dependencies
specimo login --token adp_…          # project token from Specimo → Project → Connect agent
specimo init                          # links the repo (.specimo.json) and adds an agent block to AGENTS.md / CLAUDE.md
specimo tokens --format css --out src/styles/tokens.css
specimo tokens --format react-native  # writes theme.ts
specimo screen checkout --out src/screens   # React: Checkout.tsx + Checkout.css (approved version)
specimo screen checkout --target react-native --out src/screens   # React Native: Checkout.tsx with a StyleSheet (needs theme.ts)
specimo screens                       # list screens and their status
specimo context                       # compact design context
specimo component button              # one component: variants, docs, code mappings
specimo call get_tokens '{"prefix":"color.status"}'   # any MCP tool
specimo check --base-url http://localhost:3000   # does the running app match the approved designs?
specimo lint tokens src               # hard-coded colours and sizes that should be design tokens
```

Token formats: css, scss, tailwind, json, swift, compose, android, react-native.

**Hybrid mode.** `specimo init` writes a short block into your agent instructions: use the CLI for anything that
becomes a file, and the Specimo MCP tools for conversation (reviews, comments, saving screen versions). MCP keeps
working on its own when the CLI isn't installed.

**Shipped parity.** `specimo check` hands off to [`@specimo/check`](https://github.com/specimodesign/specimo-check)
(installed in your project, otherwise run through npx), which renders each approved screen and your running app in the
same browser and reports what differs, element by element. It needs Chromium (`npx playwright install chromium`).

**Credentials.** `--token`, then `SPECIMO_TOKEN`, then `~/.config/specimo/credentials.json` (mode 0600). The token is
never written into the repo. Point at another server with `--api` or `SPECIMO_API`.

Requires Node 20+. No dependencies.

Releases are published from GitHub Actions with npm provenance ([RELEASING.md](RELEASING.md)). Issues and feedback:
https://github.com/specimodesign/specimo-cli/issues
