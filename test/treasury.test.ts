import test from "node:test";
import assert from "node:assert/strict";
import {
  NETWORKS, associatedTokenAddress, treasuryUsdcAccount, networkFor,
  assertTreasuryAccount,
} from "../src/treasury.ts";

/* Zincirden dogrulanmis degerler (29 Agustos 2026). Turetme bunlari
   uretemiyorsa turetme yanlistir. */
const KNOWN = {
  devnetUsdcAta: "5kcti6RfrZzVZzVmS741KsXhZBX2MhZmfQo6nA2N3XHw",
  mainnetUsdcAta: "GimUPQvYYNyecuExcqthKSqdNBrmTncS1ap2HCpGnS1s",
  /* Kasanin SAPN hesabi. Kodda mainnet USDC hesabi sanilarak yaziliydi. */
  mainnetSapnAta: "3Qa5jDtdyYQWDFLSqGw69bRwik1yUMkrXnvwn9NeFG4P",
  sapnMint: "8hrr2aSkj4fCK57zuPn8BbCL2mqehENzbNvrSRSnBTSU",
};

test("devnet USDC hesabi sahipten dogru turetiliyor", () => {
  assert.equal(treasuryUsdcAccount(NETWORKS.devnet), KNOWN.devnetUsdcAta);
});

test("mainnet USDC hesabi sahipten dogru turetiliyor", () => {
  assert.equal(treasuryUsdcAccount(NETWORKS.mainnet), KNOWN.mainnetUsdcAta);
});

/* Bu testin varlik sebebi: eski kod tam olarak bu adresi mainnet hazine
   hesabi saniyordu. Bir daha kimse oraya donmesin. */
test("mainnet hazine hesabi SAPN hesabi DEGIL", () => {
  assert.notEqual(treasuryUsdcAccount(NETWORKS.mainnet), KNOWN.mainnetSapnAta);
});

test("ayni sahip, farkli mint, farkli hesap", () => {
  const usdc = associatedTokenAddress(NETWORKS.mainnet.treasuryOwner, NETWORKS.mainnet.usdcMint);
  const sapn = associatedTokenAddress(NETWORKS.mainnet.treasuryOwner, KNOWN.sapnMint);
  assert.notEqual(usdc, sapn);
  assert.equal(sapn, KNOWN.mainnetSapnAta, "kasanin SAPN hesabi zincirdekiyle ayni olmali");
});

test("ag RPC adresinden secilıyor", () => {
  assert.equal(networkFor("https://api.mainnet-beta.solana.com").name, "mainnet");
  assert.equal(networkFor("https://devnet.helius-rpc.com/?api-key=x").name, "devnet");
  assert.equal(networkFor("http://localhost:8899").name, "devnet");
});

// ------------------------------------------------------ calisma ani kilidi

test("var olmayan hesap sessizce 'siparis yok' demiyor", () => {
  assert.throws(
    () => assertTreasuryAccount("abc", null, NETWORKS.mainnet),
    /does not exist|refusing to report/,
  );
});

/* Eski hatanin tam senaryosu: hesap var, ama SAPN tutuyor. */
test("yanlis mint yakalaniyor - eski hatanin tam senaryosu", () => {
  assert.throws(
    () => assertTreasuryAccount(KNOWN.mainnetSapnAta,
      { mint: KNOWN.sapnMint, owner: NETWORKS.mainnet.treasuryOwner }, NETWORKS.mainnet),
    /wrong token|expected mint/,
  );
});

test("yanlis sahip yakalaniyor - turetme dogru ama yapilandirma yanlissa", () => {
  assert.throws(
    () => assertTreasuryAccount("abc",
      { mint: NETWORKS.mainnet.usdcMint, owner: NETWORKS.devnet.treasuryOwner }, NETWORKS.mainnet),
    /wrong address|expected owner/,
  );
});

test("dogru hesap gecıyor", () => {
  assert.doesNotThrow(() =>
    assertTreasuryAccount(KNOWN.mainnetUsdcAta,
      { mint: NETWORKS.mainnet.usdcMint, owner: NETWORKS.mainnet.treasuryOwner },
      NETWORKS.mainnet));
});

test("iki agin hazine hesaplari farkli", () => {
  assert.notEqual(treasuryUsdcAccount(NETWORKS.mainnet), treasuryUsdcAccount(NETWORKS.devnet));
});
