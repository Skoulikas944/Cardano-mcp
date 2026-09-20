import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../src/lib/blockfrost.js", () => ({
  blockfrost: vi.fn(),
  blockfrostPost: vi.fn(),
}));

vi.mock("../src/lib/koios.js", () => ({
  koios: vi.fn(),
}));

vi.mock("@meshsdk/core", () => {
  class MockTxBuilder {
    mintingScript() {
      return this;
    }
    mint() {
      return this;
    }
    mintRedeemerValue() {
      return this;
    }
    changeAddress() {
      return this;
    }
    txOut() {
      return this;
    }
    async complete() {
      return "deadbeefcbor";
    }
  }
  return { MeshTxBuilder: MockTxBuilder };
});

const { blockfrost } = await import("../src/lib/blockfrost.js");
const { koios } = await import("../src/lib/koios.js");
const blockfrostMock = vi.mocked(blockfrost);
const koiosMock = vi.mocked(koios);

function createMockServer() {
  const tools: Record<string, { handler: Function }> = {};
  return {
    tool(name: string, _desc: string, _schema: unknown, handler: Function) {
      tools[name] = { handler };
    },
    tools,
  };
}

describe("tokens module", () => {
  let server: ReturnType<typeof createMockServer>;

  beforeEach(async () => {
    server = createMockServer();
    vi.clearAllMocks();
    const { registerTokensModule } = await import(
      "../src/modules/tokens/index.js"
    );
    registerTokensModule(server as never);
  });

  describe("get_nft_metadata", () => {
    it("fetches asset info and decodes the hex asset name to utf8", async () => {
      const fakeAsset = {
        asset:
          "d5e6bf0500378d4f0da4e8dde6becec7621cd8cbf5cbb9b87013d4cc736f6d657468696e67",
        policy_id: "d5e6bf0500378d4f0da4e8dde6becec7621cd8cbf5cbb9b87013d4cc",
        asset_name: "736f6d657468696e67",
        fingerprint: "asset1abc",
        quantity: "1",
        initial_mint_tx_hash: "a".repeat(64),
        mint_or_burn_count: 1,
        onchain_metadata: { name: "Something" },
        onchain_metadata_standard: "CIP25v1",
        metadata: null,
      };
      blockfrostMock.mockResolvedValueOnce(fakeAsset);

      const result = await server.tools["get_nft_metadata"]!.handler({
        asset:
          "d5e6bf0500378d4f0da4e8dde6becec7621cd8cbf5cbb9b87013d4cc.736f6d657468696e67",
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0].text);
      expect(data.asset_name_utf8).toBe("something");
      expect(data.metadata_standard).toBe("CIP25v1");
      expect(data.onchain_metadata).toEqual({ name: "Something" });
    });

    it("returns error when blockfrost throws", async () => {
      blockfrostMock.mockRejectedValueOnce(new Error("Asset not found"));

      const result = await server.tools["get_nft_metadata"]!.handler({
        asset: "deadbeef.token",
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Asset not found");
    });
  });

  describe("list_wallet_assets", () => {
    it("returns assets with utf8 names and full asset ids", async () => {
      const fakeAssets = [
        {
          policy_id: "a".repeat(56),
          asset_name: "746f6b656e",
          fingerprint: "asset1xyz",
          quantity: "42",
        },
      ];
      koiosMock.mockResolvedValueOnce(fakeAssets);

      const result = await server.tools["list_wallet_assets"]!.handler({
        address: "addr1test",
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0].text);
      expect(data.asset_count).toBe(1);
      expect(data.assets[0].asset_name_utf8).toBe("token");
      expect(data.assets[0].full_asset_id).toBe(`${"a".repeat(56)}.746f6b656e`);
      expect(koiosMock).toHaveBeenCalledWith("/address_assets", {
        _addresses: ["addr1test"],
      });
    });

    it("returns error when koios throws", async () => {
      koiosMock.mockRejectedValueOnce(new Error("Koios unavailable"));

      const result = await server.tools["list_wallet_assets"]!.handler({
        address: "addr1test",
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Koios unavailable");
    });
  });

  describe("build_mint_transaction", () => {
    it("builds an unsigned tx using a native script", async () => {
      const result = await server.tools["build_mint_transaction"]!.handler({
        minting_address: "addr1minter",
        policy_id: "a".repeat(56),
        asset_name: "MyToken",
        quantity: "1000",
        native_script: JSON.stringify({ type: "sig", keyHash: "abc" }),
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0].text);
      expect(data.unsigned_tx).toBe("deadbeefcbor");
      expect(data.asset_name_hex).toBe(
        Buffer.from("MyToken", "utf8").toString("hex")
      );
      expect(data.recipient).toBe("addr1minter");
    });

    it("builds an unsigned tx using a plutus script when a redeemer is provided", async () => {
      const result = await server.tools["build_mint_transaction"]!.handler({
        minting_address: "addr1minter",
        policy_id: "a".repeat(56),
        asset_name: "MyToken",
        quantity: "1000",
        plutus_script_cbor: "deadbeef",
        redeemer: "cafe",
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0].text);
      expect(data.unsigned_tx).toBe("deadbeefcbor");
    });

    it("errors when a plutus script is given without a redeemer", async () => {
      const result = await server.tools["build_mint_transaction"]!.handler({
        minting_address: "addr1minter",
        policy_id: "a".repeat(56),
        asset_name: "MyToken",
        quantity: "1000",
        plutus_script_cbor: "deadbeef",
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("redeemer is required");
    });

    it("errors when neither native_script nor plutus_script_cbor is given", async () => {
      const result = await server.tools["build_mint_transaction"]!.handler({
        minting_address: "addr1minter",
        policy_id: "a".repeat(56),
        asset_name: "MyToken",
        quantity: "1000",
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        "Either native_script or plutus_script_cbor"
      );
    });
  });

  describe("get_policy_assets", () => {
    it("lists assets under a policy with computed total supply", async () => {
      const policyId = "a".repeat(56);
      const fakeAssets = [
        { asset: `${policyId}746f6b656e31`, quantity: "10" },
        { asset: `${policyId}746f6b656e32`, quantity: "5" },
      ];
      blockfrostMock.mockResolvedValueOnce(fakeAssets);

      const result = await server.tools["get_policy_assets"]!.handler({
        policy_id: policyId,
        page: 1,
        count: 100,
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0].text);
      expect(data.asset_count).toBe(2);
      expect(data.total_supply).toBe("15");
      expect(data.assets[0].asset_name_utf8).toBe("token1");
    });

    it("returns error when blockfrost throws", async () => {
      blockfrostMock.mockRejectedValueOnce(new Error("Policy not found"));

      const result = await server.tools["get_policy_assets"]!.handler({
        policy_id: "a".repeat(56),
        page: 1,
        count: 100,
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Policy not found");
    });
  });
});
