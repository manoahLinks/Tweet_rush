// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import { FHE } from "@fhevm/solidity/lib/FHE.sol";
import { TweetRush } from "../TweetRush.sol";

/// @notice TEST ONLY. Lets a test account decrypt today's secret word so tests can check feedback.
///         Never deploy this: it defeats the whole point of TweetRush.
contract TweetRushHarness is TweetRush {
    constructor(uint256 dayLength_) TweetRush(dayLength_) {}

    function debugAllowWord() external {
        FHE.allow(_days[currentDay()].word, msg.sender);
    }
}
