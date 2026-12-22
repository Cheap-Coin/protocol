import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import {
  ACCOUNT_SIZE, base58, connect, describe, differences, findCreation, fromBase58, LAYOUT, PROGRAM, readRecord, verifyFolder,
} from "./config.mjs";

const { config, quote } = JSON.parse(await readFile(new URL("config.fixture.json", import.meta.url), "utf8"));
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const bytes = (data) => Buffer.from(data, "base64");

/** The same config with some fields changed. */
function change(values) {
  const data = bytes(config.data);
  let at = 0;
  for (const field of LAYOUT) {
    const [name, type] = Array.isArray(field) ? field : [null, field];
    const size = { key: 32, u8: 1, u16: 2, u64: 8, u128: 16 }[type] ?? type;
    if (name in values)
      for (let index = 0; index < size; index++) data[at + index] = Number((BigInt(values[name]) >> BigInt(8 * index)) & 255n);
    at += size;
  }
  return data;
}
const terms = (values) => describe(change(values), PROGRAM).terms;

const instruction = (name, first = config.address) => ({
  programId: PROGRAM,
  accounts: [first, quote.address],
  data: base58(Buffer.concat([createHash("sha256").update(`global:${name}`).digest().subarray(0, 8), Buffer.from([1, 2, 3])])),
});
const transaction = (instructions, meta = {}) => ({ slot: 7, meta: { err: null, innerInstructions: [], ...meta }, transaction: { message: { instructions } } });

/** Answers like a Solana endpoint that holds the config, its quote token and the transaction that created it. */
function node(answers = {}) {
  const account = (data, owner) => ({ data: [data.toString("base64"), "base64"], owner });
  const all = {
    getGenesisHash: MAINNET,
    getMultipleAccounts: { value: [account(bytes(config.data), PROGRAM), account(bytes(quote.data), TOKEN_PROGRAM)] },
    getTransaction: transaction([instruction("create_config")]),
    ...answers,
  };
  return async (method) => all[method];
}
const read = (answers, wanted = {}) =>
  readRecord({ cluster: "mainnet", config: config.address, quote: quote.address, ...wanted }, node(answers));

test("describes a real config", () => {
  assert.equal(ACCOUNT_SIZE, 1048);
  const record = describe(bytes(config.data), PROGRAM);
  assert.equal(record.quoteMint, quote.address);
  assert.equal(record.feeClaimer, "CwvyvNt9DrvcVjtaPCmkdhsquoNshxFRta7HyzJxSVEw");
  assert.equal(record.sha256, "cb3d689f364b8c744cfdce49e1fef2df14463808c361fd9a2e7bb1fc84a264a2");
  assert.deepEqual(record.terms, {
    supply: 1_000_000_000,
    coinsForSale: 793_099_995.275095,
    coinsForPool: 206_900_000.977583,
    coinsLeftOver: 3.747322,
    targetInQuote: 500_000,
    wholeSupplyValueInQuote: { atOpening: 164_465.420748, atGraduation: 2_416_626.38956 },
    tradingFee: {
      percent: 3,
      opening: null,
      launchBuySkipsOpeningFee: false,
      sharedPercent: { meteora: 20, creator: 60, platform: 20 },
    },
    afterGraduation: {
      feePercent: 3,
      feeRisesOnQuickMoves: false,
      feeTakenIn: "the quote token",
      lockedLiquidityPercent: { creator: 75, platform: 25 },
    },
    launchChargeSol: 0,
  });
  assert.equal(record.curve.length, 2);
  assert.equal(record.curve[0].priceInQuote * record.terms.supply, 2_416_626.3895601743);
});

test("tells different opening fees apart", () => {
  const falling = { openingFee: 500_000_000, feePeriods: 49, feePeriodLength: 2, feeStep: 10_000_000, feeMode: 0, cheapFirstBuy: 1 };
  const fee = terms(falling).tradingFee;
  assert.deepEqual([fee.percent, fee.launchBuySkipsOpeningFee], [1, true]);
  assert.deepEqual(fee.opening, { percent: 50, steps: 49, secondsPerStep: 2, eachStepTakesOff: "1% of the trade" });
  const allAtOnce = terms({ ...falling, feePeriods: 1, feePeriodLength: 98, feeStep: 490_000_000 }).tradingFee;
  assert.deepEqual([allAtOnce.percent, allAtOnce.opening.steps, allAtOnce.opening.secondsPerStep], [1, 1, 98]);
  assert.equal(terms({ ...falling, activationType: 0 }).tradingFee.opening.slotsPerStep, 2);
  const curved = terms({ ...falling, feeMode: 1, feePeriods: 2, feeStep: 5_000 }).tradingFee;
  assert.deepEqual([curved.percent, curved.opening.eachStepTakesOff], [12.5, "50% of the fee"]);
});

