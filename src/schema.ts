/**
 * The Proof-of-Planting batch record.
 *
 * A batch is one planting event: some number of trees, in one place, on one
 * day, with the evidence that it happened. The record is published as JSON;
 * its canonical hash is anchored on Solana. Verification means re-deriving
 * that hash from the published file and the published evidence.
 *
 * The schema is deliberately small. Every field here is something a verifier
 * can check against the physical world or against a file they can download.
 * Fields that would only ever be taken on trust do not belong in it.
 */

export const SCHEMA_ID = "proof-of-planting/v1" as const;

/**
 * `document` is the catch-all for paper a partner hands over that is none of
 * the others: a land tenure agreement, a pre-planting baseline survey, a
 * management plan. Those matter because some of them cannot be produced after
 * the fact — nobody can survey the carbon a site held before trees went into
 * it once they are already there — and because a credit programme, if this
 * project ever runs one, would need exactly them. They are hashed and stored
 * like any other evidence rather than kept in a folder somewhere.
 */
export type EvidenceKind = "photo" | "certificate" | "invoice" | "video" | "document";

export interface Evidence {
  /** What this file is. */
  type: EvidenceKind;
  /** Lowercase hex sha256 of the file's bytes. */
  sha256: string;
  /** Where the file can currently be fetched. May change; the hash may not. */
  uri: string;
  /** Optional human note, e.g. "after planting, north edge of site". */
  caption?: string;
  /** Optional capture time, ISO 8601. */
  capturedAt?: string;
}

export interface Location {
  /** Decimal degrees, WGS 84. */
  lat: number;
  lon: number;
  /**
   * How precisely the coordinate identifies the planting.
   *
   * `site` is the honest default: one coordinate for the whole planting area.
   * Claiming `tree` precision means every tree really was individually
   * located, which is rarely true and should not be asserted casually.
   */
  precision: "tree" | "plot" | "site" | "region";
  /** Optional free-text description of the area. */
  description?: string;
}

export interface Partner {
  name: string;
  /** What they actually did. Not an endorsement claim. */
  role: "planting" | "verification" | "funding" | "land";
  url?: string;
}

/**
 * What a record asserts.
 *
 * Money moving and trees existing are different events, and a partner receipt
 * usually merges them. Our first purchase through a planting platform is dated
 * the day we paid and says twelve trees, but its own footnote allows that the
 * sponsorship may correspond to a tree planted in a later season — and the
 * project's update puts those mangroves in the ground months afterwards.
 * Written as a planting it would have been untrue on the day it was made.
 *
 * A record with no `kind` is a planting. Every record written before this
 * existed is one, and their hashes are anchored, so the default has to keep
 * meaning what they already meant.
 */
export type RecordKind = "planting" | "sponsorship" | "credit";

