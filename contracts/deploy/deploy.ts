import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

// Day length in seconds. 86400 = real daily game; set DAY_LENGTH=600 for a 10-minute demo day.
const DAY_LENGTH = Number(process.env.DAY_LENGTH ?? 86_400);

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  const deployed = await deploy("TweetRush", {
    from: deployer,
    args: [DAY_LENGTH],
    log: true,
  });

  console.log(`TweetRush: ${deployed.address} (dayLength=${DAY_LENGTH}s)`);
};
export default func;
func.id = "deploy_tweetRush"; // id required to prevent reexecution
func.tags = ["TweetRush"];
