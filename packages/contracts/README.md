# Regen Bazaar contracts

| Folder | What | Where it runs |
|---|---|---|
| `src/` | first contracts (TRWI, sale, marketplace, REBAZ, staking) | test networks |
| `src/revision4/` | TRWIV4, RegenPrimarySaleV3, RegenMarketplaceV2 | live on Celo Sepolia and Arbitrum Sepolia |
| `src/generation5/` | TRWIV5, RegenPrimarySaleV4, AuthorizedAttesterResolverV2, with RegenMarketplaceV2 unchanged | not deployed |

Generation 5 takes the terms of an impact from its attestation (ImpactClaim v3): edition count, minimum price in USD
(6 decimals), the partner's share of a first sale and the three resale shares. The token number is the attestation UID,
the payee is the attested creator, the first sale opens 24 hours after the attestation, and attestations are never
revoked: a false claim is stopped by the withdrawn mark. Deploy script: `script/DeployGeneration5.s.sol`; its settings
start with `G5_` in `.env.example`.

Sources of deployed contracts are not edited; a change gets a new folder. Addresses are in `deployments/`, ABIs in
`abis/` (`node scripts/export-abis.mjs` after `forge build`).

## Foundry

**Foundry is a blazing fast, portable and modular toolkit for Ethereum application development written in Rust.**

Foundry consists of:

- **Forge**: Ethereum testing framework (like Truffle, Hardhat and DappTools).
- **Cast**: Swiss army knife for interacting with EVM smart contracts, sending transactions and getting chain data.
- **Anvil**: Local Ethereum node, akin to Ganache, Hardhat Network.
- **Chisel**: Fast, utilitarian, and verbose solidity REPL.

## Documentation

https://book.getfoundry.sh/

## Usage

### Build

```shell
$ forge build
```

### Test

```shell
$ forge test
```

### Format

```shell
$ forge fmt
```

### Gas Snapshots

```shell
$ forge snapshot
```

### Anvil

```shell
$ anvil
```

### Deploy

```shell
$ forge script script/Counter.s.sol:CounterScript --rpc-url <your_rpc_url> --private-key <your_private_key>
```

### Cast

```shell
$ cast <subcommand>
```

### Help

```shell
$ forge --help
$ anvil --help
$ cast --help
```