export interface BatchRecord {
  schema: typeof SCHEMA_ID;
  /** Stable identifier, unique per issuer. e.g. "SAP-2026-001". */
  batchId: string;
  /** Defaults to "planting" when absent. See {@link RecordKind}. */
  kind?: RecordKind;
  /** Number of trees in this batch — planted, or funded and not yet planted. */
  treeCount: number;
  /** Scientific or common name. */
  species: string;
  /** Planting date, ISO 8601 (YYYY-MM-DD). Plantings only; a sponsorship may not carry one. */
  plantedAt?: string;
  /** Date the money moved, ISO 8601. Sponsorships only. */
  fundedAt?: string;
  /**
   * Planting batch ids whose carbon this credit was issued against. Credits only.
   *
   * A credit record plants nothing and takes no tree out of the counter -- the
   * trees are in the ground and stay counted. What it moves is the
   * *absorption*: once a buyer holds the credit, that carbon is theirs, and
   * 13.3 measures our benchmark against trees whose carbon is still ours.
   * Counting it on both sides is the double count this whole design refuses.
   *
   * The link is a field rather than prose for the same reason `fulfils` is: a
   * reconciliation can subtract what it can see, and cannot subtract what
   * somebody wrote in a note.
   */
  drawsFrom?: string[];
  /**
   * May a credit be issued against these trees? Plantings only, default **false**.
   *
   * 13.4 confines credits to plantings that were never sold as certificates:
   * a buyer funded that tree, so its carbon is not ours to sell as well. The
   * document said so and nothing enforced it -- a credit could name any batch,
   * including one whose certificates are already in buyers' wallets.
   *
   * The default is false and has to be, in both directions. Every record
   * anchored before this field existed is certificate-funded, and their hashes
   * cannot change; a default of true would have made all of them creditable
   * retroactively. And a planting that forgets to set it stays uncreditable,
   * which is the failure that costs us rather than the one that flatters us.
   */
  creditable?: boolean;
  /** Registry the credit was issued in, and its reference there. Credits only. */
  registry?: { name: string; reference: string; url?: string };
  /** Date the credit was issued, ISO 8601. Credits only. */
  issuedAt?: string;
  /**
   * Sponsorship batch ids this planting discharges. Plantings only.
   *
   * Prose in `notes` cannot be checked by anything. A field can: with the link
   * written down, a reconciliation can see that trees promised in September and
   * planted in November are the same trees, and refuse to count them twice.
   * Without it the safe reading and the flattering reading are both available,
   * which is how a counter drifts upward without anyone deciding it should.
   */
  fulfils?: string[];
  /**
   * Are these trees a share of a larger planting rather than a planting of
   * their own?
   *
   * Twelve mangroves inside a five-hundred-thousand-tree project cannot be
   * pointed at. The partner has photographs of the site and none of them are
   * of our twelve, and no amount of asking will produce one — the trees are
   * not distinguishable even to the people who planted them.
   *
   * Set it and the batch can never rise above `allocated`. That direction is
   * deliberate: this is the one field here a person fills in by judgement, so
   * getting it wrong must cost us the benefit of the doubt rather than hand it
   * to us. See {@link evidenceTier}.
   */
  allocated?: boolean;
  /** Required for a planting. A sponsorship often does not know the site yet. */
  location?: Location;
  /** Who did what. May be empty for self-documented plantings. */
  partners: Partner[];
  /** At least one item; a record with no evidence proves nothing. */
  evidence: Evidence[];
  /** Optional note from the issuer. */
  notes?: string;
}

const HEX64 = /^[0-9a-f]{64}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EVIDENCE_KINDS: readonly EvidenceKind[] = ["photo", "certificate", "invoice", "video", "document"];
const PRECISIONS: readonly Location["precision"][] = ["tree", "plot", "site", "region"];
const ROLES: readonly Partner["role"][] = ["planting", "verification", "funding", "land"];

export class ValidationError extends Error {
  // Written out rather than declared as a constructor parameter property:
  // Node runs these files by stripping types, which cannot desugar that form.
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`invalid batch record:\n  - ${problems.join("\n  - ")}`);
    this.name = "ValidationError";
    this.problems = problems;
  }
}

/**
 * Check a record and return the problems found, rather than throwing on the
 * first one — someone assembling a batch by hand wants the whole list.
 */
