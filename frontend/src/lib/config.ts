// The contract's first day (block.timestamp / dayLength at deploy time on Sepolia).
// Used only to show friendly puzzle numbers (#1, #2, ...).
export const LAUNCH_DAY = 20793n;

export const APP_URL = typeof window !== "undefined" ? window.location.origin : "";
