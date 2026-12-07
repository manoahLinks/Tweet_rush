// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

/// @title TweetRushNames: public usernames for the TweetRush leaderboard
/// @notice One name per address, unique across all players. Names are public (they're for the leaderboard),
///         so this contract needs no FHE. Kept separate from TweetRush so the game never has to be redeployed
///         to change naming rules.
///
/// Rules: 3 to 16 characters, lowercase a-z, 0-9 and underscore. Clients lowercase before sending, so names are
/// effectively case-insensitive. Setting a new name releases the old one.
contract TweetRushNames {
    uint256 public constant MIN_LENGTH = 3;
    uint256 public constant MAX_LENGTH = 16;

    mapping(address player => string) private _nameOf;
    mapping(bytes32 nameHash => address player) private _ownerOf;

    event NameSet(address indexed player, string name, string previous);

    error InvalidName();
    error NameTaken();

    /// @notice Claim `name` for the caller, releasing the caller's previous name.
    function setName(string calldata name) external {
        if (!isValid(name)) revert InvalidName();
        bytes32 key = keccak256(bytes(name));
        address owner = _ownerOf[key];
        if (owner == msg.sender) return;
        if (owner != address(0)) revert NameTaken();

        string memory previous = _nameOf[msg.sender];
        if (bytes(previous).length > 0) delete _ownerOf[keccak256(bytes(previous))];
        _ownerOf[key] = msg.sender;
        _nameOf[msg.sender] = name;
        emit NameSet(msg.sender, name, previous);
    }

    function isValid(string calldata name) public pure returns (bool) {
        bytes calldata b = bytes(name);
        if (b.length < MIN_LENGTH || b.length > MAX_LENGTH) return false;
        for (uint256 i = 0; i < b.length; i++) {
            bytes1 c = b[i];
            bool ok = (c >= "a" && c <= "z") || (c >= "0" && c <= "9") || c == "_";
            if (!ok) return false;
        }
        return true;
    }

    /// @notice True if `name` is valid and nobody holds it.
    function isAvailable(string calldata name) external view returns (bool) {
        return isValid(name) && _ownerOf[keccak256(bytes(name))] == address(0);
    }

    function nameOf(address player) external view returns (string memory) {
        return _nameOf[player];
    }

    function ownerOf(string calldata name) external view returns (address) {
        return _ownerOf[keccak256(bytes(name))];
    }

    /// @notice Names for many players at once (empty string = no name), for the leaderboard.
    function namesOf(address[] calldata players) external view returns (string[] memory names) {
        names = new string[](players.length);
        for (uint256 i = 0; i < players.length; i++) names[i] = _nameOf[players[i]];
    }
}