export function validate(record: unknown): string[] {
  const p: string[] = [];
  if (typeof record !== "object" || record === null) return ["record must be an object"];
  const r = record as Partial<BatchRecord>;

  if (r.schema !== SCHEMA_ID) p.push(`schema must be "${SCHEMA_ID}"`);

  if (typeof r.batchId !== "string" || !r.batchId.trim()) {
    p.push("batchId must be a non-empty string");
  } else if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(r.batchId)) {
    /* The same characters the anchor memo can carry (src/anchor.ts): an id
       outside them could be published but never anchored. It also becomes a
       file name (records/<batchId>.json), so a slash or ".." must not get in. */
    p.push("batchId may hold only letters, digits and . _ : - (at most 64, starting with a letter or digit)");
  }

  if (!Number.isInteger(r.treeCount) || (r.treeCount as number) < 1) {
    p.push("treeCount must be a positive integer");
  }

  if (typeof r.species !== "string" || !r.species.trim()) {
    p.push("species must be a non-empty string");
  }

  const kind: RecordKind = r.kind ?? "planting";
  if (kind !== "planting" && kind !== "sponsorship" && kind !== "credit") {
    p.push('kind must be "planting", "sponsorship" or "credit"');
  }

  const checkDate = (field: "plantedAt" | "fundedAt" | "issuedAt") => {
    const v = r[field];
    if (typeof v !== "string" || !ISO_DATE.test(v)) {
      p.push(`${field} must be an ISO date (YYYY-MM-DD)`);
    } else if (Number.isNaN(Date.parse(v))) {
      p.push(`${field} is not a real date: ${v}`);
    }
  };

  if (kind === "credit") {
    /* A credit is issued against trees that already exist. It plants nothing,
       so the same refusal a sponsorship gets applies here for the same reason. */
    checkDate("issuedAt");
    if (r.plantedAt !== undefined) {
      p.push("a credit record cannot carry plantedAt: it issues against trees already planted");
    }
    if (r.fundedAt !== undefined) {
      p.push("fundedAt belongs to a sponsorship record, not a credit");
    }

    /* Without this the subtraction in 13.3 has nothing to subtract from, and
       the credit would be a claim with no stated origin. */
    if (!Array.isArray(r.drawsFrom) || r.drawsFrom.length === 0) {
      p.push("a credit must say which planting batches it draws on: drawsFrom");
    } else {
      r.drawsFrom.forEach((id: unknown, i: number) => {
        if (typeof id !== "string" || id.trim() === "") {
          p.push(`drawsFrom[${i}] must be a non-empty batch id`);
        } else if (id === r.batchId) {
          p.push("a credit cannot draw on itself");
        }
      });
      if (new Set(r.drawsFrom).size !== r.drawsFrom.length) {
        p.push("drawsFrom lists the same planting twice");
      }
    }

    const reg = r.registry as { name?: unknown; reference?: unknown } | undefined;
    if (!reg || typeof reg.name !== "string" || reg.name.trim() === ""
        || typeof reg.reference !== "string" || reg.reference.trim() === "") {
      p.push("a credit must name its registry and its reference there");
    }
  } else if (kind === "sponsorship") {
    checkDate("fundedAt");
    /* Not "should not" but cannot. A sponsorship carrying a planting date
       would be the exact claim this record type exists to avoid making, so
       the validator refuses it rather than trusting whoever fills the form. */
    if (r.plantedAt !== undefined) {
      p.push("a sponsorship record cannot carry plantedAt: nothing has been planted");
    }
  } else {
    checkDate("plantedAt");
    if (r.fundedAt !== undefined) {
      p.push("fundedAt belongs to a sponsorship record, not a planting");
    }
  }

  if (kind !== "planting" && r.creditable !== undefined) {
    p.push(`creditable belongs to a planting, not a ${kind}`);
  }
  if (r.creditable !== undefined && typeof r.creditable !== "boolean") {
    p.push("creditable must be true or false");
  }

  if (kind !== "credit") {
    for (const f of ["drawsFrom", "registry", "issuedAt"] as const) {
      if (r[f] !== undefined) {
        p.push(`${f} belongs to a credit record, not a ${kind}`);
      }
    }
  }

  if (r.fulfils !== undefined) {
    if (kind === "sponsorship") {
      p.push("fulfils belongs to a planting: a sponsorship discharges nothing");
    } else if (!Array.isArray(r.fulfils) || r.fulfils.length === 0) {
      p.push("fulfils must be a non-empty array of sponsorship batch ids");
    } else {
      r.fulfils.forEach((id, i) => {
        if (typeof id !== "string" || !id.trim()) {
          p.push(`fulfils[${i}] must be a non-empty batch id`);
        } else if (id === r.batchId) {
          p.push("a record cannot discharge itself");
        }
      });
      if (new Set(r.fulfils).size !== r.fulfils.length) {
        p.push("fulfils lists the same sponsorship twice");
      }
    }
  }

  /* A sponsorship may say where the trees are meant to go, and saying so is
     worth doing: the record is immutable, so if the partner later plants
     somewhere else the two records sit side by side and show that the story
     changed. What it cannot do is claim to know the spot. Nothing is planted,
     so there is no tree to locate and no plot to point at — site is as fine as
     an intention gets, and region is usually the truth. */
  if (kind === "sponsorship" && r.location !== undefined) {
    const prec = r.location?.precision;
    if (prec === "tree" || prec === "plot") {
      p.push(
        `a sponsorship cannot claim ${prec} precision: nothing has been planted yet` +
        " — use site or region",
      );
    }
  }

  const loc = r.location;
  if (loc === undefined && (kind === "sponsorship" || kind === "credit")) {
    /* The site is often undecided when the money moves. Saying so beats
       writing the project's headline coordinate, which in our own first case
       would have put mangroves in a mountain forest a hundred km inland.
       A credit has no site of its own either: it points at the plantings in
       `drawsFrom`, and those carry the coordinates. */
  } else if (typeof loc !== "object" || loc === null) {
    p.push("location is required for a planting");
  } else {
    if (typeof loc.lat !== "number" || loc.lat < -90 || loc.lat > 90) {
      p.push("location.lat must be a number between -90 and 90");
    }
    if (typeof loc.lon !== "number" || loc.lon < -180 || loc.lon > 180) {
      p.push("location.lon must be a number between -180 and 180");
    }
    if (!PRECISIONS.includes(loc.precision)) {
      p.push(`location.precision must be one of ${PRECISIONS.join(", ")}`);
    }
  }

  if (r.partners === undefined && kind === "credit") {
    /* A credit has no planting partner. The parties that matter are the
       registry, which is its own required field, and the plantings it draws
       on, which carry their own partners. */
  } else if (!Array.isArray(r.partners)) {
    p.push("partners must be an array (empty is allowed)");
  } else {
    r.partners.forEach((partner, i) => {
      if (typeof partner?.name !== "string" || !partner.name.trim()) {
        p.push(`partners[${i}].name must be a non-empty string`);
      }
      if (!ROLES.includes(partner?.role)) {
        p.push(`partners[${i}].role must be one of ${ROLES.join(", ")}`);
      }
    });

    /* Whoever planted cannot be whoever verified.
       ------------------------------------------
       Section 9.2 says no proof, no tree. But a record naming the same
       organisation as both planter and verifier is not proof of anything —
       it is one party agreeing with itself, which is the failure the
       voluntary carbon market is criticised for in Section 2.1.

       Stating the rule in a document makes it a promise. Enforcing it here
       makes it a condition: a record that breaks it cannot be published, so
       no certificate can ever be minted against it.

       This bites us first. When our own team plants, we cannot also be the
       verifier — we either bring in an independent one, or we say plainly
       that nobody independent checked. Both are honest; claiming a
       verification we performed on ourselves is not. */
    const named = (role: Partner["role"]) =>
      new Set(
        r.partners
          .filter((x: Partner) => x?.role === role && typeof x?.name === "string")
          .map((x: Partner) => x.name.trim().toLowerCase()),
      );
    const planters = named("planting");
    const both = [...named("verification")].filter((n) => planters.has(n));
    if (both.length) {
      p.push(
        `partners: ${both.join(", ")} is listed as both planter and verifier — ` +
        `a planting cannot be verified by whoever carried it out`,
      );
    }
  }

  if (!Array.isArray(r.evidence) || r.evidence.length === 0) {
    p.push("evidence must be a non-empty array — a record with no evidence proves nothing");
  } else {
    r.evidence.forEach((e, i) => {
      if (!EVIDENCE_KINDS.includes(e?.type)) {
        p.push(`evidence[${i}].type must be one of ${EVIDENCE_KINDS.join(", ")}`);
      }
      if (typeof e?.sha256 !== "string" || !HEX64.test(e.sha256)) {
        p.push(`evidence[${i}].sha256 must be 64 lowercase hex characters`);
      }
      if (typeof e?.uri !== "string" || !e.uri.trim()) {
        p.push(`evidence[${i}].uri must be a non-empty string`);
      }
    });

    /* A planting has to show a photograph of the site: that is the thing a
       stranger can look at. A sponsorship cannot — nothing has been planted
       to photograph — so what it must show instead is the paper that proves
       the money moved. Each kind is held to the evidence it can actually
       have, rather than to a rule one of them can only fail. */
    if ((r.kind ?? "planting") === "sponsorship") {
      if (!r.evidence.some((e) => e?.type === "certificate" || e?.type === "invoice")) {
        p.push("a sponsorship must include a certificate or an invoice");
      }
    }
    /* A planting used to be rejected without a photograph. Most partner work
       cannot produce one — our trees are a share of somebody else's planting
       and no photograph of that share exists — so the rule did not raise the
       standard, it made those batches unpublishable. Unpublishable is worse
       than graded: it hides them.

       This is a relaxation and worth naming as one. What replaces it is
       evidenceTier, which reads what is actually here and says so, and a
       counter that reports the grades apart instead of adding them up. */
  }

  return p;
}

