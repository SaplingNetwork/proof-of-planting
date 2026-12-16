/**
 * The planting desk, running locally so step 4 stops being manual.
 *
 *   node --experimental-strip-types scripts/desk.ts
 *   → http://localhost:8787/ops/
 *
 * WHAT IT ADDS, AND WHAT IT DELIBERATELY DOES NOT
 * -----------------------------------------------
 * A browser cannot write a file or run wrangler, so publishing meant saving a
 * download, moving two files by hand and typing a command — every planting,
 * forever. This serves the panel from localhost and gives it two endpoints
 * that do exactly those things.
 *
 * It holds no minting key. Minting and any future anchoring are signed by the
 * wallet in the browser, which is the safer arrangement and the reason this
 * server can stay as small as it is: it writes files, uploads evidence and
 * runs the deploy. Nothing it can do is irreversible on-chain.
 *
 * The one key it does touch is the Arweave payment key, and only to buy
 * storage. Keep a small balance on it and nothing else.
 *
 * WHY IT SERVES THE PANEL ITSELF
 * ------------------------------
 * Same origin. If the deployed page called into localhost, every other site
 * open in that browser could call these endpoints too — writing files and
 * triggering deploys on the operator's machine. Served from here, the browser's
 * own origin rules do the work and no token scheme is needed.
 *
 *   PORT=8787          where to listen
 *   SOLANA_KEY=…       pays for Arweave uploads (Turbo, priced in SOL)
 *   NO_DEPLOY=1        write and publish, but skip wrangler
 */
import fs from "node:fs";
import { rpcUrl } from "../src/endpoints.ts";
import path from "node:path";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { Keypair } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { assertValid, type BatchRecord } from "../src/schema.ts";
import { recordHash } from "../src/hash.ts";
import { hiddenMetadata } from "../src/photo-metadata.ts";
import { deskAllows } from "../src/desk-guard.ts";
import { parseBetaFile, type BetaFile } from "../src/beta.ts";
import { accept, applicantKey, applicantName, applicationStatus, decline, latestApplications } from "../src/beta-applications.ts";
import { verifyEd25519Sync } from "../src/ed25519.ts";

const PORT = Number(process.env.PORT ?? 8787);
const SITE_DIR = process.env.SITE_DIR ?? "../Sapling Network";
const SITE_SRC = process.env.SITE_SRC ?? path.join(SITE_DIR, "sapling-v6");
/* Masa kendi cikti klasorunu kullaniyor.
   ------------------------------------
   Yayina gonderilen derleme taslaklari gizli adlarla yaziyor, yani dist/ops/
   olusmuyor. Ayni klasoru paylastiklarinda her dagitim masanin sayfasini
   siliyordu ve masa acikken bunu fark etmiyordu -- uc kez yasandi. Ayri
   klasor bu cakismayi tamamen ortadan kaldiriyor. */
const DIST = process.env.DIST_DIR ?? path.join(SITE_DIR, "dist-desk");
const SOLANA_KEY = process.env.SOLANA_KEY ?? ".mint-key.json";

/* Sertifikalari basan anahtar, Arweave'i odeyenden ayri bir dosyada.
   Ikisi ayni olsaydi tek bir sizinti hem depolama parasini hem sertifika
   basma yetkisini birden verirdi; ayri tutmak ikisini ayri sorunlar
   halinde birakiyor. Bu anahtar yalnizca kendi sertifika agacina basabilir:
   hazineye, tokene, ya da baskasinin elindeki bir sertifikaya dokunamaz --
   onlar sahiplerinin ve devredilemez. */
const ISSUER_KEY = process.env.ISSUER_KEY ?? ".issuer-key.json";

/* Agac adresi bir kez seciliyor ve her partide ayni kaliyor, o yuzden
   tarayicidan her seferinde gonderilmesi yerine burada tutuluyor. Tarayici
   yalnizca gosteriyor. */
const TREE_FILE = process.env.TREE_FILE ?? ".issuer-tree";
/** The closed beta's testers (Discord names: personal data, git-ignored with records/). */
const BETA_FILE = process.env.BETA_FILE ?? "records/beta/testers.json";

function readBeta(): BetaFile {
  if (!fs.existsSync(BETA_FILE)) throw new Error(`${BETA_FILE} does not exist yet: start the beta list first`);
  return parseBetaFile(JSON.parse(fs.readFileSync(BETA_FILE, "utf8")));
}
function writeBeta(file: BetaFile): BetaFile {
  const checked = parseBetaFile(file);
  fs.mkdirSync(path.dirname(BETA_FILE), { recursive: true });
  if (fs.existsSync(BETA_FILE)) fs.copyFileSync(BETA_FILE, BETA_FILE.replace(/\.json$/, ".prev.json"));
  const tmp = BETA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(checked, null, 2) + "\n");
  fs.renameSync(tmp, BETA_FILE);
  return checked;
}

