import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../src/lib/blockfrost.js", () => ({
  blockfrost: vi.fn(),
  blockfrostPost: vi.fn(),
}));

vi.mock("@meshsdk/core", () => {
  class MockTxBuilder {
    txIn() {
      return this;
    }
    txOut() {
      return this;
    }
    changeAddress() {
      return this;
    }
    invalidHereafter() {
      return this;
    }
    metadataValue() {
      return this;
    }
    spendingPlutusScriptV2() {
      return this;
    }
    txInScript() {
      return this;
    }
    txInRedeemerValue() {
      return this;
    }
    txInDatumValue() {
      return this;
    }
    txInCollateral() {
      return this;
    }
    async complete() {
      return "deadbeefcbor";
    }
  }
  return { MeshTxBuilder: MockTxBuilder };
});

const { blockfrost, blockfrostPost } = await import("../src/lib/blockfrost.js");
const blockfrostMock = vi.mocked(blockfrost);
const blockfrostPostMock = vi.mocked(blockfrostPost);

function createMockServer() {
  const tools: Record<string, { handler: Function }> = {};
  return {
    tool(name: string, _desc: string, _schema: unknown, handler: Function) {
      tools[name] = { handler };
    },
    tools,
  };
}

const fakeProtocolParams = {
  epoch: 510,
  min_fee_a: 44,
  min_fee_b: 155381,
  max_block_size: 90112,
  max_tx_size: 16384,
  max_block_header_size: 1100,
  key_deposit: "2000000",
  pool_deposit: "500000000",
  e_max: 18,
  n_opt: 500,
  a0: 0.3,
  rho: 0.003,
  tau: 0.2,
  decentralisation_param: 0,
  extra_entropy: null,
  protocol_major_ver: 9,
  protocol_minor_ver: 0,
  min_utxo: "34482",
  min_pool_cost: "170000000",
  nonce: "abc",
  cost_models: null,
  price_mem: 0.0577,
  price_step: 0.0000721,
  max_tx_ex_mem: "14000000",
  max_tx_ex_steps: "10000000000",
  max_block_ex_mem: "62000000",
  max_block_ex_steps: "20000000000",
  max_val_size: "5000",
  collateral_percent: 150,
  max_collateral_inputs: 3,
  coins_per_utxo_size: "4310",
  coins_per_utxo_word: "34482",
};