/**
 * How well a planting is evidenced — computed, never assigned.
 *
 * Section 13.2 asked for the full chain plus a partner certificate before a
 * tree could be counted, which is unreachable for most partner work: our trees
 * are usually a share of somebody else's planting, and a share has no
 * photograph of its own. The choice was between a rule nobody could meet and
 * one that let a batch we watched being planted count the same as a receipt.
 *
 * So batches are graded instead of gated, and the counter reports the grades
 * separately rather than adding them up. Anyone is free to add them; the point
 * is that we do not.
 *
 *   witnessed   evidence belongs to this batch, and somebody independent of
 *               the planter was there — with a photograph to show for it
 *   documented  evidence names this batch: our count, our site, our date.
 *               Nobody independent checked
 *   allocated   our trees are a share of a larger planting. The evidence is
 *               that site's, not our units'
 *
 * Every input is a fact already in the record except `allocated`, which is a
 * judgement — and one that can only lower the grade, never raise it.
 *
 * WHAT "INDEPENDENT" CAN AND CANNOT SEE
 * -------------------------------------
 * Independence is decided by comparing names, and two names are cheap. Our own
 * devnet batch SAP-2026-08-30 grades as witnessed on the strength of "Sapling
 * Network" planting and "Sapling Community" verifying, which is one party
 * wearing two coats. Nothing in a string comparison can catch that.
 *
 * What makes the grade mean anything is not the check, it is that the names are
 * published: a reader who knows the second name is also us can see it, and say
 * so. The check keeps an honest issuer honest; publication is what keeps a
 * dishonest one visible. Stating that plainly is better than implying the
 * comparison is doing work it cannot do.
 */