test("shows the other figures that can differ", () => {
  assert.equal(terms({ launchCharge: 5_000_000 }).launchChargeSol, 0.005);
  assert.deepEqual(terms({ creatorFeeShare: 50 }).tradingFee.sharedPercent, { meteora: 20, creator: 40, platform: 40 });
  assert.equal(terms({ poolFeesIn: 1 }).afterGraduation.feeTakenIn, "the token the trader receives");
  assert.equal(terms({ poolDynamicFee: 1 }).afterGraduation.feeRisesOnQuickMoves, true);
  const readyMade = terms({ poolFeeOption: 0 }).afterGraduation;
  assert.deepEqual([readyMade.feePercent, readyMade.feeRisesOnQuickMoves], [0.25, true]);
});

test("refuses a config that breaks a promise", () => {
  const tenBillion = 10_000_000_000_000_000n;
  for (const [changes, promise] of [
    [{ tokenType: 1 }, /standard Solana tokens/],
    [{ quoteType: 1 }, /standard Solana tokens/],
    [{ decimals: 9 }, /standard Solana tokens/],
    [{ fixedSupply: 0 }, /supply is fixed/],
    [{ supply: 0, supplyAfterGraduation: 0, fixedSupply: 0 }, /supply is fixed/],
    [{ supplyAfterGraduation: 1 }, /supply is fixed/],
    [{ updateAuthority: 0 }, /Nobody can change/],
    [{ setAsidePerPeriod: 1 }, /set aside/],
    [{ setAsideAtOnce: 1 }, /set aside/],
    [{ supply: tenBillion, supplyAfterGraduation: tenBillion }, /left over/],
    [{ feesIn: 1 }, /taken in the token/],
    [{ dynamicFee: 1 }, /does not depend on the market/],
    [{ feeMode: 2 }, /does not depend on the market/],
    [{ migrationOption: 0 }, /DAMM v2/],
    [{ target: 0 }, /target/],
    [{ graduationFeePercent: 1 }, /money raised/],
    [{ creatorLocked: 74 }, /locked for good/],
    [{ poolFeesIn: 2 }, /goes back into the pool/],
    [{ poolFeeMode: 3 }, /does not depend on the coin's value/],
    [{ poolFeeOption: 7 }, /does not depend on the coin's value/],
  ])
    assert.throws(() => terms(changes), promise, JSON.stringify(Object.keys(changes)));
});

test("refuses anything that is not a config", () => {
  const data = bytes(config.data);
  const other = Buffer.from(data);
  other[0] ^= 1;
  for (const [account, owner] of [[data, TOKEN_PROGRAM], [data.subarray(1), PROGRAM], [other, PROGRAM]])
    assert.throws(() => describe(account, owner), /not a Meteora/);
});

test("reads only the network and the token that were asked for", async () => {
  assert.equal((await read()).config, config.address);
  await assert.rejects(read({}, { quote: undefined }), /not Fj5rB1Y94QwDmuB6RVQYCe7prGmD21GgWuMg5BNYpump/);
  await assert.rejects(read({}, { cluster: "devnet" }), /different network/);
  await assert.rejects(read({}, { cluster: "devnet", quote: undefined }), /--quote/);
  await assert.rejects(read({ getMultipleAccounts: { value: [null, null] } }), /no account/);
  const { value } = await node()("getMultipleAccounts");
  const nine = bytes(quote.data);
  nine[44] = 9;
  const unusual = { data: [nine.toString("base64"), "base64"], owner: TOKEN_PROGRAM };
  await assert.rejects(read({ getMultipleAccounts: { value: [value[0], unusual] } }), /6 decimals/);
});

// A mainnet record has to be priced in CHEAP, so the fixture stands in as a devnet record.
const onDevnet = { getGenesisHash: DEVNET };
const devnetRecord = async () => ({ ...(await read(onDevnet, { cluster: "devnet" })), created: { signature: "any", slot: 7 }, note: "A rehearsal." });

test("finds every difference between a record and Solana", async () => {
  const record = await devnetRecord();
  const check = async (changes) => (await differences({ ...record, ...changes }, node(onDevnet))).join();
  assert.equal(await check({}), "");
  assert.match(await check({ terms: { ...record.terms, targetInQuote: 1 } }), /^terms is .*500000/);
  assert.match(await check({ feeClaimer: quote.address }), /^feeClaimer is/);
  assert.match(await check({ curve: [] }), /^curve is/);
  assert.match(await check({ extra: 1 }), /^extra is/);
  assert.match(await check({ note: { hidden: true } }), /^note should be text/);
  await assert.rejects(differences({ ...record, cluster: "mainnet" }, node()), /not Fj5r/);
});

test("accepts only the transaction that created the config", async () => {
  const record = await devnetRecord();
  const check = async (getTransaction, created = record.created) =>
    (await differences({ ...record, created }, node({ ...onDevnet, getTransaction }))).length === 0;
  const create = instruction("create_config");
  assert.equal(await check(transaction([create])), true);
  assert.equal(await check(transaction([instruction("create_config2")])), true);
  assert.equal(await check(transaction([], { innerInstructions: [{ index: 0, instructions: [create] }] })), true);

  const transfer = { programId: "11111111111111111111111111111111", program: "system", parsed: { type: "transfer", info: { destination: config.address } } };
  assert.equal(await check(transaction([transfer])), false);
  assert.equal(await check(transaction([instruction("swap2")])), false);
  assert.equal(await check(transaction([instruction("create_config", quote.address)])), false);
  assert.equal(await check(transaction([{ ...create, programId: TOKEN_PROGRAM }])), false);
  assert.equal(await check(transaction([create], { err: { InstructionError: [0, "Custom"] } })), false);
  assert.equal(await check({ ...transaction([create]), meta: null }), false);
  assert.equal(await check(null), false);
  assert.equal(await check(transaction([create]), { signature: "any", slot: 8 }), false);
  assert.equal(await check(transaction([create]), { signature: "any", slot: 7, by: "someone" }), false);
  assert.equal(await check(transaction([create]), null), false);
});

test("looks past the first thousand transactions for the first one", async () => {
  const page = (from, count) => Array.from({ length: count }, (_, at) => ({ signature: `s${from - at}`, slot: from - at }));
  const asked = [];
  const rpc = async (_method, _config, { before }) => (asked.push(before), before ? page(500, 3) : page(1500, 1000));
  assert.deepEqual(await findCreation(config.address, rpc), { signature: "s498", slot: 498 });
  assert.deepEqual(asked, [undefined, "s501"]);
  assert.equal(await findCreation(config.address, async () => []), null);
});

test("checks each file in the folder, and names the one that is wrong", async () => {
  const folder = await mkdtemp(join(tmpdir(), "releases-"));
  try {
    const record = JSON.stringify(await devnetRecord());
    const files = {
      "README.md": "", "devnet-1.json": record, "devnet-2.json": record, "devnet-3.json": "null", "devnet-4.json": "{",
      "mainnet-1.json": record, "mainnet-01.json": record, "notes.txt": "",
    };
    for (const [name, text] of Object.entries(files)) await writeFile(join(folder, name), text);
    const results = await verifyFolder(new URL(`${pathToFileURL(folder)}/`), () => node(onDevnet));
    const found = Object.fromEntries(results.map(({ file, wrong }) => [file, wrong.join()]));
    assert.equal(Object.keys(found).length, 7);
    assert.equal(found["devnet-1.json"], "");
    assert.match(found["devnet-2.json"], /repeats the config in devnet-1/);
    assert.match(found["devnet-3.json"], /Its name says devnet/);
    assert.match(found["devnet-4.json"], /JSON/);
    assert.match(found["mainnet-1.json"], /Its name says mainnet/);
    for (const name of ["mainnet-01.json", "notes.txt"]) assert.match(found[name], /named like/);
  } finally {
    await rm(folder, { recursive: true });
  }
});

test("never shows the endpoint, which may contain a key", async () => {
  const url = "https://rpc.example/?api-key=secret";
  const answer = (status, body) => ({ url, send: async () => new Response(body, { status }) });
  for (const options of [answer(403, "Forbidden: " + url), answer(200, JSON.stringify({ error: { message: "Too many requests" } }))])
    await assert.rejects(connect("mainnet", options)("getSlot"), (error) => !error.message.includes("secret") && /getSlot/.test(error.message));
  assert.throws(() => connect("testnet"), /mainnet or devnet/);
});

test("writes and reads addresses the way Solana does", () => {
  assert.equal(base58(new Uint8Array(32)), "1".repeat(32));
  assert.equal(base58([0, 0, 1]), "112");
  assert.equal(base58([]), "");
  for (const text of ["", "112", "1".repeat(32), PROGRAM, quote.address]) assert.equal(base58(fromBase58(text)), text);
});
