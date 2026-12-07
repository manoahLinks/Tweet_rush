import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { TweetRushNames } from "../types";

describe("TweetRushNames", function () {
  let a: HardhatEthersSigner;
  let b: HardhatEthersSigner;
  let names: TweetRushNames;

  beforeEach(async function () {
    [, a, b] = await ethers.getSigners();
    names = (await (await ethers.getContractFactory("TweetRushNames")).deploy()) as unknown as TweetRushNames;
  });

  it("sets a name and looks it up both ways", async function () {
    await (await names.connect(a).setName("wordsmith")).wait();
    expect(await names.nameOf(a.address)).to.equal("wordsmith");
    expect(await names.ownerOf("wordsmith")).to.equal(a.address);
    expect(await names.isAvailable("wordsmith")).to.equal(false);
    expect(await names.namesOf([a.address, b.address])).to.deep.equal(["wordsmith", ""]);
  });

  it("keeps names unique", async function () {
    await (await names.connect(a).setName("wordsmith")).wait();
    await expect(names.connect(b).setName("wordsmith")).to.be.revertedWithCustomError(names, "NameTaken");
    await (await names.connect(a).setName("wordsmith")).wait(); // re-setting your own name is a no-op
  });

  it("releases the old name on a change", async function () {
    await (await names.connect(a).setName("first_name")).wait();
    await (await names.connect(a).setName("second")).wait();
    expect(await names.nameOf(a.address)).to.equal("second");
    expect(await names.isAvailable("first_name")).to.equal(true);
    await (await names.connect(b).setName("first_name")).wait();
    expect(await names.ownerOf("first_name")).to.equal(b.address);
  });

  it("rejects invalid names", async function () {
    for (const bad of ["ab", "a".repeat(17), "Caps", "has space", "dash-name", "émile", ""]) {
      expect(await names.isValid(bad), bad).to.equal(false);
      await expect(names.connect(a).setName(bad)).to.be.revertedWithCustomError(names, "InvalidName");
    }
    for (const good of ["abc", "a".repeat(16), "player_1", "999"]) expect(await names.isValid(good), good).to.equal(true);
  });
});
