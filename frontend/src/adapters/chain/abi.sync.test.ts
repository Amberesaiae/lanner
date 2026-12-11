import { describe, expect, it } from 'vitest';
import { compileContracts } from '../../../scripts/compile.mjs';
import { identityRegistryAbi, payeeRegistryAbi, routerAbi } from './abi.generated';

describe('abi.generated.ts', () => {
  const c = compileContracts();
  it('matches contracts/src (run `npm run abi` if this fails)', () => {
    expect(routerAbi).toEqual(c.SpritePayRouter.abi);
    expect(payeeRegistryAbi).toEqual(c.PayeeRegistry.abi);
    expect(identityRegistryAbi).toEqual(c.IdentityRegistry.abi);
  });
});