/* Discord, for the beta's applications and roles: the bot token stays in the
   site's discord/.env (git-ignored) and is read here, on this machine only. */
const DISCORD_ENV = process.env.DISCORD_ENV ?? path.join(SITE_DIR, "discord", ".env");
const APPLICATIONS_CHANNEL = "🔒︱beta-applications";
const TESTER_ROLE = "Beta Tester";
function discordConfig(): { token: string; guild: string } {
  if (!fs.existsSync(DISCORD_ENV)) throw new Error(`${DISCORD_ENV} not found: the desk needs the bot token to read applications`);
  const env = Object.fromEntries(fs.readFileSync(DISCORD_ENV, "utf8").split(/\r?\n/).flatMap((l) => {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(l);
    return m ? [[m[1], m[2].replace(/^["']|["']$/g, "")]] : [];
  }));
  if (!env.DISCORD_TOKEN) throw new Error(`DISCORD_TOKEN is missing in ${DISCORD_ENV}`);
  return { token: env.DISCORD_TOKEN, guild: env.DISCORD_GUILD_ID || "889198165469831189" };
}
async function discord<T>(method: string, route: string): Promise<T> {
  const { token } = discordConfig();
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await fetch("https://discord.com/api/v10" + route, { method, headers: { Authorization: "Bot " + token } });
    if (r.status === 429) {
      const j = (await r.json().catch(() => ({}))) as { retry_after?: number };
      await new Promise((ok) => setTimeout(ok, Math.ceil((j.retry_after ?? 1) * 1000) + 200));
      continue;
    }
    const text = await r.text();
    if (!r.ok) throw new Error(`Discord ${method} ${route.split("?")[0]} answered ${r.status}${/Missing Permissions/.test(text) ? " (Missing Permissions)" : ""}`);
    return (text ? JSON.parse(text) : null) as T;
  }
  throw new Error("Discord kept rate-limiting; try again in a minute");
}
async function readApplications() {
  const { guild } = discordConfig();
  const channels = await discord<{ id: string; name: string; type: number }[]>("GET", `/guilds/${guild}/channels`);
  const ch = channels.find((c) => c.type === 0 && c.name === APPLICATIONS_CHANNEL);
  if (!ch) throw new Error(`#${APPLICATIONS_CHANNEL} does not exist: run discord/apply-setup.mjs --apply`);
  const contents: string[] = [];
  // Every message, oldest pages last: an application missed here would simply never be seen.
  for (let before = ""; ; ) {
    const page = await discord<{ id: string; content: string }[]>("GET", `/channels/${ch.id}/messages?limit=100${before ? `&before=${before}` : ""}`);
    contents.push(...page.map((m) => m.content));
    if (page.length < 100) break;
    before = page[page.length - 1].id;
  }
  /* Without the Message Content intent Discord hands the bot every message with
     its text removed: the applications are there, the desk just cannot see them.
     Said as that, not as "unreadable messages". */
  if (contents.length && contents.every((c) => !c))
    throw new Error(`Discord is hiding the text of ${contents.length} message(s) in #${APPLICATIONS_CHANNEL} from the bot: turn on "Message Content Intent" (Discord Developer Portal → the app → Bot → Privileged Gateway Intents)`);
  return latestApplications(contents, verifyEd25519Sync);
}
async function giveTesterRole(discordId: string): Promise<void> {
  const { guild } = discordConfig();
  const roles = await discord<{ id: string; name: string }[]>("GET", `/guilds/${guild}/roles`);
  const role = roles.find((r) => r.name === TESTER_ROLE);
  if (!role) throw new Error(`the ${TESTER_ROLE} role does not exist: run discord/beta.mjs --apply`);
  await discord("PUT", `/guilds/${guild}/members/${discordId}/roles/${role.id}`);
}

/* fulfill-orders'in varsayilani genel devnet ucu ve o uc IP basina
   sinirli -- olculdu, her istege 429. Masa kendi RPC'sini veriyor. */
const RPC_URL = rpcUrl();
/** What /api/rpc forwards: reads the panel makes, as on the site's relay. */
const DESK_RPC_READS = new Set(["searchAssets", "getAssetsByOwner", "getAsset", "getGenesisHash", "getSignaturesForAddress", "getTransaction", "getAccountInfo"]);

/* Yok olmakla bozuk olmak ayni sey degil, ve ikisini ayirmayan bir kontrol
   kullaniciyi cikmaza sokuyor: dosya dururken "dosya yok, uret" demek, uretme
   komutu da var olan dosyanin uzerine yazmayi reddettigi icin hicbir yere
   goturmuyor. Sebep ayri donuyor.

   Mesaj satir dizisi, tek metin degil: cagiranlar onu zaten log satirlari
   olarak veriyor, ve boylece kodun hicbir yerinde kacis karakteri kalmiyor. */
type IssuerState =
  | { ok: true; address: string }
  | { ok: false; why: string[] };

function issuerState(): IssuerState {
  if (!fs.existsSync(ISSUER_KEY)) {
    return { ok: false, why: [
      `No issuer key at ${ISSUER_KEY}.`,
      `Make one:  npm run new-key -- ${ISSUER_KEY} --airdrop`,
    ] };
  }
  try {
    const secret = Uint8Array.from(JSON.parse(fs.readFileSync(ISSUER_KEY, "utf8")));
    return { ok: true, address: Keypair.fromSecretKey(secret).publicKey.toBase58() };
  } catch (e: any) {
    return { ok: false, why: [
      `${ISSUER_KEY} exists but cannot be read as a keypair: ${e?.message ?? e}`,
      "Restore it from your backup. Do not delete it: if this is the real key,",
      "deleting it loses the authority to mint into the certificate tree.",
    ] };
  }
}

function issuerAddress(): string | null {
  const st = issuerState();
  return st.ok ? st.address : null;
}

function savedTree(): string | null {
  try { return fs.readFileSync(TREE_FILE, "utf8").trim() || null; } catch { return null; }
}
const PRICES = process.env.PRICES ?? "1.50";

/* Hangi fiyatlar icin metadata yazilacagi tahmin edilemez: her alici kendi
   odedigi fiyati memo'ya yaziyor ve sertifikasi kendi getiri tabanini
   tasimak zorunda (§9.3). Sabit "1.50" varsayimi, 1.75'ten alinmis tek bir
   siparis yuzunden butun partinin basimini durdurdu -- ve dogru durdurdu,
   cunku sertifikanin URI'si basim aninda sabitleniyor ve olmayan bir dosyayi
   gosteren sertifika kalici olarak bos kaliyor.

   Fiyatlar artik siparislerden geliyor. Tarayici zaten zincirden okudugu
   siparis listesini tutuyor; tek yapmasi gereken icindeki farkli fiyatlari
   soylemek. */
function pricesFrom(list: unknown): string {
  if (!Array.isArray(list)) return PRICES;
  const seen = new Set<string>();
  for (const raw of list) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) seen.add(n.toFixed(2));
  }
  return seen.size ? [...seen].join(",") : PRICES;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
};

function json(res: http.ServerResponse, code: number, body: unknown) {
  const s = JSON.stringify(body);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(s);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    /* A photograph arrives as base64 in this body, so the cap is generous —
       but not absent, because an unbounded read is how a local helper turns
       into a way to exhaust the machine's memory. */
    req.on("data", (c) => {
      data += c;
      if (data.length > 40e6) { reject(new Error("body too large")); req.destroy(); }
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

function runStep(log: string[], label: string, cmd: string, args: string[], cwd: string,
                 env: Record<string, string> = {}, shell = false): boolean {
  log.push(`$ ${label}`);
  /* Kabuk yalnizca gerektiginde. Windows'ta node'un yolu "C:\Program Files\..."
     ve kabuga verildiginde bosluktan bolunup "'C:\Program' is not recognized"
     hatasi veriyor. python ve wrangler ise PATH cozumu icin kabuk istiyor. */
  const r = spawnSync(cmd, args, {
    cwd, encoding: "utf8", shell,
    /* Windows konsolu cp1254 ve deploy.py cikti icinde ok karakteri
       basiyor; UTF-8 verilmezse Python UnicodeEncodeError ile duruyor
       ve dagitim yarida kaliyor. Derleme adiminda vardi, burada yoktu. */
    env: { PYTHONIOENCODING: "utf-8", ...process.env, ...env },
  });
  const out = ((r.stdout ?? "") + (r.stderr ?? "")).trim();
  if (out) log.push(out);
  if (r.status !== 0) { log.push(`✗ failed (${r.status})`); return false; }
  return true;
}

// ------------------------------------------------------------------ upload
async function uploadToArweave(bytes: Buffer, ext: string, hash: string, log: string[]) {
  if (!fs.existsSync(SOLANA_KEY)) {
    log.push(`no ${SOLANA_KEY} — skipping Arweave, the site copy will be used`);
    return null;
  }
  const { TurboFactory } = await import("@ardrive/turbo-sdk");
  const bs58 = (await import("bs58")).default;
  const secret = Uint8Array.from(JSON.parse(fs.readFileSync(SOLANA_KEY, "utf8")));
  const turbo = TurboFactory.authenticated({
    privateKey: bs58.encode(secret), token: "solana",
  });

  const tmp = path.join(process.cwd(), `.evidence-${hash.slice(0, 12)}.${ext}`);
  fs.writeFileSync(tmp, bytes);
  try {
    const res = await turbo.uploadFile({
      file: tmp,
      dataItemOpts: {
        tags: [
          { name: "Content-Type", value: `image/${ext === "jpg" ? "jpeg" : ext}` },
          { name: "App-Name", value: "Sapling Network" },
          { name: "Sapling-Evidence-SHA256", value: hash },
        ],
      },
    });
    log.push(`arweave ${res.id}`);
    return `https://arweave.net/${res.id}`;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/* Dagitim ortamini masa belirliyor, kabuktan miras almiyor.
   ------------------------------------------------------
   deploy.py taslaklari yalnizca INCLUDE_DRAFTS ya da DRAFT_SLUGS varsa
   yayina koyuyor. Masa bu degiskenleri kabuktan devralsaydi, operator daha
   once "$env:INCLUDE_DRAFTS=1" yazmis bir pencerede masayi baslattiginda
   /plant/ ve /ops/ herkese acik yayimlanirdi -- kimsenin istemedigi ve
   kimsenin fark etmeyecegi bir sizinti.

   INCLUDE_DRAFTS burada bilerek bosaltiliyor. Taslaklarin gizli adreste
   kalmasi isteniyorsa .secret-slugs dosyasi okunuyor: iki satir, once
   plant sonra ops. */
function deployEnv(): Record<string, string> {
  const env: Record<string, string> = { INCLUDE_DRAFTS: "" };
  const f = path.join(SITE_DIR, ".secret-slugs");
  if (fs.existsSync(f)) {
    const [plant, ops] = fs.readFileSync(f, "utf8")
      .split("\n").map((x) => x.trim());
    const parts = [];
    if (plant) parts.push(`plant=${plant}`);
    if (ops) parts.push(`ops=${ops}`);
    if (parts.length) env.DRAFT_SLUGS = parts.join(",");
  }
  return env;
}


// ------------------------------------------------------------------ routes
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);

  /* Other websites open in the same browser can reach localhost too: see
     src/desk-guard.ts. Every endpoint, and every page, is checked. */
  const allowed = deskAllows({ method: req.method ?? "GET", host: req.headers.host, origin: req.headers.origin, contentType: req.headers["content-type"] }, PORT);
  if (!allowed.ok) {
    if (url.pathname.startsWith("/api/")) return json(res, 403, { ok: false, log: [allowed.why] });
    res.writeHead(403, { "Content-Type": "text/plain" });
    return res.end(allowed.why);
  }

  if (req.method === "POST" && url.pathname === "/api/publish") {
    const log: string[] = [];
    try {
      const body = JSON.parse(await readBody(req));
      const record: BatchRecord = body.record;
      assertValid(record);

      /* The photograph is hashed here as well as in the browser. Not distrust
         of the browser — the point is that the bytes written to disk and the
         fingerprint written into the record come from the same read, so they
         cannot drift apart between the two. */
      let evidenceUri: string | null = null;
      if (body.photo) {
        const bytes = Buffer.from(body.photo, "base64");
        const hash = createHash("sha256").update(bytes).digest("hex");
        const stated = record.evidence[0]?.sha256;
        if (stated && stated !== hash) {
          return json(res, 400, { ok: false, log: [
            "The photograph does not match the fingerprint in the record.",
            `  record  ${stated}`, `  file    ${hash}`] });
        }
        /* Nothing is written while the file still carries metadata: a phone's
           EXIF holds the exact spot, and the site and Arweave are public. */
        const hidden = hiddenMetadata(bytes);
        if (hidden.length) {
          return json(res, 400, { ok: false, log: [
            `The photograph carries ${hidden.join(", ")}. Nothing was published.`,
            "  Clean it with scripts/clean-photo.ts and choose the clean copy: its fingerprint goes in the record."] });
        }
        const ext = String(body.photoName ?? "photo.jpg").split(".").pop()!.toLowerCase();
        /* The extension becomes part of a file name on disk: nothing but a
           short run of letters and digits gets through. */
        if (!/^[a-z0-9]{1,5}$/.test(ext)) {
          return json(res, 400, { ok: false, log: [`The photograph's file type "${ext}" is not accepted.`] });
        }

        const dir = path.join(SITE_SRC, "evidence");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${hash}.${ext}`), bytes);
        log.push(`wrote evidence/${hash.slice(0, 12)}….${ext}`);

        if (body.arweave !== false) {
          evidenceUri = await uploadToArweave(bytes, ext, hash, log);
          if (evidenceUri) record.evidence[0].uri = evidenceUri;
        }
      }

      fs.mkdirSync("records", { recursive: true });
      const file = path.join("records", `${record.batchId}.json`);
      fs.writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
      log.push(`wrote ${file}`);
      log.push(`hash ${recordHash(record)}`);

      if (!runStep(log, "publish-metadata", process.execPath,
            ["--experimental-strip-types", "scripts/publish-metadata.ts", file],
            ".", { OUT: SITE_SRC, PRICES: pricesFrom(body.prices) })) {
        return json(res, 500, { ok: false, log });
      }

      if (process.env.NO_DEPLOY === "1") {
        log.push("NO_DEPLOY=1 — not deploying");
      } else if (!runStep(log, "deploy", "python", ["deploy.py"], SITE_DIR, deployEnv(), true)) {
        return json(res, 500, { ok: false, log });
      }

      return json(res, 200, { ok: true, log, record, evidenceUri });
    } catch (e: any) {
      log.push(String(e?.message ?? e));
      return json(res, 400, { ok: false, log });
    }
  }

  /* ----------------------------------------------------------- mint */
  /* Basim tarayicidan cikti.
     ----------------------
     Onceden her sertifikayi tarayicidaki cuzdan imzaliyordu ve bu iki
     sekilde tutmuyordu. Kucugu: imza 150 blok sonra dusuyor, devnet
     saniyede alti blok uretiyor, yani pencere 25 saniye -- ve cuzdanin
     onay ekranini acmasi 36 saniye suruyordu. Buyugu: basim bir karar
     degil. Karar Publish adiminda veriliyor; gerisi zincirden turetilen
     dagitimin mekanik uygulamasi, ve bin mekanik islemi bir insana
     onaylatmak yargi katmiyor, yalnizca ariza yuzeyi ekliyor.

     Neyin basildigina yine zincir karar veriyor: fulfill-orders borcu
     "odenen agac - elde tutulan sertifika" olarak turetiyor, iki tarafi da
     zincirden okuyor. Bu yuzden iki kez calistirmak kimseye ikinci bir
     sertifika vermiyor ve yarim kalan bir kosu kaldigi yerden devam
     ediyor. Masanin fazladan basabilecegi bir sey yok. */
  /* The panel counts certificates through /api/rpc, the site's relay. Served
     from here there was no relay: every count failed, and the panel used to
     read that as "holds 0" (mint everything again). It now refuses to load a
     queue it cannot count, so the desk forwards reads to its own RPC_URL.
     Reads only, the same list as the site's relay; set RPC_URL to a node with
     DAS (Helius) for certificate counts. */
  if (req.method === "POST" && url.pathname === "/api/rpc") {
    try {
      const body = JSON.parse(await readBody(req));
      if (!DESK_RPC_READS.has(body?.method)) return json(res, 403, { jsonrpc: "2.0", id: body?.id ?? null, error: { code: -32601, message: `${String(body?.method)} is not a read the desk forwards` } });
      const up = await fetch(RPC_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      res.writeHead(up.status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(await up.text());
    } catch (e: any) {
      return json(res, 502, { jsonrpc: "2.0", id: null, error: { code: -32000, message: `the desk could not reach its RPC: ${e?.message ?? e}` } });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/mint") {
    const log: string[] = [];
    try {
      const body = JSON.parse(await readBody(req));
      const batchId = String(body.batchId ?? "").trim();
      if (!/^[A-Za-z0-9._-]+$/.test(batchId)) {
        return json(res, 400, { ok: false, log: ["Which batch? The record id is missing."] });
      }

      /* Tarayicinin gonderdigi kayda degil, *yayimlanmis* dosyaya karsi
         basiliyor. Sertifikanin URI'si basim aninda sabitleniyor, yani
         sertifika neye isaret ediyorsa onu dogrulamak zorundayiz -- ve o
         sey diskteki yayimlanmis kayit, ekrandaki form degil. */
      const file = path.join("records", `${batchId}.json`);
      if (!fs.existsSync(file)) {
        return json(res, 400, { ok: false, log: [
          `No published record for ${batchId}.`,
          "Publish the batch first — a certificate cannot point at a file that is not there."] });
      }

      const tree = String(body.tree ?? savedTree() ?? "").trim();
      if (!tree) {
        return json(res, 400, { ok: false, log: [
          "No certificate tree yet. Create one first."] });
      }
      const issuer = issuerState();
      if (!issuer.ok) return json(res, 400, { ok: false, log: issuer.why });

      const env: Record<string, string> = {
        KEYPAIR: ISSUER_KEY, MERKLE_TREE: tree, RPC_URL, DAS_URL: RPC_URL,
      };
      if (body.collection) env.COLLECTION = String(body.collection).trim();

      if (!runStep(log, "fulfill-orders", process.execPath,
            ["--experimental-strip-types", "scripts/fulfill-orders.ts", file], ".", env)) {
        return json(res, 500, { ok: false, log });
      }
      return json(res, 200, { ok: true, log });
    } catch (e: any) {
      log.push(String(e?.message ?? e));
      return json(res, 400, { ok: false, log });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/create-tree") {
    const log: string[] = [];
    try {
      const body = JSON.parse(await readBody(req));
      const depth = String(Number(body.depth) || 14);

      if (savedTree()) {
        /* Kapasite pesin odeniyor. Elde calisan bir agac varken ikincisini
           kurmak, alinmis kapasitenin cogunu bosa atmak demek. */
        return json(res, 400, { ok: false, log: [
          `A certificate tree already exists: ${savedTree()}`,
          `Delete ${TREE_FILE} yourself if you really mean to start a new one.`] });
      }
      const issuerT = issuerState();
      if (!issuerT.ok) return json(res, 400, { ok: false, log: issuerT.why });

      if (!runStep(log, "create-tree", process.execPath,
            ["--experimental-strip-types", "scripts/create-tree.ts"], ".",
            { ISSUER_KEY, RPC_URL, DEPTH: depth })) {
        return json(res, 500, { ok: false, log });
      }

      const found = /MERKLE_TREE=([1-9A-HJ-NP-Za-km-z]{32,44})/.exec(log.join("\n"));
      if (!found) {
        log.push("The tree was created but its address could not be read back.");
        return json(res, 500, { ok: false, log });
      }
      fs.writeFileSync(TREE_FILE, found[1] + "\n");
      log.push(`remembered in ${TREE_FILE}`);
      return json(res, 200, { ok: true, log, tree: found[1] });
    } catch (e: any) {
      log.push(String(e?.message ?? e));
      return json(res, 400, { ok: false, log });
    }
  }

  /* Iade: scripts/refund.ts calistirilir, kural onda (src/refund.ts). Masa
     hicbir sey imzalamaz ve gondermez; hazine bir Squads kasasi, iade
     imzacilarin onayladigi bir oneri. Burasi yalnizca kontrolu yapip
     Squads'a yapistirilacak islemi dondurur. */
  if (req.method === "POST" && url.pathname === "/api/refund") {
    const log: string[] = [];
    try {
      const body = JSON.parse(await readBody(req));
      const sig = String(body.signature ?? "").trim();
      if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(sig)) {
        return json(res, 400, { ok: false, log: ["That is not a transaction signature."] });
      }
      const args = ["--experimental-strip-types", "scripts/refund.ts", sig];
      if (body.verify) args.push("--verify");
      else if (/^\d{4}-\d{2}-\d{2}$/.test(String(body.requested ?? ""))) args.push(`--requested=${body.requested}`);
      const ok = runStep(log, body.verify ? "refund --verify" : "refund", process.execPath, args, ".", { RPC_URL });
      const out = log.join("\n");
      const tx = /Import into Squads[^\n]*\n+\s*([1-9A-HJ-NP-Za-km-z]{100,})/.exec(out);
      return json(res, ok ? 200 : 400, { ok, log, transaction: ok && tx ? tx[1] : null });
    } catch (e: any) {
      log.push(String(e?.message ?? e));
      return json(res, 400, { ok: false, log });
    }
  }

  /* Beta testers (src/beta.ts). The list holds Discord names, so it lives in
     records/ (git-ignored) and only ever moves between this machine's disk
     and this page. Saving checks it with the same parser the count uses; the
     count itself is scripts/beta-tally.ts, run as it is from the terminal. */
  if (url.pathname === "/ops-beta/" || url.pathname === "/ops-beta") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(fs.readFileSync(path.join("desk", "beta.html")));
  }

  if (req.method === "GET" && url.pathname === "/api/beta") {
    try {
      const file = fs.existsSync(BETA_FILE) ? parseBetaFile(JSON.parse(fs.readFileSync(BETA_FILE, "utf8"))) : null;
      return json(res, 200, { ok: true, file, path: BETA_FILE });
    } catch (e: any) {
      // A file that does not parse is shown as broken, never as an empty list.
      return json(res, 500, { ok: false, log: [`${BETA_FILE} could not be read: ${e?.message ?? e}`] });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/beta/save") {
    try {
      const file = writeBeta(JSON.parse(await readBody(req)));
      return json(res, 200, { ok: true, file });
    } catch (e: any) {
      return json(res, 400, { ok: false, log: [String(e?.message ?? e)] });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/beta/count") {
    let body: { out?: boolean };
    try {
      body = JSON.parse((await readBody(req)) || "{}");
    } catch {
      return json(res, 400, { ok: false, log: ["not JSON"] });
    }
    const args = ["--experimental-strip-types", "scripts/beta-tally.ts", BETA_FILE, "--json"];
    if (body.out) args.push("--out");
    const r = spawnSync(process.execPath, args, { cwd: ".", env: { ...process.env, RPC_URL }, encoding: "utf8", timeout: 600_000, maxBuffer: 20e6 });
    const log = (r.stderr ?? "").split(/\r?\n/).filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l));
    if (r.status !== 0) return json(res, 400, { ok: false, log: log.length ? log : [`the count stopped (${r.error?.message ?? `exit ${r.status}`})`] });
    try {
      return json(res, 200, { ok: true, log, result: JSON.parse(r.stdout) });
    } catch {
      return json(res, 500, { ok: false, log: [...log, "the count finished but its result could not be read"] });
    }
  }

  /* Identity check at Didit (scripts/kyc.ts, rules in src/didit.ts). The desk
     only runs the script for one wallet on the list; the script keeps the
     session id on that row, writes the attestation, and deletes the session
     at Didit once it is decided. Personal data never reaches this page. */
  if (req.method === "POST" && url.pathname === "/api/beta/idsweep") {
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/kyc.ts", "didit-sweep", `--testers=${BETA_FILE}`],
      { cwd: ".", encoding: "utf8", timeout: 300_000 });
    const lines = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.split(/\r?\n/).filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l));
    const tag = lines.find((l) => l.startsWith("@@ "));
    return json(res, r.status === 0 ? 200 : 400, { ok: r.status === 0, log: lines.filter((l) => !l.startsWith("@@ ")), ...(tag ? JSON.parse(tag.slice(3)) : {}) });
  }

  if (req.method === "POST" && (url.pathname === "/api/beta/idlink" || url.pathname === "/api/beta/idcheck")) {
    let wallet = "";
    let differentPerson = false;
    try {
      const body = JSON.parse(await readBody(req));
      wallet = String(body.wallet ?? "");
      // Only after the operator has looked: same name and birth date, confirmed to be two people.
      differentPerson = body.differentPerson === true;
    } catch {
      return json(res, 400, { ok: false, log: ["not JSON"] });
    }
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) return json(res, 400, { ok: false, log: ["That is not a wallet address."] });
    const cmd = url.pathname.endsWith("idlink") ? "didit-link" : "didit-attest";
    const args = ["--experimental-strip-types", "scripts/kyc.ts", cmd, wallet, `--testers=${BETA_FILE}`];
    if (differentPerson && cmd === "didit-attest") args.push("--different-person");
    const r = spawnSync(process.execPath, args,
      { cwd: ".", encoding: "utf8", timeout: 180_000 });
    const lines = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.split(/\r?\n/).filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l));
    const tag = lines.find((l) => l.startsWith("@@ "));
    const log = lines.filter((l) => !l.startsWith("@@ "));
    const out = tag ? JSON.parse(tag.slice(3)) : {};
    // Exit 2 is "not decided yet": a normal answer, not a failure.
    const ok = r.status === 0 || (r.status === 2 && !!out.wait);
    return json(res, ok ? 200 : 400, { ok, log, ...out });
  }

  /* Applications from Discord's /apply and the web form (src/beta-applications.ts). The page
     names who (the applicant's key); the wallet and Discord id come from the channel, read again here. */
  if (req.method === "GET" && url.pathname === "/api/beta/applications") {
    try {
      const file = readBeta();
      const { applications, unreadable } = await readApplications();
      return json(res, 200, { ok: true, unreadable, applications: applications.map((a) => ({ ...a, key: applicantKey(a), name: applicantName(a), status: applicationStatus(a, file) })) });
    } catch (e: any) {
      return json(res, 400, { ok: false, log: [String(e?.message ?? e)] });
    }
  }

  if (req.method === "POST" && ["/api/beta/accept", "/api/beta/decline", "/api/beta/role"].includes(url.pathname)) {
    let body: { key?: string; discord?: string; reason?: string };
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return json(res, 400, { ok: false, log: ["not JSON"] });
    }
    // The applicant's key: a Discord user id, or "web:" + wallet for the web form. (Older pages send `discord`.)
    const key = String(body.key ?? body.discord ?? "");
    if (!/^\d{15,21}$/.test(key) && !/^web:[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)) return json(res, 400, { ok: false, log: ["That is not an applicant."] });
    const today = new Date().toISOString().slice(0, 10);
    try {
      if (url.pathname === "/api/beta/decline") {
        writeBeta(decline(readBeta(), key, today, body.reason?.trim() || undefined));
        return json(res, 200, { ok: true });
      }
      if (url.pathname === "/api/beta/role") {
        if (key.startsWith("web:")) throw new Error("a web applicant has no Discord account: there is no role to give");
        if (!readBeta().testers.some((t) => t.discord === key)) throw new Error("not on the testers list");
        await giveTesterRole(key);
        return json(res, 200, { ok: true });
      }
      const a = (await readApplications()).applications.find((x) => applicantKey(x) === key);
      if (!a) throw new Error("no application from this applicant in the channel");
      writeBeta(accept(readBeta(), a, today));
      if (!a.discord) return json(res, 200, { ok: true, added: true, web: true });
      try {
        await giveTesterRole(a.discord.id);
      } catch (e: any) {
        // On the list but without the role: said plainly, with the way to finish it.
        return json(res, 502, { ok: false, added: true, log: [`${a.discord.name} is on the list, but the ${TESTER_ROLE} role could not be given: ${e?.message ?? e}. Use "Give role" to try again.`] });
      }
      return json(res, 200, { ok: true, added: true });
    } catch (e: any) {
      return json(res, 400, { ok: false, log: [String(e?.message ?? e)] });
    }
  }

  if (url.pathname === "/api/hello") {
    return json(res, 200, {
      ok: true, desk: true,
      arweave: fs.existsSync(SOLANA_KEY),
      issuer: issuerAddress(),
      tree: savedTree(),
    });
  }

  // ---------------------------------------------------------- static
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.join(DIST, rel);
  /* Path traversal: a request for /../../.ssh/id_rsa must not escape dist. */
  if (!path.resolve(file).startsWith(path.resolve(DIST))) {
    res.writeHead(403); return res.end("no");
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end(
      "Not found.\n\nBuild the site first, from the Sapling Network folder:\n" +
      "  INCLUDE_DRAFTS=1 python build.py\n");
  }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

/* Site derlenmemisse masa kendisi derliyor.
   ------------------------------------------
   Eskiden "once build.py calistir" diyordu, ve o komut baska bir klasorde
   calistigi icin kullanici oraya gecip geri donmeyi unutuyordu -- npm bu kez
   package.json bulamadigindan sikayet ediyordu. Yonergeyi duzeltmek yerine
   adimi ortadan kaldirmak daha iyi: taslaklar dahil derlemek zaten her zaman
   dogru olan sey, cunku /ops bir taslak.

   Kontrol dist/index.html'e degil dist/ops/index.html'e bakiyor. Ilki her
   zaman var; ikincisi ise DRAFT_SLUGS ile bir dagitim yapildiktan sonra
   olmuyor, cunku o mod taslaklari tahmin edilemez bir adla yaziyor. Yani
   masayi acmadan once yayina bir sey gonderilmisse sayfa kayboluyordu. */
{
  /* Her aciliste deriliyor, "dosya yoksa" degil. Sayfa degistiginde masa
     eski surumu sunmaya devam ediyordu ve bu, degisikligin gelmedigini
     degil kodun bozuk oldugunu dusundurtuyordu. On bes saniye, bir kez. */
  console.log("\nBuilding the desk page...");
  const r = spawnSync("python", ["build.py"], {
    cwd: SITE_DIR, stdio: "inherit", shell: true,
    env: { ...process.env, INCLUDE_DRAFTS: "1", PYTHONIOENCODING: "utf-8",
           DIST_DIR: path.resolve(DIST) },
  });
  if (r.status !== 0) {
    console.error("\nCould not build the site. Run it yourself and see why:");
    console.error(`    cd "${path.resolve(SITE_DIR)}"`);
    console.error("    INCLUDE_DRAFTS=1 python build.py\n");
    process.exit(1);
  }
}

server.listen(PORT, "127.0.0.1", () => {
  console.log(`\n  Planting desk   http://localhost:${PORT}/ops/`);
  console.log(`  Beta testers    http://localhost:${PORT}/ops-beta/`);
  console.log(`  serving         ${path.resolve(DIST)}`);
  console.log(`  arweave key     ${fs.existsSync(SOLANA_KEY) ? SOLANA_KEY : "none — uploads skipped"}`);
  console.log(`\n  Listening on 127.0.0.1 only. Ctrl+C to stop.\n`);
});
