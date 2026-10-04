/**
 * Turning a Didit verification result into the review our rules take
 * (src/eligibility.ts). Pure: no network; scripts/kyc.ts fetches and acts.
 *
 * WHAT IS READ, AND WHAT IS NOT KEPT
 * ----------------------------------
 * Didit's decision carries names, document numbers and image links. Only
 * four things are taken from it: the date of birth (for the age), the
 * document's issuing country and nationality, the IP country (for the closed
 * countries), and the sanctions screening. None of them is written anywhere:
 * the attestation carries two booleans, and the session is deleted at Didit
 * once it is decided (kyc.ts). What stays on this machine is a one-way
 * fingerprint of the document number, so one person cannot join with two
 * wallets.
 *
 * WHICH COUNTRY
 * -------------
 * The rules close countries of residence, and a document says where it was
 * issued, not where its holder lives. So every country we can see — issuing
 * state, nationality, IP — is checked, and the most closed one decides: a US
 * passport, or a US address on the wire, closes the work rewards even with a
 * German residence. A VPN or Tor connection hides the one signal of where the
 * person is, so it is not decided automatically; the operator looks.
 *
 * Anything that is not a clear yes or a clear no waits: a session in review,
 * a liveness check not approved, a country code this table does not know.
 */
import { createHash } from "node:crypto";

import { CLOSED_TO_ALL, CLOSED_TO_HOLDING, type Review } from "./eligibility.ts";

/** ISO 3166-1 alpha-3 → alpha-2. Didit gives documents' countries in alpha-3. */
const A3 =
  "AFG AF ALA AX ALB AL DZA DZ ASM AS AND AD AGO AO AIA AI ATA AQ ATG AG ARG AR ARM AM ABW AW AUS AU AUT AT AZE AZ " +
  "BHS BS BHR BH BGD BD BRB BB BLR BY BEL BE BLZ BZ BEN BJ BMU BM BTN BT BOL BO BES BQ BIH BA BWA BW BVT BV BRA BR " +
  "IOT IO BRN BN BGR BG BFA BF BDI BI CPV CV KHM KH CMR CM CAN CA CYM KY CAF CF TCD TD CHL CL CHN CN CXR CX CCK CC " +
  "COL CO COM KM COG CG COD CD COK CK CRI CR CIV CI HRV HR CUB CU CUW CW CYP CY CZE CZ DNK DK DJI DJ DMA DM DOM DO " +
  "ECU EC EGY EG SLV SV GNQ GQ ERI ER EST EE SWZ SZ ETH ET FLK FK FRO FO FJI FJ FIN FI FRA FR GUF GF PYF PF ATF TF " +
  "GAB GA GMB GM GEO GE DEU DE GHA GH GIB GI GRC GR GRL GL GRD GD GLP GP GUM GU GTM GT GGY GG GIN GN GNB GW GUY GY " +
  "HTI HT HMD HM VAT VA HND HN HKG HK HUN HU ISL IS IND IN IDN ID IRN IR IRQ IQ IRL IE IMN IM ISR IL ITA IT JAM JM " +
  "JPN JP JEY JE JOR JO KAZ KZ KEN KE KIR KI PRK KP KOR KR KWT KW KGZ KG LAO LA LVA LV LBN LB LSO LS LBR LR LBY LY " +
  "LIE LI LTU LT LUX LU MAC MO MDG MG MWI MW MYS MY MDV MV MLI ML MLT MT MHL MH MTQ MQ MRT MR MUS MU MYT YT MEX MX " +
  "FSM FM MDA MD MCO MC MNG MN MNE ME MSR MS MAR MA MOZ MZ MMR MM NAM NA NRU NR NPL NP NLD NL NCL NC NZL NZ NIC NI " +
  "NER NE NGA NG NIU NU NFK NF MKD MK MNP MP NOR NO OMN OM PAK PK PLW PW PSE PS PAN PA PNG PG PRY PY PER PE PHL PH " +
  "PCN PN POL PL PRT PT PRI PR QAT QA REU RE ROU RO RUS RU RWA RW BLM BL SHN SH KNA KN LCA LC MAF MF SPM PM VCT VC " +
  "WSM WS SMR SM STP ST SAU SA SEN SN SRB RS SYC SC SLE SL SGP SG SXM SX SVK SK SVN SI SLB SB SOM SO ZAF ZA SGS GS " +
  "SSD SS ESP ES LKA LK SDN SD SUR SR SJM SJ SWE SE CHE CH SYR SY TWN TW TJK TJ TZA TZ THA TH TLS TL TGO TG TKL TK " +
  "TON TO TTO TT TUN TN TUR TR TKM TM TCA TC TUV TV UGA UG UKR UA ARE AE GBR GB USA US UMI UM URY UY UZB UZ VUT VU " +
  "VEN VE VNM VN VGB VG VIR VI WLF WF ESH EH YEM YE ZMB ZM ZWE ZW XKX XK";
export const ALPHA3: Readonly<Record<string, string>> = Object.fromEntries(
  A3.split(" ").reduce<[string, string][]>((acc, v, i, a) => (i % 2 === 0 ? [...acc, [v, a[i + 1]]] : acc), []),
);

