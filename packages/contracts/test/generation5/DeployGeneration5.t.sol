// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Vm } from "forge-std/Vm.sol";
import { TimelockController } from "@openzeppelin/contracts/governance/TimelockController.sol";
import { IAccessControl } from "@openzeppelin/contracts/access/IAccessControl.sol";
import { SchemaRegistry } from "@ethereum-attestation-service/eas-contracts/SchemaRegistry.sol";
import { SchemaRecord } from "@ethereum-attestation-service/eas-contracts/ISchemaRegistry.sol";
import { ISchemaResolver } from "@ethereum-attestation-service/eas-contracts/resolver/ISchemaResolver.sol";

import { DeployGeneration5 } from "../../script/DeployGeneration5.s.sol";
import { AuthorizedAttesterResolverV2 } from "../../src/generation5/AuthorizedAttesterResolverV2.sol";
import { TRWIV5 } from "../../src/generation5/TRWIV5.sol";
import { RegenPrimarySaleV4 } from "../../src/generation5/RegenPrimarySaleV4.sol";
import { RegenMarketplaceV2 } from "../../src/revision4/RegenMarketplaceV2.sol";
import { Generation5Base, MockCoin } from "./Generation5Base.sol";

contract MockSafe {
    uint256 public getThreshold;
    address[] internal _owners;

    constructor(uint256 threshold, address[] memory owners) {
        getThreshold = threshold;
        _owners = owners;
    }

    function getOwners() external view returns (address[] memory) {
        return _owners;
    }

    address[] internal _modules;

    function enableModule(address m) external {
        _modules.push(m);
    }

    function getModulesPaginated(address, uint256) external view returns (address[] memory, address) {
        return (_modules, address(1));
    }
}

