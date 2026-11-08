/**
 * Hazine hesabi: sahipten turetiliyor, elle yazilmiyor.
 *
 * NEDEN
 * -----
 * fulfill-orders.ts mainnet hazine adresini elle tasiyordu ve o adres
 * yanlisti: 3Qa5jDtd... kasanin SAPN hesabi, 100.000.000 SAPN tutuyor.
 * Betik onu gelen USDC odemelerini taramak icin kullaniyordu. Mainnet'e
 * gecildigi gun hicbir odeme bulunamayacak, "kimse almamis" denecek ve
 * hicbir sertifika basilmayacakti -- hata vermeden.
 *
 * Devnet satiri dogruydu, ama dogru olmasi tesadufti: birinin bir kez
 * dogru kopyalamis olmasi. Ayni satirin yanina yanlis bir tane
 * yazilabildiyse, dogru olani da bir gun bozulabilir.
 *
 * Iki koruma birden:
 *   1. Adres sahipten TURETILIYOR (bu dosya)
 *   2. Kullanmadan once zincirden DOGRULANIYOR (assertTreasuryAccount)
 *
 * Ikincisi olmadan birincisi yetmez: yanlis bir SAHIP yazilirsa turetme
 * yine sessizce yanlis bir adres uretir.
 */
import { PublicKey } from "@solana/web3.js";

const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ASSOCIATED_TOKEN_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

export interface NetworkConfig {
  name: "mainnet" | "devnet";
  /** Odemelerin toplandigi hesabin SAHIBI. ATA bundan turetiliyor. */
  treasuryOwner: string;
  usdcMint: string;
}

export const NETWORKS: Record<"mainnet" | "devnet", NetworkConfig> = {
  mainnet: {
    name: "mainnet",
    /* Squads 2/3 kasasi (§6.5). SAPN arzi da burada duruyor ama ayri bir
       token hesabinda -- ayni sahip, farkli mint, farkli ATA. */
    treasuryOwner: "CCtq1NJPkHNKYrkBSGvrSv7Meaq9ye1mBGVn2CVqeBJY",
    usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  },
  devnet: {
    name: "devnet",
    treasuryOwner: "D9W9hvaJSfPK5Wt6jyEYvFUqS4wbCpPFHZQThUB5xdfb",
    usdcMint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
  },
};

/**
 * Bir sahibin belirli bir mint icin iliskili token hesabi.
 *
 * allowOwnerOffCurve daima acik: hazine bir Squads kasasi, yani bir program
 * adresi (PDA) -- egri uzerinde degil. Bayrak verilmezse turetme reddediliyor.
 */
export function associatedTokenAddress(owner: string, mint: string): string {
  const [address] = PublicKey.findProgramAddressSync(
    [new PublicKey(owner).toBuffer(), TOKEN_PROGRAM.toBuffer(), new PublicKey(mint).toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM,
  );
  return address.toBase58();
}

/** Odemelerin toplandigi USDC hesabi, turetilerek. */
export function treasuryUsdcAccount(net: NetworkConfig): string {
  return associatedTokenAddress(net.treasuryOwner, net.usdcMint);
}

/**
 * RPC adresinden ag TAHMINI. Yalnizca ekrana yazmak icin; karar icin
 * detectNetwork kullanilir. Adres agi soylemez: solana-rpc.publicnode.com ana
 * ag ama adinda "mainnet" yok, ve bu tahminle her betik onu devnet sanirdi
 * (24 Ekim denetimi) -- ana ag korumalari (Arweave sarti, external_url
 * kontrolu) hic calismadan.
 */
export function networkFor(rpcUrl: string): NetworkConfig {
  return /mainnet/i.test(rpcUrl) ? NETWORKS.mainnet : NETWORKS.devnet;
}

/** Each cluster's genesis block hash: what a node is, whatever its URL says. */
export const GENESIS: Record<"mainnet" | "devnet", string> = {
  mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
};

/**
 * The network a genesis hash belongs to. A local validator has its own
 * genesis; it is accepted only when LOCAL_NETWORK names which addresses to
 * use with it, so an unknown node is never taken for devnet by default.
 */
export function networkFromGenesis(hash: string, local: string | undefined = process.env.LOCAL_NETWORK): NetworkConfig {
  if (hash === GENESIS.mainnet) return NETWORKS.mainnet;
  if (hash === GENESIS.devnet) return NETWORKS.devnet;
  if (local === "devnet" || local === "mainnet") return NETWORKS[local];
  throw new Error(`the RPC node's genesis hash ${hash} is neither mainnet nor devnet (testnet or a local validator?). ` +
    `For a local validator set LOCAL_NETWORK=devnet or LOCAL_NETWORK=mainnet to say which addresses it mirrors.`);
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Asks the node which chain it is on. Throws if it cannot tell: guessing is what this replaces. */
export async function detectNetwork(rpcUrl: string, fetchFn: FetchLike = (u, i) => fetch(u, i) as unknown as ReturnType<FetchLike>): Promise<NetworkConfig> {
  let json: { result?: unknown; error?: { message?: string } };
  try {
    const res = await fetchFn(rpcUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getGenesisHash" }) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    json = (await res.json()) as typeof json;
  } catch (e) {
    throw new Error(`could not ask ${rpcUrl.split("?")[0]} which network it is on (${(e as Error)?.message ?? e})`);
  }
  if (typeof json?.result !== "string") throw new Error(`${rpcUrl.split("?")[0]} did not return a genesis hash${json?.error?.message ? `: ${json.error.message}` : ""}`);
  const net = networkFromGenesis(json.result);
  if (networkFor(rpcUrl).name !== net.name && /mainnet|devnet/i.test(rpcUrl)) {
    console.warn(`  note: the RPC address looks like ${networkFor(rpcUrl).name} but the node is on ${net.name}; using ${net.name}`);
  }
  return net;
}

export interface AccountShape {
  mint: string;
  owner: string;
}

/**
 * Kullanilacak hesabin gercekten beklenen mint ve sahibe ait oldugunu
 * dogrular. Uymuyorsa aciklayici bir hata firlatir.
 *
 * Bu, turetmenin uzerine konan ikinci kilit. Turetme yanlis bir SAHIPten
 * yapilirsa yine yanlis ama gecerli gorunen bir adres cikar; bu kontrol
 * onu da yakalar, cunku zincirdeki hesabin mint'ine bakiyor.
 *
 * Saf fonksiyon: zinciri okumak cagirana ait, karar burada.
 */
export function assertTreasuryAccount(
  address: string,
  actual: AccountShape | null,
  net: NetworkConfig,
): void {
  if (!actual) {
    throw new Error(
      `Treasury account ${address} does not exist on ${net.name}.\n` +
      `Expected the USDC account of ${net.treasuryOwner}.\n` +
      `Nobody can have paid into an account that is not there — refusing to report "no orders".`,
    );
  }
  if (actual.mint !== net.usdcMint) {
    throw new Error(
      `Treasury account ${address} holds the wrong token on ${net.name}.\n` +
      `  expected mint  ${net.usdcMint} (USDC)\n` +
      `  actual mint    ${actual.mint}\n` +
      `Scanning it for USDC payments would find none and wrongly conclude nobody has paid.`,
    );
  }
  if (actual.owner !== net.treasuryOwner) {
    throw new Error(
      `Treasury account ${address} is owned by the wrong address on ${net.name}.\n` +
      `  expected owner ${net.treasuryOwner}\n` +
      `  actual owner   ${actual.owner}`,
    );
  }
}
