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
```

Token formats: css, scss, tailwind, json, swift, compose, android, react-native.

**Moving an existing app into Specimo.** Import instead of re-creating things by hand:

```bash
specimo import tokens src/styles/tokens.css tailwind.config.ts --dry-run   # shows the plan, writes nothing
specimo import tokens src/styles/tokens.css tailwind.config.ts             # tokens wait in Import review
```

Reads CSS custom properties (`:root`, dark blocks and `[data-theme]` as modes, Tailwind v4 `@theme`), `tailwind.config.*`,
DTCG / Style Dictionary JSON and JS/TS token objects. Re-running only changes what changed.

Then components, from a page of your running app that shows them (a style guide, or any page), or from Storybook:

```bash
specimo import components --base-url http://localhost:3000 --route /styleguide --component button=.btn --component card=.card
specimo import components --storybook https://storybook.example.com
```

Each matching element becomes a variant (named by `data-specimo-variant` or a modifier class such as `btn--primary`);
its label becomes the slot. Elements marked `data-specimo-component="key"` are found without a selector.

Then screens, from your running app (needs `@specimo/check`, which brings a headless browser):

```bash
specimo import screens --base-url http://localhost:3000 --route / --route /events=event-list --dry-run
specimo import screens --base-url http://localhost:3000 --route / --route /events=event-list --storage-state auth.json
```

Each route becomes a draft screen: values that equal a token use it, components are recognized by class name, text,
links and icons are kept. Values without a token stay as they are and are listed with a suggested token name.

**Hybrid mode.** `specimo init` writes a short block into your agent instructions: use the CLI for anything that
becomes a file, and the Specimo MCP tools for conversation (reviews, comments, saving screen versions). MCP keeps
working on its own when the CLI isn't installed.

**Credentials.** `--token`, then `SPECIMO_TOKEN`, then `~/.config/specimo/credentials.json` (mode 0600). The token is
never written into the repo. Point at another server with `--api` or `SPECIMO_API`.

Requires Node 20+. No dependencies.

Releases are published from GitHub Actions with npm provenance ([RELEASING.md](RELEASING.md)). Issues and feedback:
https://github.com/specimodesign/specimo-cli/issues
