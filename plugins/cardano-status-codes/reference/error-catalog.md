# cardano-mcp error catalog

What each `cardano-mcp` tool call actually throws, and what usually causes
it. The exact wrapper format is verified against the source (`src/lib/*.ts`,
`src/modules/*/index.ts`); the HTTP status meanings and ledger rejection
names are the documented/well-known meanings of those codes for the
respective APIs, not invented for this doc — flagged below where that's the
case.

## How errors reach you

Every client (`blockfrost`, `koios`, `maestro`, `kupo`) in `src/lib/*.ts`
follows the same shape: on a non-OK HTTP response it throws
`new Error(\`<Service> <path> → <status>: <body>\`)`. Every MCP tool catches
that and returns `{ isError: true, content: [...] }` with the message in the
text — so **the raw upstream status code and body always survive** into the
error text you see. `validate_aiken_snippet` and `scaffold_validator`
(contracts module) are the one exception: they return `status: "error"` in
an otherwise-`ok()` response rather than setting `isError`, because a failed
compile isn't a tool malfunction — see `plugins/cardano-verify`'s
`aiken-verify` skill.

All four HTTP clients auto-retry on `429` with exponential backoff /
`Retry-After` (`MAX_RETRIES` = 5, see `src/config.ts`) before the error ever
reaches you — so if you see a 429 in the final error text, retries were
already exhausted; the real fix is a smaller/slower query pattern or a
Maestro/Blockfrost plan upgrade, not resubmitting immediately.

## Missing credentials (thrown before any HTTP call)

| Message | Cause | Fix |
|---|---|---|
| `BLOCKFROST_PROJECT_ID env var is not set. Get a free key at blockfrost.io` | Most tools (query, txbuilder, tokens) need Blockfrost; env var unset. | Set `BLOCKFROST_PROJECT_ID` in the MCP server's env, matching `CARDANO_NETWORK` (a mainnet key won't work against preprod calls and vice versa). |
| `MAESTRO_API_KEY env var is not set. Get a free key at gomaestro.org` | Only thrown by tools that specifically call `maestro()` — most of the current 38 tools use Blockfrost/Koios instead, so this is rare in practice. | Set `MAESTRO_API_KEY`, or check whether a Blockfrost/Koios equivalent tool covers the same need. |

## Blockfrost HTTP statuses (`Blockfrost <path> → <status>: <body>`)

Blockfrost's own documented meanings for these codes:

| Status | Meaning | Likely fix |
|---|---|---|
| 400 | Malformed request — bad address/hash format, invalid query param. | Check the input shape (e.g. a bech32 address vs a hex-encoded one, a 64-char tx hash). |
| 402 | Project's usage limit exceeded for the billing period. | Wait for reset or upgrade the Blockfrost plan tied to `BLOCKFROST_PROJECT_ID`. |
| 403 | Invalid or missing `project_id` — often a project ID for the wrong network (e.g. a `mainnetXXX` key while `CARDANO_NETWORK=preprod`). | Confirm the project ID's network prefix matches `CARDANO_NETWORK`; call `get_network_info` (query module) to check what network the server thinks it's on. |
| 404 | Resource doesn't exist on this network — address never used, tx hash not found, asset never minted. | Confirm the network (mainnet vs testnet UTxOs are disjoint) and that the identifier is correct. |
| 425 | Block/tx too recent to be indexed yet ("mempool"/rollback window). | Retry after a short delay; this is timing, not a real failure. |
| 500 | Blockfrost-side internal error. | Usually transient; retry. If persistent, check Blockfrost status page. |

## Koios HTTP statuses (`Koios <method> <path> → <status>: <body>`)

| Status | Meaning | Likely fix |
|---|---|---|
| 400 | Malformed request body — Koios POST endpoints expect specific array-shaped params (e.g. `_block_hashes: [hash]`, see `CLAUDE.md`'s API patterns section). | Check the tool is sending the right param shape, not a bare string where an array is expected. |
| 429 | Rate-limited (already retried internally; see above). | Reduce request volume, or set `KOIOS_URL` to a self-hosted/paid Koios instance. |

## Kupo (`Kupo <path> → <status>: <body>`) and Maestro (`Maestro <path> → <status>: <body>`)

Same shape as above. Kupo failures are disproportionately **connection
errors, not HTTP-status errors** — `fetch` rejecting outright (ECONNREFUSED)
because no local Kupo sidecar is running at `KUPO_URL`
(`http://localhost:1442` by default). That surfaces as a raw
`TypeError: fetch failed` / `ECONNREFUSED`-flavored message, not a clean
`Kupo ... → <status>` line — if you see that shape, see the
`cardano-tooling` plugin's `indexer-setup` skill before assuming the query
itself is wrong.

## CBOR / PlutusData errors (`decode_cbor_datum`, `encode_plutus_data`, `build_*_tx`)

`src/lib/cbor.ts` and the Mesh SDK (`@meshsdk/core`) throw whatever the
underlying `cardano-serialization-lib`/Mesh WASM bindings throw on malformed
input — these are usually terse (`"Deserialization error: ..."` or similar
from CSL) rather than app-level messages. Likely causes: hex string missing
the `0x` strip (the code already strips a leading `0x` — see
`decodeCborDatum`), an odd-length hex string, or a CBOR structure that isn't
actually `PlutusData` (e.g. passing a full transaction's CBOR instead of
just the datum field).

## Transaction submission rejections (`submit_transaction`)

`blockfrostPost("/tx/submit", ...)` passes through whatever the underlying
Cardano node rejects the transaction for, verbatim, as the response body —
these are the node ledger's own validation-phase error constructor names
(well-known Cardano ledger error names, not specific to this codebase):

| Rejection contains | Meaning | Likely fix |
|---|---|---|
| `BadInputsUTxO` | A referenced input UTxO doesn't exist (already spent, or never existed on this network). | Re-fetch UTxOs immediately before building — someone else may have spent one, or the tx was built against the wrong network. |
| `ValueNotConservedUTxO` | Inputs + minted don't equal outputs + fee + burned — the tx is unbalanced. | Check `build_payment_tx`/`build_smart_contract_tx`'s change output and fee calculation; usually a manually-edited unsigned tx. |
| `OutsideValidityIntervalUTxO` | Current slot is outside the tx's `invalidHereafter`/TTL window. | The tx sat too long before signing/submitting; rebuild with a fresh TTL (`ttl_slots` param on `build_payment_tx`). |
| `MissingScriptWitnessesUTxO` / `ScriptWitnessNotValidatingUTxO` | A script UTxO is being spent without a valid witness, or the Plutus validator rejected the redeemer/datum. | Check `redeemer_cbor`/`datum_cbor` actually match what the validator expects — this is a real validator rejection, not a network issue. |
| `FeeTooSmallUTxO` | Calculated fee below the protocol minimum for the tx's actual size. | Call `get_protocol_params` for current `min_fee_a`/`min_fee_b` and let the tx builder recompute rather than hardcoding a fee. |

Never treat a `submit_transaction` rejection as retriable-as-is — per the
`tx-safety` skill, rebuild the transaction (fresh UTxOs, fresh TTL) rather
than resubmitting the same signed CBOR.