/** The parts of Didit's decision (GET /v3/session/{id}/decision/) that are read. */
export interface DiditDecision {
  session_id: string;
  status: string;
  vendor_data?: string | null;
  id_verifications?: {
    status: string; date_of_birth?: string | null; issuing_state?: string | null; nationality?: string | null; document_number?: string | null;
    first_name?: string | null; last_name?: string | null; full_name?: string | null;
  }[] | null;
  liveness_checks?: { status: string }[] | null;
  face_matches?: { status: string }[] | null;
  aml_screenings?: { status: string; total_hits?: number | null }[] | null;
  ip_analyses?: { ip_country_code?: string | null; is_vpn_or_tor?: boolean | null }[] | null;
}

export type DiditOutcome =
  | { kind: "decided"; review: Review; countries: string[]; fingerprint: string; person: string }
  | { kind: "declined"; why: string }
  | { kind: "wait"; why: string };

/** One-way fingerprint of a document, salted with a secret kept in .env, so the file holding it reveals nothing. */
export function documentFingerprint(salt: string, issuingState: string, number: string): string {
  if (salt.length < 16) throw new Error("DIDIT_SALT must be at least 16 characters");
  return createHash("sha256").update(`${salt}|${issuingState.toUpperCase()}|${number.replace(/\s+/g, "").toUpperCase()}`).digest("hex");
}

/**
 * One-way fingerprint of the person: name and date of birth, salted like the
 * document's. A second document of the same person (an ID card, then a
 * passport) has another number but the same name and birth date, so this is
 * what catches one person joining with two wallets on two documents
 * (4 Oct 2026). The name is reduced to sorted letter-only words without
 * accents, so "Kaan Efe" and "EFE KAAN", or "Açıkyıldız" and "ACIKYILDIZ",
 * give the same fingerprint. Two different people can share a name and a
 * birth date: a match is shown to the operator, never acted on by itself.
 */
export function personFingerprint(salt: string, name: string, birthDate: string): string {
  if (salt.length < 16) throw new Error("DIDIT_SALT must be at least 16 characters");
  const words = name
    .replace(/ı/g, "i").replace(/İ/g, "I")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toUpperCase().split(/[^A-Z]+/).filter(Boolean).sort();
  if (!words.length) throw new Error("no name was read from the document");
  return createHash("sha256").update(`${salt}|person|${words.join(" ")}|${birthDate}`).digest("hex");
}

const approved = (list: { status: string }[] | null | undefined) => !!list?.length && list.every((x) => x.status === "Approved");

export function reviewFromDidit(d: DiditDecision, wallet: string, now: number, salt: string): DiditOutcome {
  // The session was opened for one wallet; its result cannot be used for another.
  if (d.vendor_data !== wallet) throw new Error(`session ${d.session_id} was made for ${d.vendor_data ?? "no wallet"}, not ${wallet}`);

  if (d.status === "Declined") return { kind: "declined", why: "Didit declined the verification" };
  if (d.status !== "Approved") return { kind: "wait", why: `session is "${d.status}"` };

  const id = d.id_verifications?.[0];
  if (!id || id.status !== "Approved") return { kind: "wait", why: "the document check is not approved" };
  if (!id.date_of_birth) return { kind: "wait", why: "no date of birth was read from the document" };
  if (!id.issuing_state || !id.document_number) return { kind: "wait", why: "the document's country or number is missing" };
  const name = id.full_name || [id.first_name, id.last_name].filter(Boolean).join(" ");
  if (!/\p{L}/u.test(name)) return { kind: "wait", why: "no name was read from the document" };
  if (!approved(d.liveness_checks)) return { kind: "wait", why: "the liveness check is not approved" };
  if (!approved(d.face_matches)) return { kind: "wait", why: "the face match is not approved" };

  const aml = d.aml_screenings ?? [];
  if (!aml.length) return { kind: "wait", why: "no sanctions screening in this session: add AML to the Didit workflow" };
  /* Didit's status, not its hit count, is the answer: total_hits includes the
     false positives it has already set aside (a common name matches someone on
     a list). The workflow sends any possible match with a risk score from 68
     up — sanctions 100, crime 85, PEP 70 — to review (set 3 Oct 2026), and a
     review waits for the operator here. */
  if (aml.some((a) => a.status === "In Review")) return { kind: "wait", why: "the sanctions screening is in review: look at the hits in the Didit console and decide" };
  if (aml.some((a) => a.status !== "Approved" && a.status !== "Declined")) return { kind: "wait", why: "the sanctions screening has not finished" };
  const screeningHit = aml.some((a) => a.status === "Declined");

  const ip = d.ip_analyses ?? [];
  if (ip.some((x) => x.is_vpn_or_tor)) return { kind: "wait", why: "connected through a VPN or Tor: where the person is cannot be told — decide by hand" };

  const codes: string[] = [];
  for (const a3 of [id.issuing_state, id.nationality]) {
    if (!a3) continue;
    const a2 = ALPHA3[a3.toUpperCase()];
    if (!a2) return { kind: "wait", why: `unknown country code ${a3}` };
    codes.push(a2);
  }
  for (const x of ip) if (x.ip_country_code) codes.push(x.ip_country_code.toUpperCase());

  // The most closed country decides.
  const country = codes.find((c) => CLOSED_TO_ALL.includes(c)) ?? codes.find((c) => CLOSED_TO_HOLDING.includes(c)) ?? ALPHA3[id.issuing_state.toUpperCase()];

  return {
    kind: "decided",
    review: { country, birthDate: id.date_of_birth, screeningHit, approvedAt: now },
    countries: [...new Set(codes)],
    fingerprint: documentFingerprint(salt, id.issuing_state, id.document_number),
    person: personFingerprint(salt, name, id.date_of_birth),
  };
}
