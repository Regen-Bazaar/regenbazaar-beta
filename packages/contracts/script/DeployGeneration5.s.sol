// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Script, console2 } from "forge-std/Script.sol";
import { ISchemaRegistry } from "@ethereum-attestation-service/eas-contracts/ISchemaRegistry.sol";
import { ISchemaResolver } from "@ethereum-attestation-service/eas-contracts/resolver/ISchemaResolver.sol";
import { IEAS } from "@ethereum-attestation-service/eas-contracts/IEAS.sol";
import { TimelockController } from "@openzeppelin/contracts/governance/TimelockController.sol";
import { ERC1967Proxy } from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

import { AuthorizedAttesterResolverV2 } from "../src/generation5/AuthorizedAttesterResolverV2.sol";
import { TRWIV5 } from "../src/generation5/TRWIV5.sol";
import { RegenPrimarySaleV4 } from "../src/generation5/RegenPrimarySaleV4.sol";
import { RegenMarketplaceV2 } from "../src/revision4/RegenMarketplaceV2.sol";

interface ISafe {
    function getThreshold() external view returns (uint256);
    function getOwners() external view returns (address[] memory);
    function getModulesPaginated(address start, uint256 pageSize)
        external
        view
        returns (address[] memory modules, address next);
}

/// @notice Contract generation 5: deploys timelock, attester resolver, ImpactClaim v3 schema (on the EXISTING
///         EAS + SchemaRegistry), TRWIV5 (UUPS proxy), RegenPrimarySaleV4, RegenMarketplaceV2 (unchanged from
///         revision 4), and hands every right over. After the run the deployer holds no role on any contract.
///         Roles after handover:
///           timelock      DEFAULT_ADMIN on all four + UPGRADER on TRWIV5; proposer, executor and the only
///                         canceller = ADMIN_ADDRESS (the admin Safe)
///           SIGNER        voucher signer on the sale         ATTESTER   attester on the resolver
///           WITHDRAWER    withdraw on TRWIV5: the server key and, directly, the admin Safe
///           GUARDIANS     two wallets, pause (not unpause) on the token, the sale and the marketplace
///           FEE_RECIPIENT Regen Bazaar's share, sale + marketplace (the treasury Safe)
/// @dev    Env (addresses only; the deployer key is read by forge, never logged): DEPLOYER_PRIVATE_KEY, and with
///         the prefix G5_, so that settings of an older script are never picked up:
///           G5_EAS_ADDRESS, G5_SCHEMA_REGISTRY_ADDRESS, G5_ADMIN_ADDRESS, G5_TIMELOCK_DELAY (seconds; launch
///           value 172800), G5_SIGNER_ADDRESS, G5_ATTESTER_ADDRESS, G5_WITHDRAWER_ADDRESS, G5_GUARDIAN_1_ADDRESS,
///           G5_GUARDIAN_2_ADDRESS, G5_FEE_RECIPIENT, G5_ALLOWED_CURRENCIES (comma-separated; Circle USDC only).
///         If a run stops halfway, abandon that set of contracts and deploy again from zero.
contract DeployGeneration5 is Script {
    string public constant IMPACT_CLAIM_V3_SCHEMA =
        "address creator,uint256 impactValue,string metadataURI,uint8 proofLevel,string methodologyVersion,address validator,address partner,bool transferable,uint256 maxEditions,uint256 minPriceUsd,uint96 partnerFeeBps,uint96 royaltyBps,uint96 resaleFeeBps,uint96 resalePartnerBps";

    uint256 internal constant LOCAL_CHAIN = 31337; // forge's own chain in tests: mocks and short delays allowed
    uint256 internal constant CELO = 42220;
    uint256 internal constant ARBITRUM_ONE = 42161;
    uint256 internal constant CELO_SEPOLIA = 11142220;
    uint256 internal constant ARBITRUM_SEPOLIA = 421614;

    uint256 public constant MIN_TIMELOCK_DELAY = 24 hours;
    uint256 public constant MAINNET_TIMELOCK_DELAY = 48 hours; // the promised delay, exactly
    uint256 public constant MAX_TIMELOCK_DELAY = 7 days; // a longer delay is a typing mistake
    uint256 public constant SAFE_THRESHOLD = 3;
    uint256 public constant SAFE_OWNERS = 4;
    address internal constant SAFE_LIST_START = address(1); // Safe's own marker for the head of its module list

    struct Config {
        address eas;
        address schemaRegistry;
        address admin;
        uint256 timelockDelay;
        address signer;
        address attester;
        address withdrawer;
        address[2] guardians;
        address feeRecipient;
        address[] currencies;
    }

    struct Deployed {
        address timelock;
        address resolver;
        bytes32 schemaUID;
        address trwi;
        address trwiImpl;
        address primarySale;
        address marketplace;
    }

    error BadConfig(string what);

    function run() external returns (Deployed memory d) {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(pk);
        Config memory c = configFromEnv();
        validate(c, deployer);
        vm.startBroadcast(pk);
        d = _deploy(c, deployer);
        vm.stopBroadcast();
        _log(c, d, deployer);
    }

    function configFromEnv() public view returns (Config memory c) {
        c.eas = vm.envAddress("G5_EAS_ADDRESS");
        c.schemaRegistry = vm.envAddress("G5_SCHEMA_REGISTRY_ADDRESS");
        c.admin = vm.envAddress("G5_ADMIN_ADDRESS");
        c.timelockDelay = vm.envUint("G5_TIMELOCK_DELAY");
        c.signer = vm.envAddress("G5_SIGNER_ADDRESS");
        c.attester = vm.envAddress("G5_ATTESTER_ADDRESS");
        c.withdrawer = vm.envAddress("G5_WITHDRAWER_ADDRESS");
        c.guardians = [vm.envAddress("G5_GUARDIAN_1_ADDRESS"), vm.envAddress("G5_GUARDIAN_2_ADDRESS")];
        c.feeRecipient = vm.envAddress("G5_FEE_RECIPIENT");
        c.currencies = vm.envAddress("G5_ALLOWED_CURRENCIES", ",");
    }

    // ---- refusals ----

    function validate(Config memory c, address deployer) public view {
        _validateNetwork(c);
        _validateDelay(c.timelockDelay);
        _validateHolders(c, deployer);
        if (isMainnet(block.chainid)) {
            _validateSafe(c.admin, c, deployer);
            _validateSafe(c.feeRecipient, c, deployer);
        }
        _validateCurrencies(c.currencies);
    }

    function _validateNetwork(Config memory c) internal view {
        if (block.chainid != LOCAL_CHAIN && usdcOf(block.chainid) == address(0)) {
            revert BadConfig("this chain is not supported");
        }
        address official = officialEas(block.chainid);
        if (official != address(0) && c.eas != official) revert BadConfig("not the official EAS of this chain");
        if (c.eas.code.length == 0) revert BadConfig("G5_EAS_ADDRESS has no code");
        if (c.schemaRegistry.code.length == 0) revert BadConfig("G5_SCHEMA_REGISTRY_ADDRESS has no code");
        if (address(IEAS(c.eas).getSchemaRegistry()) != c.schemaRegistry) {
            revert BadConfig("EAS uses another SchemaRegistry");
        }
    }

    function _validateDelay(uint256 delay) internal view {
        if (delay == 0) revert BadConfig("G5_TIMELOCK_DELAY is 0");
        if (block.chainid != LOCAL_CHAIN && delay < MIN_TIMELOCK_DELAY) {
            revert BadConfig("G5_TIMELOCK_DELAY is under 24 hours");
        }
        if (isMainnet(block.chainid) && delay != MAINNET_TIMELOCK_DELAY) {
            revert BadConfig("G5_TIMELOCK_DELAY is not 48 hours");
        }
        if (delay > MAX_TIMELOCK_DELAY) revert BadConfig("G5_TIMELOCK_DELAY is over 7 days");
    }

    /// @dev Eight different wallets, deployer included, none of them already used by the project for development.
    function _validateHolders(Config memory c, address deployer) internal pure {
        address[8] memory h = [
            deployer,
            c.admin,
            c.signer,
            c.attester,
            c.withdrawer,
            c.guardians[0],
            c.guardians[1],
            c.feeRecipient
        ];
        for (uint256 i = 0; i < h.length; ++i) {
            if (h[i] == address(0)) revert BadConfig("role holder is zero");
            if (isDevelopmentWallet(h[i])) revert BadConfig("role holder is a development wallet");
            for (uint256 j = 0; j < i; ++j) {
                if (h[i] != h[j]) continue;
                revert BadConfig(j == 0 ? "role holder is the deployer" : "two roles share one key");
            }
        }
    }

    /// @dev On a mainnet the admin and the treasury are Safes of 3 of 4 without modules (a module acts without
    ///      the owners' signatures), and no owner holds another role.
    function _validateSafe(address safe, Config memory c, address deployer) internal view {
        if (safe.code.length == 0) revert BadConfig("admin or treasury is not a Safe");
        address[] memory owners = ISafe(safe).getOwners();
        if (ISafe(safe).getThreshold() != SAFE_THRESHOLD || owners.length != SAFE_OWNERS) {
            revert BadConfig("Safe is not 3 of 4");
        }
        (address[] memory modules,) = ISafe(safe).getModulesPaginated(SAFE_LIST_START, 1);
        if (modules.length != 0) revert BadConfig("Safe has a module enabled");
        // A transaction guard can refuse every transaction of the owners; Safe keeps it in a fixed slot.
        if (vm.load(safe, keccak256("guard_manager.guard.address")) != bytes32(0)) {
            revert BadConfig("Safe has a guard enabled");
        }
        for (uint256 i = 0; i < owners.length; ++i) {
            address o = owners[i];
            if (isDevelopmentWallet(o)) revert BadConfig("Safe owner is a development wallet");
            if (
                o == deployer || o == c.signer || o == c.attester || o == c.withdrawer || o == c.guardians[0]
                    || o == c.guardians[1]
            ) {
                revert BadConfig("Safe owner holds another role");
            }
        }
    }

    function _validateCurrencies(address[] memory currencies) internal view {
        if (currencies.length == 0) revert BadConfig("no stablecoin");
        for (uint256 i = 0; i < currencies.length; ++i) {
            if (block.chainid != LOCAL_CHAIN && currencies[i] != usdcOf(block.chainid)) {
                revert BadConfig("currency is not the USDC of this chain");
            }
            if (currencies[i].code.length == 0) revert BadConfig("currency has no code");
        }
    }

    // ---- fixed addresses ----

    function isMainnet(uint256 chainId) public pure returns (bool) {
        return chainId == CELO || chainId == ARBITRUM_ONE;
    }

    /// @notice Circle USDC, the only payment coin (developers.circle.com/stablecoins/usdc-contract-addresses).
    ///         A chain without an entry cannot be deployed to.
    function usdcOf(uint256 chainId) public pure returns (address) {
        if (chainId == CELO) return 0xcebA9300f2b948710d2653dD7B07f33A8B32118C;
        if (chainId == ARBITRUM_ONE) return 0xaf88d065e77c8cC2239327C5EDb3A432268e5831;
        if (chainId == CELO_SEPOLIA) return 0x01C5C0122039549AD1493B8220cABEdD739BC44E;
        if (chainId == ARBITRUM_SEPOLIA) return 0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d;
        return address(0);
    }

    /// @notice EAS on the mainnets (docs.attest.org). Elsewhere the env value is checked against its registry only.
    function officialEas(uint256 chainId) public pure returns (address) {
        if (chainId == CELO) return 0x72E1d8ccf5299fb36fEfD8CC4394B8ef7e98Af92;
        if (chainId == ARBITRUM_ONE) return 0xbD75f629A22Dc1ceD33dDA0b68c546A1c035c458;
        return address(0);
    }

    /// @notice Project wallets from development and the test networks (public in `deployments/`). They never hold
    ///         a role in this generation.
    function isDevelopmentWallet(address who) public pure returns (bool) {
        return who == 0x303265Ac916CcD8844E2BD2a61c6522b19f19EcB // deployer and roles of generations 1 to 3
            || who == 0x3f10abC23cDE2e2ed4198232B833aA67F23108df // voucher signer, revision 4
            || who == 0xfF8C07Cc87Ecf621743689AA7dD70A9E60f33322 // attester, revision 4
            || who == 0x12351592A932DC906a61EF02E962fa83499C6be4; // withdrawer, revision 4
    }

    // ---- deploy ----

    /// @dev Must run inside a broadcast (or prank) as `deployer`. Public so the tests run the same code.
    function deployAs(Config memory c, address deployer) external returns (Deployed memory d) {
        validate(c, deployer);
        vm.startBroadcast(deployer);
        d = _deploy(c, deployer);
        vm.stopBroadcast();
    }

    function _deploy(Config memory c, address deployer) internal returns (Deployed memory d) {
        address[] memory admins = new address[](1);
        admins[0] = c.admin;
        // Self-administered timelock (admin = 0): only ADMIN_ADDRESS proposes, executes and cancels.
        d.timelock = address(new TimelockController(c.timelockDelay, admins, admins, address(0)));

        d.resolver = address(new AuthorizedAttesterResolverV2(IEAS(c.eas), deployer));
        d.schemaUID = _schema(ISchemaRegistry(c.schemaRegistry), d.resolver);

        d.trwiImpl = address(new TRWIV5());
        d.trwi = address(
            new ERC1967Proxy(d.trwiImpl, abi.encodeCall(TRWIV5.initialize, (deployer, c.eas, d.schemaUID)))
        );
        d.primarySale = address(new RegenPrimarySaleV4(deployer, d.trwi, c.feeRecipient));
        d.marketplace = address(new RegenMarketplaceV2(deployer, d.trwi, c.feeRecipient));

        for (uint256 i = 0; i < c.currencies.length; ++i) {
            RegenPrimarySaleV4(d.primarySale).setCurrencyAllowed(c.currencies[i], true);
            RegenMarketplaceV2(d.marketplace).setCurrencyAllowed(c.currencies[i], true);
        }

        _grantOperational(c, d);
        _handOver(d, deployer);
    }

    /// @dev Not revocable: EAS itself refuses a revocation, besides the resolver. Anyone can register a schema, and
    ///      the resolver's address can be known before it is deployed, so our schema may already be there. Its UID
    ///      is the hash of exactly these three values, so an existing one is ours whoever registered it.
    function _schema(ISchemaRegistry registry, address resolver) internal returns (bytes32 uid) {
        uid = keccak256(abi.encodePacked(IMPACT_CLAIM_V3_SCHEMA, resolver, false));
        if (registry.getSchema(uid).uid == bytes32(0)) {
            registry.register(IMPACT_CLAIM_V3_SCHEMA, ISchemaResolver(resolver), false);
        }
    }

    function _grantOperational(Config memory c, Deployed memory d) internal {
        TRWIV5 t = TRWIV5(d.trwi);
        RegenPrimarySaleV4 s = RegenPrimarySaleV4(d.primarySale);
        RegenMarketplaceV2 m = RegenMarketplaceV2(d.marketplace);
        AuthorizedAttesterResolverV2 r = AuthorizedAttesterResolverV2(payable(d.resolver));

        t.grantRole(t.MINTER_ROLE(), d.primarySale);
        t.grantRole(t.UPGRADER_ROLE(), d.timelock);
        t.grantRole(t.WITHDRAWER_ROLE(), c.withdrawer);
        t.grantRole(t.WITHDRAWER_ROLE(), c.admin);
        s.grantRole(s.SIGNER_ROLE(), c.signer);
        r.grantRole(r.ATTESTER_ROLE(), c.attester);
        for (uint256 i = 0; i < c.guardians.length; ++i) {
            t.grantRole(t.GUARDIAN_ROLE(), c.guardians[i]);
            s.grantRole(s.GUARDIAN_ROLE(), c.guardians[i]);
            m.grantRole(m.GUARDIAN_ROLE(), c.guardians[i]);
        }
    }

    /// @dev Timelock becomes DEFAULT_ADMIN everywhere, then the deployer renounces. Order matters: grant first.
    function _handOver(Deployed memory d, address deployer) internal {
        bytes32 admin = 0x00;
        TRWIV5(d.trwi).grantRole(admin, d.timelock);
        RegenPrimarySaleV4(d.primarySale).grantRole(admin, d.timelock);
        RegenMarketplaceV2(d.marketplace).grantRole(admin, d.timelock);
        AuthorizedAttesterResolverV2(payable(d.resolver)).grantRole(admin, d.timelock);

        TRWIV5(d.trwi).renounceRole(admin, deployer);
        RegenPrimarySaleV4(d.primarySale).renounceRole(admin, deployer);
        RegenMarketplaceV2(d.marketplace).renounceRole(admin, deployer);
        AuthorizedAttesterResolverV2(payable(d.resolver)).renounceRole(admin, deployer);
    }

    function _log(Config memory c, Deployed memory d, address deployer) internal pure {
        console2.log("deployer (no rights left)", deployer);
        console2.log("TimelockController       ", d.timelock);
        console2.log("  delay (s)              ", c.timelockDelay);
        console2.log("  proposer/executor      ", c.admin);
        console2.log("AttesterResolverV2       ", d.resolver);
        console2.log("ImpactClaim v3 schemaUID ");
        console2.logBytes32(d.schemaUID);
        console2.log("TRWIV5 proxy             ", d.trwi);
        console2.log("TRWIV5 impl              ", d.trwiImpl);
        console2.log("RegenPrimarySaleV4       ", d.primarySale);
        console2.log("RegenMarketplaceV2       ", d.marketplace);
        console2.log("signer                   ", c.signer);
        console2.log("attester                 ", c.attester);
        console2.log("withdrawer (server)      ", c.withdrawer);
        console2.log("withdrawer (Safe)        ", c.admin);
        console2.log("guardian 1               ", c.guardians[0]);
        console2.log("guardian 2               ", c.guardians[1]);
        console2.log("feeRecipient             ", c.feeRecipient);
    }
}
