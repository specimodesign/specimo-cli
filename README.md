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

**Moving an existing app into Specimo.** Ask your agent to move it: it writes tokens, components and screens with the MCP
tools and uses the CLI to read your theme and to measure the running app
(`specimo import screens … --reference <dir>` writes a picture and the measured values per screen and sends nothing).
Tokens can be read straight from your files:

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

Each route becomes a draft screen captured as the app renders it: its own CSS and DOM, fonts and images uploaded once
as assets, live form values, animations at their end state. `--hide <selector>` leaves cookie banners and similar out.
To turn a captured screen into one built from your tokens and components, use "Rebuild with the design system" on it.

Native and React Native screens (`--native ios|android`, `--platform react-native`) import as real component instances
when the app says which component an element is: write `id@component:variant` into the element's id, or map the ids
it already has in `specimo.components.json` at the root of the repo:

```json
{
  "version": 1,
  "ids": { "login-submit": "button:primary", "*-card": "card" },
  "code": { "button": { "ios": { "path": "Sources/UI/PrimaryButton.swift" } } }
}
```

```bash
specimo import mappings --dry-run   # proposes the "code" section: where each component lives in your code
```

Every import prints which components it placed and which names it didn't know. Mappings are proposals; a person
approves them in Specimo.

**Cleaning up.** Delete several screens, tokens or components at once, by name or with `*` / `?` patterns:

```bash
specimo delete tokens 'color.legacy.*' --dry-run    # lists what would go, deletes nothing
specimo delete tokens 'color.legacy.*'              # asks you to type "yes" first
specimo delete screens draft-checkout draft-cart --yes   # scripts and CI: --yes skips the question
specimo delete components old-badge old-chip --json
```

Nothing is deleted if a name matches nothing, or if one of the items is protected: screens with an approved version (a
person approved them, so only a person deletes them, in Specimo), components or tokens approved screens still use, and
items from a shared library. Deleted screens and components can be restored for 30 days (Project settings → Trash);
deleted tokens can't. Needs a read/write token.

**Hybrid mode.** `specimo init` writes a short block into your agent instructions: use the CLI for anything that
becomes a file, and the Specimo MCP tools for conversation (reviews, comments, saving screen versions). MCP keeps
working on its own when the CLI isn't installed.

**Credentials.** `--token`, then `SPECIMO_TOKEN`, then `~/.config/specimo/credentials.json` (mode 0600). The token is
never written into the repo. Point at another server with `--api` or `SPECIMO_API`.

Requires Node 20+. No dependencies.

Releases are published from GitHub Actions with npm provenance ([RELEASING.md](RELEASING.md)). Issues and feedback:
https://github.com/specimodesign/specimo-cli/issues
