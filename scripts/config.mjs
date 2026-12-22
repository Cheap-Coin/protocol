// Decodes a Meteora Dynamic Bonding Curve config and compares published records with it.
//
// This is a second decoder. It is written from Meteora's source and shares no code with the app, so a mistake in
// one of them shows up as a difference. It needs Node and nothing else.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";

export const CHEAP = "Fj5rB1Y94QwDmuB6RVQYCe7prGmD21GgWuMg5BNYpump";
export const PROGRAM = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const CLUSTERS = {
  mainnet: { rpc: "https://api.mainnet-beta.solana.com", genesis: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" },
  devnet: { rpc: "https://api.devnet.solana.com", genesis: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" },
};

/**
 * Field order of PoolConfig, with nested structs written out. A bare number skips that many bytes.
 * https://github.com/MeteoraAg/dynamic-bonding-curve/blob/3bde880003183cdbf8ce7fd9444cd04d43ca29d1/programs/dynamic-bonding-curve/src/state/config.rs#L585
 */
export const LAYOUT = [
  8, // discriminator
  ["quoteMint", "key"], ["feeClaimer", "key"], ["leftoverReceiver", "key"],
  ["openingFee", "u64"], ["feePeriodLength", "u64"], ["feeStep", "u64"], ["feePeriods", "u16"], ["feeMode", "u8"], 5,
  ["dynamicFee", "u8"], 47,
  32, // pool shares released over time, which is none of them when all are locked
  16, // transfer fees, which only Token-2022 has
  ["feesIn", "u8"], ["migrationOption", "u8"], ["activationType", "u8"], ["decimals", "u8"], 1, ["tokenType", "u8"], ["quoteType", "u8"],
  ["platformLocked", "u8"], 1, ["creatorLocked", "u8"], 1,
  ["poolFeeOption", "u8"], ["fixedSupply", "u8"], ["creatorFeeShare", "u8"], ["updateAuthority", "u8"],
  ["graduationFeePercent", "u8"], 8,
  ["coinsForSale", "u64"], ["target", "u64"], ["coinsForPool", "u64"], ["graduationSqrtPrice", "u128"],
  ["setAsidePerPeriod", "u64"], 24, ["setAsideAtOnce", "u64"], 8,
  ["supply", "u64"], ["supplyAfterGraduation", "u64"],
  ["poolFeesIn", "u8"], ["poolDynamicFee", "u8"], ["poolFeeBps", "u16"], ["poolFeeMode", "u8"], ["cheapFirstBuy", "u8"], 2,
  ["launchCharge", "u64"], 16, ["openingSqrtPrice", "u128"],
  ...Array.from({ length: 20 }, (_, at) => [[`sqrtPrice${at}`, "u128"], [`liquidity${at}`, "u128"]]).flat(),
];
const SIZES = { key: 32, u8: 1, u16: 2, u64: 8, u128: 16 };
const sizeOf = (field) => (Array.isArray(field) ? SIZES[field[1]] : field);
export const ACCOUNT_SIZE = LAYOUT.reduce((sum, field) => sum + sizeOf(field), 0);

const anchorId = (name) => createHash("sha256").update(name).digest().subarray(0, 8);
const ACCOUNT_ID = anchorId("account:PoolConfig");
const CREATE_IDS = ["create_config", "create_config2"].map((name) => anchorId(`global:${name}`));

/**
 * What every CheapCoin launch promises. A config that breaks one is refused instead of described, because its
 * figures alone would hide what is different about it.
 */
const PROMISES = [
  ["Coins are standard Solana tokens with 6 decimals.", (c) => c.tokenType === 0 && c.quoteType === 0 && c.decimals === 6],
  ["The supply is fixed.", (c) => c.fixedSupply === 1 && c.supply > 0n && c.supply === c.supplyAfterGraduation],
  ["Nobody can change a coin's name, ticker, picture or supply after launch.", (c) => c.updateAuthority === 1],
  ["No coins are set aside for later.", (c) => c.setAsidePerPeriod === 0n && c.setAsideAtOnce === 0n],
  ["At most 1% of the supply is left over for one wallet.", (c) => leftOver(c) >= 0n && leftOver(c) * 100n <= c.supply],
  ["Trading fees are taken in the token that prices the coins.", (c) => c.feesIn === 0],
  ["The trading fee does not depend on the market or on the size of a trade.", (c) => c.dynamicFee === 0 && c.feeMode <= 1],
  ["There is a target, and reaching it opens a DAMM v2 pool.", (c) => c.target > 0n && c.migrationOption === 1],
  ["Neither the platform nor the creator takes any of the money raised.", (c) => c.graduationFeePercent === 0],
  ["All of the pool's liquidity is locked for good.", (c) => c.creatorLocked + c.platformLocked === 100],
  ["The pool's fee does not depend on the coin's value, and none of it goes back into the pool.", (c) => c.poolFeeOption <= 6 && c.poolFeeMode <= 1 && c.poolFeesIn <= 1],
];
const leftOver = (c) => c.supply - c.coinsForSale - c.coinsForPool;

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes) {
  let number = BigInt("0x" + (Buffer.from(bytes).toString("hex") || "0"));
  let text = "";
  for (; number > 0n; number /= 58n) text = ALPHABET[Number(number % 58n)] + text;
  for (const byte of bytes) {
    if (byte !== 0) break;
    text = "1" + text;
  }
  return text;
}
export function fromBase58(text) {
  let number = 0n;
  for (const letter of text) number = number * 58n + BigInt(ALPHABET.indexOf(letter));
  const hex = number ? number.toString(16) : "";
  return Buffer.concat([Buffer.alloc(/^1*/.exec(text)[0].length), Buffer.from(hex.padStart(hex.length + (hex.length % 2), "0"), "hex")]);
}

function decode(data) {
  const fields = {};
  let at = 0;
  for (const field of LAYOUT) {
    const bytes = data.subarray(at, (at += sizeOf(field)));
    if (!Array.isArray(field)) continue;
    const [name, type] = field;
    const number = () => BigInt("0x" + Buffer.from(bytes).reverse().toString("hex"));
    fields[name] = type === "key" ? base58(bytes) : type === "u8" || type === "u16" ? Number(number()) : number();
  }
  return fields;
}

const coins = (raw) => Number(raw) / 1e6;
/** Fees are stored in billionths. Four decimals are finer than any fee anyone sets. */
const feePercent = (numerator) => Number((numerator / 1e7).toFixed(4));
/** Coins and the token that prices them both have 6 decimals, so the raw price is also the price of one coin. */
const priceOf = (sqrtPrice) => (Number(sqrtPrice) / 2 ** 64) ** 2;

/** Turns a config account into the figures a person can check. */
export function describe(data, owner) {
  if (owner !== PROGRAM || data.length !== ACCOUNT_SIZE || !data.subarray(0, 8).equals(ACCOUNT_ID))
    throw new Error("This account is not a Meteora Dynamic Bonding Curve config.");
  const c = decode(data);
  const broken = PROMISES.filter(([, kept]) => !kept(c)).map(([promise]) => promise);
  if (broken.length) throw new Error(`This config breaks what CheapCoin promises:\n  ${broken.join("\n  ")}`);

  const [opening, step] = [Number(c.openingFee), Number(c.feeStep)];
  const settled = c.feeMode === 0 ? opening - c.feePeriods * step : opening * (1 - step / 10_000) ** c.feePeriods;
  const wholeSupply = (sqrtPrice) => Number((priceOf(sqrtPrice) * coins(c.supply)).toFixed(6));
  const custom = c.poolFeeOption === 6;
  return {
    sha256: createHash("sha256").update(data).digest("hex"),
    quoteMint: c.quoteMint,
    feeClaimer: c.feeClaimer,
    leftoverReceiver: c.leftoverReceiver,
    terms: {
      supply: coins(c.supply),
      coinsForSale: coins(c.coinsForSale),
      coinsForPool: coins(c.coinsForPool),
      coinsLeftOver: coins(leftOver(c)),
      targetInQuote: coins(c.target),
      wholeSupplyValueInQuote: { atOpening: wholeSupply(c.openingSqrtPrice), atGraduation: wholeSupply(c.graduationSqrtPrice) },
      tradingFee: {
        percent: feePercent(settled),
        opening: c.feePeriods && step
          ? {
              percent: feePercent(opening),
              steps: c.feePeriods,
              [c.activationType === 0 ? "slotsPerStep" : "secondsPerStep"]: Number(c.feePeriodLength),
              eachStepTakesOff: c.feeMode === 0 ? `${feePercent(step)}% of the trade` : `${step / 100}% of the fee`,
            }
          : null,
        launchBuySkipsOpeningFee: c.cheapFirstBuy === 1,
        sharedPercent: { meteora: 20, creator: (80 * c.creatorFeeShare) / 100, platform: (80 * (100 - c.creatorFeeShare)) / 100 },
      },
      afterGraduation: {
        feePercent: custom ? c.poolFeeBps / 100 : [0.25, 0.3, 1, 2, 4, 6][c.poolFeeOption],
        // Meteora's ready-made pools all add a small fee when the price moves quickly.
        feeRisesOnQuickMoves: !custom || c.poolDynamicFee !== 0,
        feeTakenIn: !custom ? "set by Meteora's ready-made pool" : c.poolFeesIn === 0 ? "the quote token" : "the token the trader receives",
        lockedLiquidityPercent: { creator: c.creatorLocked, platform: c.platformLocked },
      },
      launchChargeSol: Number(c.launchCharge) / 1e9,
    },
    // Each part of the curve ends at a price, and more liquidity makes the price move more slowly.
    curve: Array.from({ length: 20 }, (_, at) => ({ priceInQuote: priceOf(c[`sqrtPrice${at}`]), liquidity: String(c[`liquidity${at}`]) })).filter(
      ({ liquidity }) => liquidity !== "0",
    ),
  };
}

export function connect(cluster, { url = process.env.SOLANA_RPC_URL || CLUSTERS[cluster]?.rpc, send = fetch } = {}) {
  if (!CLUSTERS[cluster]) throw new Error("The cluster must be mainnet or devnet.");
  return async (method, ...params) => {
    const response = await send(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await response.json().catch(() => ({}));
    // The message leaves out the endpoint, whose address may contain a key.
    if (body.result === undefined) throw new Error(`Solana did not answer ${method}: ${body.error?.message ?? `HTTP ${response.status}`}`);
    return body.result;
  };
}

/** Reads one config as finalized. Mainnet configs must be priced in CHEAP unless another token is asked for. */
export async function readRecord({ cluster, config, quote }, rpc = connect(cluster)) {
  const expected = quote ?? (cluster === "mainnet" ? CHEAP : null);
  if (!expected) throw new Error("Name the test token with --quote. CHEAP does not exist on devnet.");
  if ((await rpc("getGenesisHash")) !== CLUSTERS[cluster].genesis) throw new Error("The endpoint is on a different network.");
  const { value } = await rpc("getMultipleAccounts", [config, expected], { encoding: "base64", commitment: "finalized" });
  const [account, mint] = value;
  if (!account) throw new Error("There is no account at this address.");
  const details = describe(Buffer.from(account.data[0], "base64"), account.owner);
  if (details.quoteMint !== expected) throw new Error(`This config is priced in ${details.quoteMint}, not ${expected}.`);
  if (mint?.owner !== TOKEN_PROGRAM || Buffer.from(mint.data[0], "base64")[44] !== 6)
    throw new Error("The quote token must be a standard Solana token with 6 decimals.");
  return { cluster, program: PROGRAM, config, ...details };
}

/** The oldest transaction that names a config should be the one that created it. `differences` makes sure. */
export async function findCreation(config, rpc) {
  let page, first;
  do {
    page = await rpc("getSignaturesForAddress", config, { limit: 1000, before: first?.signature, commitment: "finalized" });
    first = page.at(-1) ?? first;
  } while (page.length === 1000);
  return first ? { signature: first.signature, slot: first.slot } : null;
}

/** Looks for Meteora's own instruction. Sending SOL to the address, or using the config later, does not count. */
function creates(transaction, config) {
  if (!transaction?.meta || transaction.meta.err) return false;
  const inner = (transaction.meta.innerInstructions ?? []).flatMap(({ instructions }) => instructions);
  return [...transaction.transaction.message.instructions, ...inner].some(
    ({ programId, accounts, data }) =>
      programId === PROGRAM && accounts?.[0] === config && CREATE_IDS.some((id) => id.equals(fromBase58(data).subarray(0, 8))),
  );
}

/** Lists every difference between a record and the chain. An empty list means it is right. */
export async function differences(record, rpc = connect(record.cluster)) {
  const { created, note, ...published } = record;
  const actual = await readRecord({ cluster: record.cluster, config: record.config, quote: record.cluster === "devnet" ? record.quoteMint : undefined }, rpc);
  const found = Object.keys({ ...published, ...actual })
    .filter((key) => !isDeepStrictEqual(published[key], actual[key]))
    .map((key) => `${key} is ${JSON.stringify(actual[key])} on Solana, and ${JSON.stringify(published[key])} in the record.`);
  const { signature, slot, ...extra } = created ?? {};
  const transaction = signature
    ? await rpc("getTransaction", signature, { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 1 })
    : null;
  if (!creates(transaction, record.config) || transaction.slot !== slot || Object.keys(extra).length)
    found.push("created should hold the signature and slot of the finalized transaction that created this config, and nothing else.");
  if (note !== undefined && typeof note !== "string") found.push("note should be text.");
  return found;
}

/** Checks every record in a folder. One bad file does not hide the others. */
export async function verifyFolder(folder, open = connect) {
  const results = [];
  const files = new Map();
  for (const file of (await readdir(folder)).filter((name) => name !== "README.md").sort()) {
    try {
      const cluster = /^(mainnet|devnet)-[1-9]\d*\.json$/.exec(file)?.[1];
      if (!cluster) throw new Error("Records are named like mainnet-1.json or devnet-1.json.");
      const record = JSON.parse(await readFile(new URL(file, folder), "utf8"));
      if (record?.cluster !== cluster) throw new Error(`Its name says ${cluster}, and the record does not.`);
      if (files.has(record.config)) throw new Error(`It repeats the config in ${files.get(record.config)}.`);
      files.set(record.config, file);
      results.push({ file, wrong: await differences(record, open(cluster)) });
    } catch (error) {
      results.push({ file, wrong: [error.message] });
    }
  }
  return results;
}