describe("txbuilder module", () => {
  let server: ReturnType<typeof createMockServer>;

  beforeEach(async () => {
    server = createMockServer();
    vi.clearAllMocks();
    const { registerTxBuilderModule } = await import(
      "../src/modules/txbuilder/index.js"
    );
    registerTxBuilderModule(server as never);
  });

  describe("get_protocol_params", () => {
    it("returns the latest protocol parameters", async () => {
      blockfrostMock.mockResolvedValueOnce(fakeProtocolParams);

      const result = await server.tools["get_protocol_params"]!.handler({});

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0].text);
      expect(data.min_fee_a).toBe(44);
      expect(data.coins_per_utxo_size).toBe("4310");
    });

    it("returns error when blockfrost throws", async () => {
      blockfrostMock.mockRejectedValueOnce(new Error("Blockfrost down"));

      const result = await server.tools["get_protocol_params"]!.handler({});

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Blockfrost down");
    });
  });

  describe("calculate_min_ada", () => {
    it("computes a min-ADA estimate for an ADA-only output", async () => {
      blockfrostMock.mockResolvedValueOnce(fakeProtocolParams);

      const result = await server.tools["calculate_min_ada"]!.handler({
        num_assets: 0,
        has_datum: false,
        datum_bytes: 0,
        num_policies: 0,
        total_asset_name_bytes: 0,
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0].text);
      // base overhead (160 bytes) * coins_per_utxo_byte (4310)
      expect(data.min_lovelace).toBe((160n * 4310n).toString());
    });

    it("adds asset and datum overhead when present", async () => {
      blockfrostMock.mockResolvedValueOnce(fakeProtocolParams);

      const result = await server.tools["calculate_min_ada"]!.handler({
        num_assets: 1,
        has_datum: true,
        datum_bytes: 100,
        num_policies: 1,
        total_asset_name_bytes: 10,
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0].text);
      // 160 base + 28 policy + 12 asset + 10 name bytes + 8 datum overhead + 100 datum bytes = 318
      expect(data.utxo_bytes_estimate).toBe("318");
      expect(data.min_lovelace).toBe((318n * 4310n).toString());
    });

    it("returns error when blockfrost throws", async () => {
      blockfrostMock.mockRejectedValueOnce(new Error("Params unavailable"));

      const result = await server.tools["calculate_min_ada"]!.handler({
        num_assets: 0,
        has_datum: false,
        datum_bytes: 0,
        num_policies: 0,
        total_asset_name_bytes: 0,
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Params unavailable");
    });
  });

  describe("build_payment_tx", () => {
    it("builds an unsigned payment transaction from the sender's UTxOs", async () => {
      const fakeUtxos = [
        {
          tx_hash: "a".repeat(64),
          tx_index: 0,
          amount: [{ unit: "lovelace", quantity: "10000000" }],
        },
      ];
      blockfrostMock
        .mockResolvedValueOnce(fakeUtxos)
        .mockResolvedValueOnce({ slot: 100000000 });

      const result = await server.tools["build_payment_tx"]!.handler({
        sender_address: "addr1sender",
        recipient_address: "addr1recipient",
        lovelace_amount: "5000000",
        native_assets: [],
        ttl_slots: 7200,
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0].text);
      expect(data.unsigned_tx).toBe("deadbeefcbor");
      expect(data.amount_ada).toBe("5");
      expect(data.ttl).toBe(100007200);
    });

    it("errors when the sender has no UTxOs", async () => {
      blockfrostMock.mockResolvedValueOnce([]);

      const result = await server.tools["build_payment_tx"]!.handler({
        sender_address: "addr1sender",
        recipient_address: "addr1recipient",
        lovelace_amount: "5000000",
        native_assets: [],
        ttl_slots: 7200,
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("No UTxOs found");
    });
  });

  describe("build_smart_contract_tx", () => {
    const scriptUtxo = {
      tx_hash: "b".repeat(64),
      tx_index: 0,
      amount: [{ unit: "lovelace", quantity: "2000000" }],
      inline_datum: null,
      data_hash: null,
    };
    const collateralUtxo = {
      tx_hash: "c".repeat(64),
      tx_index: 0,
      amount: [{ unit: "lovelace", quantity: "5000000" }],
    };

    it("builds an unsigned tx spending a script UTxO", async () => {
      blockfrostMock
        .mockResolvedValueOnce([scriptUtxo])
        .mockResolvedValueOnce([collateralUtxo])
        .mockResolvedValueOnce({ slot: 100000000 });

      const result = await server.tools["build_smart_contract_tx"]!.handler({
        script_cbor: "deadbeef",
        script_address: "addr1script",
        utxo_tx_hash: scriptUtxo.tx_hash,
        utxo_tx_index: 0,
        redeemer_cbor: "cafe",
        recipient_address: "addr1recipient",
        change_address: "addr1change",
        collateral_tx_hash: collateralUtxo.tx_hash,
        collateral_tx_index: 0,
        collateral_address: "addr1collateral",
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0].text);
      expect(data.unsigned_tx).toBe("deadbeefcbor");
      expect(data.spent_utxo).toBe(`${scriptUtxo.tx_hash}#0`);
    });

    it("errors when the target UTxO is not found at the script address", async () => {
      blockfrostMock.mockResolvedValueOnce([]);

      const result = await server.tools["build_smart_contract_tx"]!.handler({
        script_cbor: "deadbeef",
        script_address: "addr1script",
        utxo_tx_hash: "b".repeat(64),
        utxo_tx_index: 0,
        redeemer_cbor: "cafe",
        recipient_address: "addr1recipient",
        change_address: "addr1change",
        collateral_tx_hash: "c".repeat(64),
        collateral_tx_index: 0,
        collateral_address: "addr1collateral",
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("not found at");
    });

    it("errors when the collateral UTxO is not found", async () => {
      blockfrostMock
        .mockResolvedValueOnce([scriptUtxo])
        .mockResolvedValueOnce([]);

      const result = await server.tools["build_smart_contract_tx"]!.handler({
        script_cbor: "deadbeef",
        script_address: "addr1script",
        utxo_tx_hash: scriptUtxo.tx_hash,
        utxo_tx_index: 0,
        redeemer_cbor: "cafe",
        recipient_address: "addr1recipient",
        change_address: "addr1change",
        collateral_tx_hash: "c".repeat(64),
        collateral_tx_index: 0,
        collateral_address: "addr1collateral",
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Collateral UTxO");
    });
  });

  describe("submit_transaction", () => {
    it("submits a signed CBOR tx and returns the tx hash", async () => {
      blockfrostPostMock.mockResolvedValueOnce("d".repeat(64));

      const result = await server.tools["submit_transaction"]!.handler({
        signed_tx_cbor: "deadbeef",
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0].text);
      expect(data.tx_hash).toBe("d".repeat(64));
      expect(data.status).toBe("submitted");
      expect(data.explorer_url).toContain("d".repeat(64));
    });

    it("returns error when submission fails", async () => {
      blockfrostPostMock.mockRejectedValueOnce(new Error("Bad transaction"));

      const result = await server.tools["submit_transaction"]!.handler({
        signed_tx_cbor: "deadbeef",
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Bad transaction");
    });
  });
});