export type EvidenceTier = "witnessed" | "documented" | "allocated";

export function evidenceTier(record: BatchRecord): EvidenceTier | null {
  /* A sponsorship has no planting to grade. Returning a tier for one would
     invite it into a count it has no business being in. */
  if ((record.kind ?? "planting") !== "planting") return null;

  if (record.allocated) return "allocated";

  /* A coordinate for a whole region cannot single out our trees, which is the
     same problem `allocated` names, arrived at from the record itself. */
  const precision = record.location?.precision;
  if (!precision || precision === "region") return "allocated";

  const named = (role: Partner["role"]) =>
    new Set(
      (record.partners ?? [])
        .filter((x) => x?.role === role && typeof x?.name === "string")
        .map((x) => x.name.trim().toLowerCase()),
    );
  const planters = named("planting");
  const independent = [...named("verification")].some((v) => !planters.has(v));
  const hasPhoto = (record.evidence ?? []).some((e) => e?.type === "photo");

  return independent && hasPhoto ? "witnessed" : "documented";
}

/**
 * Does this record put trees into the public counter?
 *
 * Only a planting does. A sponsorship is money that has moved and nothing
 * more, and Section 13.2 says the counter carries verified plantings — so the
 * question is asked here, once, rather than left to each caller to remember.
 * The Tree-Nation purchase is the case that made this concrete: paid on
 * 5 September, planted in November, and counting it in September would have
 * been the ordinary kind of overstatement nobody sets out to make.
 */
export function countsAsPlanted(record: Pick<BatchRecord, "kind">): boolean {
  return (record.kind ?? "planting") === "planting";
}

/** Throwing form of {@link validate}, for call sites that cannot continue. */
export function assertValid(record: unknown): asserts record is BatchRecord {
  const problems = validate(record);
  if (problems.length > 0) throw new ValidationError(problems);
}
