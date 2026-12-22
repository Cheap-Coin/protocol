# CheapCoin launch records

CheapCoin is a launchpad on Solana where every coin is priced in CHEAP. This repository is the public record of the launch settings it uses, with a tool that checks them against Solana.

**The CHEAP token is `Fj5rB1Y94QwDmuB6RVQYCe7prGmD21GgWuMg5BNYpump`.** A token with any other address is not CHEAP, whatever its name or picture.

## How it works

- Coins are created with Meteora's Dynamic Bonding Curve program, `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN`. CheapCoin has no program of its own.
- A launch configuration sets the price curve, the fees and the graduation target. It can't be changed once it exists, and a coin keeps the one it was created with.
- A coin that reaches its target can move into a Meteora DAMM v2 pool. Anyone can send the transaction that moves it.
- Meteora keeps a fifth of every trading fee, and 0.2% of what moves into the pool. Its program sets both, so they are not in the configuration.

Approved configurations are in [`releases/`](releases/README.md). If there is no record in that folder, none has been approved yet.

## Check it yourself

You need Node.js 24 or newer. There is nothing to install.

```sh
node scripts/release.mjs verify        # compare every published record with Solana
node scripts/release.mjs read CONFIG   # show one configuration in plain words
```

`read` expects a mainnet configuration priced in CHEAP. For any other token, add `--quote MINT`, and for the test network add `--cluster devnet` as well. It refuses a configuration that breaks one of the [promises](releases/README.md#what-every-record-promises), and says which.

The checker decodes the finalized account with its own code, separate from the website's. To use your own Solana endpoint, set `SOLANA_RPC_URL`.

## Earlier work

Until November 2026 this repository held a design for a replacement token, with a lock program and Pump launch tools. That plan was dropped, and no replacement launch is recorded here. The address above is still CHEAP. The [last version of that code](https://github.com/Cheap-Coin/protocol/tree/cc0b093a72d374ffed0a4e1960f042bff614bed1) and the [lock program](https://github.com/Cheap-Coin/protocol/tree/cc4d58d1a0bd26835b6f82abb5738ad10a7c0009/programs/cheap-lock) stay readable in the history. Please don't use either one.
