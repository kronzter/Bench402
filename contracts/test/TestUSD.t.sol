// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TestUSD} from "../src/TestUSD.sol";

interface TokenVm {
    function prank(address sender) external;
    function expectRevert(bytes4 selector) external;
    function expectEmit(bool topic1, bool topic2, bool topic3, bool data, address emitter) external;
}

contract TestUSDTest {
    event Transfer(address indexed from, address indexed to, uint256 value);
    TokenVm private constant vm = TokenVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    TestUSD private token;
    address private constant LAB = address(0x1AB);
    address private constant BUYER = address(0xB0B);

    function setUp() public {
        token = new TestUSD(LAB);
    }

    function testMintIncreasesBuyerExactly60000AndUsesSixDecimals() public {
        uint256 beforeBalance = token.balanceOf(BUYER);
        vm.expectEmit(true, true, false, true, address(token));
        emit Transfer(address(0), BUYER, 60_000);
        vm.prank(LAB);
        token.mint(BUYER, 60_000);
        require(token.balanceOf(BUYER) - beforeBalance == 60_000, "mint delta");
        require(token.totalSupply() == 60_000 && token.decimals() == 6, "supply/decimals");
    }

    function testUnauthorizedMintRejected() public {
        vm.expectRevert(TestUSD.NotLab.selector);
        vm.prank(BUYER);
        token.mint(BUYER, 60_000);
        require(token.balanceOf(BUYER) == 0, "unauthorized mint changed balance");
    }

    function testBoundedApprovalSpentAndTransfer() public {
        vm.prank(LAB);
        token.mint(BUYER, 60_000);
        vm.prank(BUYER);
        token.approve(address(this), 20_000);
        require(token.transferFrom(BUYER, address(this), 20_000), "transferFrom return");
        require(token.allowance(BUYER, address(this)) == 0, "allowance not consumed");
        require(token.transfer(LAB, 20_000), "transfer return");
        require(token.balanceOf(LAB) == 20_000 && token.balanceOf(BUYER) == 40_000, "transfer");
        vm.expectRevert(TestUSD.InsufficientAllowance.selector);
        // Return data is irrelevant for this expected revert.
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transferFrom(BUYER, address(this), 1);
    }

    function testUnlimitedApprovalRejectedAndZeroApprovalAllowed() public {
        vm.expectRevert(TestUSD.UnboundedApproval.selector);
        vm.prank(BUYER);
        token.approve(address(this), type(uint256).max);
        vm.prank(BUYER);
        token.approve(address(this), 0);
    }

    function testZeroRecipientAndInsufficientBalanceRejected() public {
        vm.expectRevert(TestUSD.ZeroAddress.selector);
        vm.prank(LAB);
        token.mint(address(0), 1);
        vm.expectRevert(TestUSD.InsufficientBalance.selector);
        vm.prank(BUYER);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(LAB, 1);
    }

    function testFuzzTransferConservation(uint128 value, uint128 sent) public {
        uint256 amount = value;
        uint256 moved = uint256(sent) % (amount + 1);
        vm.prank(LAB);
        token.mint(BUYER, amount);
        vm.prank(BUYER);
        require(token.transfer(LAB, moved), "transfer return");
        require(token.balanceOf(BUYER) == amount - moved, "sender balance");
        require(token.balanceOf(LAB) == moved && token.totalSupply() == amount, "conservation");
    }
}
