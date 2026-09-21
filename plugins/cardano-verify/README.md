# cardano-verify

A Claude Code plugin that wraps the `cardano-mcp` server with
verification-over-trust guardrails: compiling Aiken code against the real
compiler before presenting it as correct, and confirming network +
transaction details before any transaction is actually submitted to the
chain. One of several small plugins in this repo's
[`plugins/`](../) marketplace — see the repo root `CLAUDE.md` for how they
fit together.

## Why this exists

Two failure modes are easy to hit when an LLM drives Cardano development
directly:

- **Aiken code that looks right but doesn't compile.** Aiken is strict and
  statically typed; a missing stdlib import or a datum shape mismatch only
  surfaces as a compiler error, and a model's confidence that code is
  correct isn't the same as it being correct.
- **A transaction submitted to the wrong network, or with the wrong amount.**
  The eUTxO model has no undo — once a transaction confirms on-chain, it's
  final. Nothing in `submit_transaction` itself stops it from running
  against mainnet with a mistyped amount or a testnet/mainnet mix-up.

The `cardano-mcp` server already has `validate_aiken_snippet` (shells out to
the real Aiken CLI, see `../../src/modules/contracts/index.ts`) and
`get_network_info` (reports the active `CARDANO_NETWORK`, see
`../../src/modules/query/index.ts`). This plugin wires both into skills that
Claude reaches for automatically, so verification and confirmation aren't
something the user has to remember to ask for.

## What's in the plugin

```
plugins/cardano-verify/
├── .claude-plugin/
│   └── plugin.json          # plugin manifest
├── .mcp.json                 # bundles the cardano-mcp server
├── skills/
│   ├── aiken-verify/
│   │   └── SKILL.md          # verify-before-trust workflow for Aiken code
│   └── tx-safety/
│       └── SKILL.md          # network + transaction confirmation workflow
└── README.md
```

`.mcp.json` points at `${CLAUDE_PLUGIN_ROOT}/../../dist/index.js` — the
already-built `cardano-mcp` server two levels up (`plugins/cardano-verify/`
→ `plugins/` → repo root) — so installing this plugin doesn't require
duplicating the server. Run `yarn build` at the repo root first so
`dist/index.js` exists.

## Try it locally

From the repo root, after `yarn build`:

```bash
claude --plugin-dir ./plugins/cardano-verify
```

Then ask Claude to write or check an Aiken validator — it should call
`validate_aiken_snippet` before presenting the code and say plainly whether
it compiled. Or ask it to build and submit a payment transaction — it should
call `get_network_info` first, state the active network, and restate the
transaction details for confirmation before calling `submit_transaction`.

## Install via this repo's local marketplace

The repo root also has `.claude-plugin/marketplace.json`, so the whole
Cardano-mcp repo can act as its own plugin marketplace:

```bash
claude plugin marketplace add /path/to/Cardano-mcp
claude plugin install cardano-verify@cardano-mcp-plugins
```

## Verified against

`claude plugin validate ./plugins/cardano-verify` and
`claude plugin validate .` (for the marketplace manifest) both pass clean on
Claude Code v2.1.278 — this isn't just a plausible-looking manifest, it's
been checked against the real CLI.
