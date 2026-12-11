export interface Artifact { abi: readonly unknown[]; bytecode: `0x${string}` }
export function compileContracts(): { MockERC20: Artifact; PayeeRegistry: Artifact; LannerRouter: Artifact; IdentityRegistry: Artifact; OddERC20: Artifact; MockSmartWallet: Artifact; MockSmartWalletFactory: Artifact };
