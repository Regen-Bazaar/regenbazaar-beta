// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import { Test } from "forge-std/Test.sol";
import { WholeSystem } from "./WholeSystem.sol";

/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 200
/// forge-config: default.invariant.fail-on-revert = true
contract WholeSystemInvariantsTest is Test {
    WholeSystem internal system;

    function setUp() public {
        vm.warp(1_800_000_000);
        system = new WholeSystem();
        targetContract(address(system));
    }

    function invariant_CountsMoneyAndRights() public view {
        system.check();
    }
}

contract WholeSystemReachTest is Test {
    /// @dev The random run proves nothing unless it can really sell and resell.
    function test_TheModelSellsAndResells() public {
        vm.warp(1_800_000_000);
        WholeSystem system = new WholeSystem();
        // impact 0, buyer 0, first coin, untouched voucher, 3 editions
        system.buy(0, 0, [uint8(0), 0, 3], 0);
        system.list(0, 2, 5e6);
        system.buyListed(1 << 128, 1);
        system.check();
        (uint256 sales, uint256 resales) = system.reach();
        assertEq(sales, 1);
        assertEq(resales, 1);
    }
}
