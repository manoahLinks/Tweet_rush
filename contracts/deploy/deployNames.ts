import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const deployed = await hre.deployments.deploy("TweetRushNames", { from: deployer, args: [], log: true });
  console.log(`TweetRushNames: ${deployed.address}`);
};
export default func;
func.id = "deploy_tweetRushNames"; // id required to prevent reexecution
func.tags = ["TweetRushNames"];