/// @dev Runs the real script (same code path as `forge script`) on the local chain, and its refusals under the
///      chain ids of the real networks.
contract DeployGeneration5Test is Generation5Base {
    DeployGeneration5 internal script;
    DeployGeneration5.Deployed internal d;
    address internal deployer = makeAddr("deployer");
    address internal guardian2 = makeAddr("guardian2");
    address internal adminSafe;
    address internal treasury;
    address[] internal owners;
    uint256 internal constant DELAY = 48 hours;

    function setUp() public override {
        super.setUp();
        script = new DeployGeneration5();
        for (uint256 i = 0; i < 4; ++i) {
            owners.push(makeAddr(string.concat("owner", vm.toString(i))));
        }
        adminSafe = address(new MockSafe(3, owners));
        treasury = address(new MockSafe(3, owners));
    }

    function _config() internal view returns (DeployGeneration5.Config memory c) {
        c.eas = address(eas);
        c.schemaRegistry = address(registry);
        c.admin = adminSafe;
        c.timelockDelay = DELAY;
        c.signer = signer;
        c.attester = attester;
        c.withdrawer = withdrawer;
        c.guardians = [guardian, guardian2];
        c.feeRecipient = treasury;
        c.currencies = new address[](1);
        c.currencies[0] = address(usd);
    }

    /// @dev Points the base helpers (attest, voucher, redeem) at the contracts the script deployed.
    function _deploy() internal {
        d = script.deployAs(_config(), deployer);
        trwi = TRWIV5(d.trwi);
        sale = RegenPrimarySaleV4(d.primarySale);
        market = RegenMarketplaceV2(d.marketplace);
        resolver = AuthorizedAttesterResolverV2(payable(d.resolver));
        schemaUID = d.schemaUID;
        feeRecipient = treasury;
    }

    function _timelocked(address target, bytes memory data) internal {
        TimelockController tl = TimelockController(payable(d.timelock));
        vm.prank(adminSafe);
        tl.schedule(target, 0, data, bytes32(0), bytes32(0), DELAY);
        vm.warp(block.timestamp + DELAY);
        vm.prank(adminSafe);
        tl.execute(target, 0, data, bytes32(0), bytes32(0));
    }

    // ---- roles ----

    /// Every role event of the deploy is replayed: the holders left at the end are exactly the expected ones.
    function test_Deploy_ExactRoleHolders() public {
        vm.recordLogs();
        _deploy();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 granted;
        uint256 revoked;
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].topics[0] == IAccessControl.RoleGranted.selector) ++granted;
            if (logs[i].topics[0] == IAccessControl.RoleRevoked.selector) {
                ++revoked;
                assertEq(address(uint160(uint256(logs[i].topics[2]))), deployer);
            }
        }
        // timelock 4; deployer admin 4 (renounced); timelock admin 4; minter, upgrader, 2 withdrawers, signer,
        // attester, 2 guardians on 3 contracts
        assertEq(granted, 4 + 4 + 4 + 6 + 6);
        assertEq(revoked, 4);

        bytes32 a = 0x00;
        assertTrue(trwi.hasRole(a, d.timelock));
        assertTrue(sale.hasRole(a, d.timelock));
        assertTrue(market.hasRole(a, d.timelock));
        assertTrue(resolver.hasRole(a, d.timelock));
        assertTrue(trwi.hasRole(trwi.UPGRADER_ROLE(), d.timelock));
        assertTrue(trwi.hasRole(trwi.MINTER_ROLE(), d.primarySale));
        assertTrue(trwi.hasRole(trwi.WITHDRAWER_ROLE(), withdrawer));
        assertTrue(trwi.hasRole(trwi.WITHDRAWER_ROLE(), adminSafe));
        assertTrue(sale.hasRole(sale.SIGNER_ROLE(), signer));
        assertTrue(resolver.hasRole(resolver.ATTESTER_ROLE(), attester));
        address[2] memory gs = [guardian, guardian2];
        for (uint256 i = 0; i < 2; ++i) {
            assertTrue(trwi.hasRole(trwi.GUARDIAN_ROLE(), gs[i]));
            assertTrue(sale.hasRole(sale.GUARDIAN_ROLE(), gs[i]));
            assertTrue(market.hasRole(market.GUARDIAN_ROLE(), gs[i]));
        }

        TimelockController tl = TimelockController(payable(d.timelock));
        assertEq(tl.getMinDelay(), DELAY);
        assertTrue(tl.hasRole(tl.PROPOSER_ROLE(), adminSafe));
        assertTrue(tl.hasRole(tl.EXECUTOR_ROLE(), adminSafe));
        assertTrue(tl.hasRole(tl.CANCELLER_ROLE(), adminSafe));
        assertTrue(tl.hasRole(a, d.timelock));
        assertFalse(tl.hasRole(a, adminSafe));
    }

    function test_Deploy_Wiring() public {
        _deploy();
        assertEq(sale.feeRecipient(), treasury);
        assertEq(market.feeRecipient(), treasury);
        assertEq(address(sale.trwi()), d.trwi);
        assertEq(address(market.trwi()), d.trwi);
        assertEq(address(trwi.eas()), address(eas));
        assertEq(trwi.impactClaimSchema(), d.schemaUID);
        assertTrue(sale.allowedCurrency(address(usd)));
        assertTrue(market.allowedCurrency(address(usd)));
        assertEq(sale.currencyDecimals(address(usd)), 6);
        SchemaRecord memory r = registry.getSchema(d.schemaUID);
        assertEq(r.schema, SCHEMA_V3);
        assertEq(address(r.resolver), d.resolver);
        assertFalse(r.revocable);
    }

    function test_Cancel_OnlyTheSafe() public {
        _deploy();
        TimelockController tl = TimelockController(payable(d.timelock));
        bytes memory data = abi.encodeCall(RegenPrimarySaleV4.setFeeRecipient, (stranger));
        vm.prank(adminSafe);
        tl.schedule(d.primarySale, 0, data, bytes32(0), bytes32(0), DELAY);
        bytes32 id = tl.hashOperation(d.primarySale, 0, data, bytes32(0), bytes32(0));
        address[6] memory others = [guardian, guardian2, signer, attester, withdrawer, deployer];
        for (uint256 i = 0; i < others.length; ++i) {
            vm.expectRevert();
            vm.prank(others[i]);
            tl.cancel(id);
        }
        vm.prank(adminSafe);
        tl.cancel(id);
        assertFalse(tl.isOperation(id));
    }

    function test_Admin_OnlyAfterTheDelay() public {
        _deploy();
        TimelockController tl = TimelockController(payable(d.timelock));
        bytes memory data = abi.encodeCall(RegenPrimarySaleV4.setFeeRecipient, (stranger));
        vm.expectRevert();
        vm.prank(adminSafe);
        sale.setFeeRecipient(stranger);
        vm.startPrank(adminSafe);
        vm.expectRevert();
        tl.schedule(d.primarySale, 0, data, bytes32(0), bytes32(0), DELAY - 1);
        tl.schedule(d.primarySale, 0, data, bytes32(0), bytes32(0), DELAY);
        vm.warp(block.timestamp + DELAY - 1);
        vm.expectRevert();
        tl.execute(d.primarySale, 0, data, bytes32(0), bytes32(0));
        vm.warp(block.timestamp + 1);
        tl.execute(d.primarySale, 0, data, bytes32(0), bytes32(0));
        vm.stopPrank();
        assertEq(sale.feeRecipient(), stranger);
    }

    // ---- full cycle on the deployed set ----

    function test_Cycle() public {
        _deploy();
        bytes32 stopped = _attestNow(_claim(partner));
        vm.prank(adminSafe); // the Safe itself, no 48 hours
        trwi.withdraw(stopped, "ipfs://reason");

        bytes32 uid = _issue(partner, 10);
        _refused(_voucher(stopped, partner), 1, TRWIV5.ImpactIsWithdrawn.selector);
        assertEq(usd.balanceOf(treasury), 2_500_000);
        assertEq(usd.balanceOf(partner), 5_000_000);
        assertEq(usd.balanceOf(creator), 92_500_000);
        vm.prank(buyer);
        trwi.retire(uint256(uid), 2, "Cycle Co");

        // either guardian pauses; one batch removes a guardian and unpauses
        vm.prank(guardian2);
        sale.pause();
        _refused(_voucher(uid, partner), 1, bytes4(keccak256("EnforcedPause()")));
        TimelockController tl = TimelockController(payable(d.timelock));
        address[] memory targets = new address[](2);
        bytes[] memory calls = new bytes[](2);
        (targets[0], targets[1]) = (d.primarySale, d.primarySale);
        calls[0] = abi.encodeCall(IAccessControl.revokeRole, (sale.GUARDIAN_ROLE(), guardian2));
        calls[1] = abi.encodeCall(RegenPrimarySaleV4.unpause, ());
        vm.prank(adminSafe);
        tl.scheduleBatch(targets, new uint256[](2), calls, bytes32(0), bytes32(0), DELAY);
        vm.warp(block.timestamp + DELAY);
        vm.prank(adminSafe);
        tl.executeBatch(targets, new uint256[](2), calls, bytes32(0), bytes32(0));
        _redeem(buyer, _voucher(uid, partner), 1);

        _timelocked(d.trwi, abi.encodeCall(TRWIV5.reinstate, (stopped)));
        _redeem(buyer, _voucher(stopped, partner), 1);
        _timelocked(d.trwi, abi.encodeCall(trwi.upgradeToAndCall, (address(new TRWIV5()), "")));
        assertEq(trwi.balanceOf(buyer, uint256(uid)), 9);
    }

    // ---- refusals on every chain ----

    function _rejected(DeployGeneration5.Config memory c, string memory what) internal {
        vm.expectRevert(abi.encodeWithSelector(DeployGeneration5.BadConfig.selector, what));
        script.validate(c, deployer);
    }

    function _withHolder(uint256 i, address who) internal view returns (DeployGeneration5.Config memory c) {
        c = _config();
        if (i == 0) c.admin = who;
        if (i == 1) c.signer = who;
        if (i == 2) c.attester = who;
        if (i == 3) c.withdrawer = who;
        if (i == 4) c.guardians[0] = who;
        if (i == 5) c.guardians[1] = who;
        if (i == 6) c.feeRecipient = who;
    }

    function test_Validate_Holders() public {
        script.validate(_config(), deployer);
        address[4] memory dev = [
            0x303265Ac916CcD8844E2BD2a61c6522b19f19EcB,
            0x3f10abC23cDE2e2ed4198232B833aA67F23108df,
            0xfF8C07Cc87Ecf621743689AA7dD70A9E60f33322,
            0x12351592A932DC906a61EF02E962fa83499C6be4
        ];
        for (uint256 i = 0; i < 7; ++i) {
            _rejected(_withHolder(i, address(0)), "role holder is zero");
            _rejected(_withHolder(i, deployer), "role holder is the deployer");
            _rejected(_withHolder(i, i == 1 ? attester : signer), "two roles share one key");
            for (uint256 j = 0; j < dev.length; ++j) {
                _rejected(_withHolder(i, dev[j]), "role holder is a development wallet");
            }
        }
        _rejected(_withHolder(5, guardian), "two roles share one key");
        vm.expectRevert(
            abi.encodeWithSelector(DeployGeneration5.BadConfig.selector, "role holder is a development wallet")
        );
        script.validate(_config(), dev[0]);
    }

    function test_Validate_EasRegistryCurrencyDelay() public {
        DeployGeneration5.Config memory c = _config();
        c.eas = stranger;
        _rejected(c, "G5_EAS_ADDRESS has no code");
        c = _config();
        c.schemaRegistry = stranger;
        _rejected(c, "G5_SCHEMA_REGISTRY_ADDRESS has no code");
        c.schemaRegistry = address(new SchemaRegistry());
        _rejected(c, "EAS uses another SchemaRegistry");
        c = _config();
        c.currencies = new address[](0);
        _rejected(c, "no stablecoin");
        c = _config();
        c.currencies[0] = stranger;
        _rejected(c, "currency has no code");
        c = _config();
        c.timelockDelay = 0;
        _rejected(c, "G5_TIMELOCK_DELAY is 0");
        c.timelockDelay = 7 days + 1;
        _rejected(c, "G5_TIMELOCK_DELAY is over 7 days");
    }

    /// @dev The schema text and the future resolver address are public, so anyone can register the schema first.
    function test_Deploy_SchemaAlreadyRegisteredBySomeoneElse() public {
        address resolver = vm.computeCreateAddress(deployer, vm.getNonce(deployer) + 1);
        string memory text = script.IMPACT_CLAIM_V3_SCHEMA();
        vm.prank(stranger);
        bytes32 uid = registry.register(text, ISchemaResolver(resolver), false);
        DeployGeneration5.Deployed memory d = script.deployAs(_config(), deployer);
        assertEq(d.resolver, resolver);
        assertEq(d.schemaUID, uid);
        assertEq(TRWIV5(d.trwi).impactClaimSchema(), uid);
    }

    // ---- refusals on real networks ----

    /// @dev A valid config under the chain id of a real network, with mocks at the official addresses.
    function _onChain(uint256 id) internal returns (DeployGeneration5.Config memory c) {
        vm.chainId(id);
        c = _config();
        address official = script.officialEas(id);
        if (official != address(0)) {
            deployCodeTo("EAS.sol:EAS", abi.encode(address(registry)), official);
            c.eas = official;
        }
        c.currencies[0] = script.usdcOf(id);
        vm.etch(c.currencies[0], address(usd).code);
    }

    function test_RealNetworks_Delay() public {
        uint256[4] memory ids = [uint256(42220), 42161, 11142220, 421614];
        for (uint256 i = 0; i < ids.length; ++i) {
            DeployGeneration5.Config memory c = _onChain(ids[i]);
            c.timelockDelay = 24 hours - 1;
            _rejected(c, "G5_TIMELOCK_DELAY is under 24 hours");
            c.timelockDelay = 300;
            _rejected(c, "G5_TIMELOCK_DELAY is under 24 hours");
            c.timelockDelay = 172_800;
            script.validate(c, deployer);
            c.timelockDelay = 24 hours;
            if (script.isMainnet(ids[i])) _rejected(c, "G5_TIMELOCK_DELAY is not 48 hours");
            else script.validate(c, deployer);
        }
    }

    function test_RealNetworks_OnlyTheUsdcOfThatChain() public {
        address usdm = 0xdE9e4C3ce781b4bA68120d6261cbad65ce0aB00b; // Celo dollar, Celo Sepolia
        DeployGeneration5.Config memory c = _onChain(11142220);
        vm.etch(usdm, address(usd).code);
        c.currencies[0] = usdm;
        _rejected(c, "currency is not the USDC of this chain");
        address[] memory two = new address[](2);
        (two[0], two[1]) = (script.usdcOf(11142220), usdm);
        c.currencies = two;
        _rejected(c, "currency is not the USDC of this chain");
        c = _onChain(42220);
        c.currencies[0] = script.usdcOf(42161);
        _rejected(c, "currency is not the USDC of this chain");
        vm.chainId(5042); // no entry: not supported
        _rejected(c, "this chain is not supported");
        assertEq(script.usdcOf(42220), 0xcebA9300f2b948710d2653dD7B07f33A8B32118C);
        assertEq(script.usdcOf(42161), 0xaf88d065e77c8cC2239327C5EDb3A432268e5831);
    }

    function test_Mainnets_OfficialEasAndSafesOnly() public {
        uint256[2] memory ids = [uint256(42220), 42161];
        for (uint256 i = 0; i < 2; ++i) {
            DeployGeneration5.Config memory c = _onChain(ids[i]);
            c.eas = address(eas);
            _rejected(c, "not the official EAS of this chain");
            c = _onChain(ids[i]);
            c.admin = makeAddr("eoa");
            _rejected(c, "admin or treasury is not a Safe");
            c = _onChain(ids[i]);
            c.feeRecipient = makeAddr("eoa");
            _rejected(c, "admin or treasury is not a Safe");
            c = _onChain(ids[i]);
            c.admin = address(new MockSafe(2, owners));
            _rejected(c, "Safe is not 3 of 4");
            c.admin = address(new MockSafe(3, new address[](3)));
            _rejected(c, "Safe is not 3 of 4");

            MockSafe withModule = new MockSafe(3, owners);
            withModule.enableModule(stranger);
            c.admin = address(withModule);
            _rejected(c, "Safe has a module enabled");
            MockSafe guarded = new MockSafe(3, owners);
            vm.store(address(guarded), keccak256("guard_manager.guard.address"), bytes32(uint256(1)));
            c.admin = address(guarded);
            _rejected(c, "Safe has a guard enabled");

            address[] memory o = owners;
            address[6] memory taken = [deployer, signer, attester, withdrawer, guardian, guardian2];
            for (uint256 j = 0; j < taken.length; ++j) {
                o[3] = taken[j];
                c.admin = address(new MockSafe(3, o));
                _rejected(c, "Safe owner holds another role");
            }
            o[3] = 0x303265Ac916CcD8844E2BD2a61c6522b19f19EcB;
            c.admin = address(new MockSafe(3, o));
            _rejected(c, "Safe owner is a development wallet");
        }
    }

    function test_ConfigFromEnv() public {
        DeployGeneration5.Config memory want = _config();
        vm.setEnv("G5_EAS_ADDRESS", vm.toString(want.eas));
        vm.setEnv("G5_SCHEMA_REGISTRY_ADDRESS", vm.toString(want.schemaRegistry));
        vm.setEnv("G5_ADMIN_ADDRESS", vm.toString(want.admin));
        vm.setEnv("G5_TIMELOCK_DELAY", "172800");
        vm.setEnv("G5_SIGNER_ADDRESS", vm.toString(want.signer));
        vm.setEnv("G5_ATTESTER_ADDRESS", vm.toString(want.attester));
        vm.setEnv("G5_WITHDRAWER_ADDRESS", vm.toString(want.withdrawer));
        vm.setEnv("G5_GUARDIAN_1_ADDRESS", vm.toString(guardian));
        vm.setEnv("G5_GUARDIAN_2_ADDRESS", vm.toString(guardian2));
        vm.setEnv("G5_FEE_RECIPIENT", vm.toString(want.feeRecipient));
        vm.setEnv("G5_ALLOWED_CURRENCIES", vm.toString(address(usd)));
        assertEq(keccak256(abi.encode(script.configFromEnv())), keccak256(abi.encode(want)));
    }
}
