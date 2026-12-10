export interface Artifact { abi: readonly unknown[]; bytecode: `0x${string}` }
export function compileContracts(): { MockERC20: Artifact; PayeeRegistry: Artifact; SpritePayRouter: Artifact; IdentityRegistry: Artifact; OddERC20: Artifact; MockSmartWallet: Artifact; MockSmartWalletFactory: Artifact };
