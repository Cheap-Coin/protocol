// Records a launch configuration in plain words, and checks published records against Solana.
//
//   node scripts/release.mjs read CONFIG [--cluster devnet --quote MINT] [--save releases/devnet-1.json]
//   node scripts/release.mjs verify
//
// SOLANA_RPC_URL replaces the public endpoint.
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { connect, findCreation, readRecord, verifyFolder } from "./config.mjs";

async function read(config, { cluster, quote, save }) {
  const rpc = connect(cluster);
  const record = { ...(await readRecord({ cluster, config, quote }, rpc)), created: await findCreation(config, rpc) };
  const text = JSON.stringify(record, null, 2) + "\n";
  // Saved from here because redirecting output in Windows PowerShell writes UTF-16. An existing file is never replaced.
  if (save) await writeFile(save, text, { flag: "wx" });
  console.log(text + (save ? `Saved to ${save}.` : ""));
}

async function verify() {
  const results = await verifyFolder(new URL("../releases/", import.meta.url));
  if (!results.length) console.log("No launch configuration has been published yet.");
  for (const { file, wrong } of results) {
    console.log(wrong.length ? `${file} is wrong:\n  ${wrong.join("\n  ")}` : `${file} matches Solana.`);
    if (wrong.length) process.exitCode = 1;
  }
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { cluster: { type: "string", default: "mainnet" }, quote: { type: "string" }, save: { type: "string" } },
  });
  const [command, config, ...rest] = positionals;
  if (command === "read" && config && !rest.length) await read(config, values);
  else if (command === "verify" && !config) await verify();
  else throw new Error("Use: read CONFIG [--cluster devnet --quote MINT] [--save FILE], or verify");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
