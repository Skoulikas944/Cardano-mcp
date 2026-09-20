# cardano-aiken-verify

A Claude Code plugin that compile-checks Aiken smart contract code against
the real `aiken check` compiler before presenting it as correct, instead of
trusting a model's confidence that a snippet is right.

## Why this exists

Cardano's Aiken smart-contract language has a failure mode generic
LLM-written code runs straight into: it's often confidently wrong in small
ways (a missing stdlib import, a datum shape mismatch, a return type
Aiken's strict checker rejects), and those errors only show up when the
code actually compiles. A model's confidence that a snippet is correct
isn't the same thing as the snippet being correct.

The `cardano-mcp` server already has a `validate_aiken_snippet` tool that
shells out to the real Aiken CLI compiler in a temp directory and returns
its actual output (see `../src/modules/contracts/index.ts`). This plugin
wires that existing tool into a skill that Claude reaches for automatically
whenever it's about to write or review Aiken code, so verification isn't
something the user has to remember to ask for.

## What's in the plugin

```
plugin/
├── .claude-plugin/
│   └── plugin.json          # plugin manifest
├── .mcp.json                 # bundles the cardano-mcp server
├── skills/
│   └── aiken-verify/
│       └── SKILL.md          # the verify-before-trust workflow
└── README.md
```

`.mcp.json` points at `${CLAUDE_PLUGIN_ROOT}/../dist/index.js` — the
already-built `cardano-mcp` server one level up in this same repo — so
installing this plugin doesn't require duplicating the server. Run `yarn
build` at the repo root first so `dist/index.js` exists.

## Try it locally

From the repo root, after `yarn build`:

```bash
claude --plugin-dir ./plugin
```

Then ask Claude to write or check an Aiken validator. It should call
`validate_aiken_snippet` before presenting the code, and say plainly whether
it compiled.

## Install via this repo's local marketplace

The repo root also has `.claude-plugin/marketplace.json`, so the whole
Cardano-mcp repo can act as its own plugin marketplace:

```bash
claude plugin marketplace add /path/to/Cardano-mcp
claude plugin install cardano-aiken-verify@cardano-mcp-plugins
```

## Verified against

`claude plugin validate ./plugin` and `claude plugin validate .` (for the
marketplace manifest) both pass clean on Claude Code v2.1.278 — this isn't
just a plausible-looking manifest, it's been checked against the real CLI.
