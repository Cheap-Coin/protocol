# Launch configurations

There is one JSON file for each approved configuration, such as `mainnet-1.json`. Rehearsals on Solana's test network are named `devnet-1.json` and so on. A published file is never changed or removed.

## What every record promises

The tool refuses to record a configuration that breaks one of these:

- Coins are standard Solana tokens with 6 decimals, and the supply is fixed.
- Nobody can change a coin's name, ticker, picture or supply after launch.
- No coins are set aside for later, and at most 1% is left over for one wallet.
- Trading fees are taken in the token that prices the coins, and don't depend on the market or on the size of a trade.
- There is a target. Reaching it opens a DAMM v2 pool, and neither the platform nor the creator takes any of the money raised.
- All of that pool's liquidity is locked for good. Its fee doesn't depend on the coin's value, and none of it goes back into the pool.

## Add a record

1. The owner creates the configuration and signs for it with their own wallet.
2. When the transaction is finalized, run `node scripts/release.mjs read CONFIG --save releases/mainnet-1.json`.
3. Compare every figure with the terms the owner approved. Compare `feeClaimer` and `leftoverReceiver` with the owner's wallets, character by character. Neither can ever be changed.
4. Read the same configuration with the website's own tool, which is separate code. The terms and the `sha256` have to agree.
5. Run `node scripts/release.mjs verify` and open a pull request that links to the owner's approval. The same check runs there.
6. After it is merged, set the website's `DBC_CONFIG_ADDRESS` to `config` and `DBC_CONFIG_SHA256` to `sha256`.

New terms need a new configuration and a new file. Keep the old file, because coins stay on the configuration they were created with. The website keeps listing those coins if the old pair is in its `DBC_PAST_CONFIGS`.

## What the fields mean

| Field | Meaning |
| --- | --- |
| `config` | The configuration's address on Solana |
| `sha256` | A fingerprint of everything in the account |
| `quoteMint` | The token that prices every coin. On mainnet this is CHEAP |
| `feeClaimer` | The wallet that collects the platform's fees |
| `leftoverReceiver` | The wallet that can collect the coins left over after graduation |
| `terms.targetInQuote` | How much CHEAP a coin has to raise to graduate |
| `terms.wholeSupplyValueInQuote` | The price of one coin times the whole supply, at the start and at graduation |
| `terms.tradingFee` | The fee on each trade and how it is shared. `opening` is a higher fee for the first moments, and how it falls |
| `terms.tradingFee.launchBuySkipsOpeningFee` | Whether the creator's first buy pays the lower fee. It has to be in the same transaction as the launch |
| `terms.afterGraduation` | The fee in the pool a coin graduates into, and who earns from its locked liquidity |
| `curve` | Each part of the price curve: the price where it ends, and its liquidity |
| `created` | The transaction that created the configuration |
| `note` | Optional. Anything a reader should know, such as "A rehearsal with a test token" |
