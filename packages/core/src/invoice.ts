// Invoice ids and invoice (vault) addresses, SPEC section 4. Must equal the Solidity results. Browser-safe.
import {
  concat,
  encodeAbiParameters,
  getContractAddress,
  keccak256,
  type Address,
  type Hex,
} from 'viem';
import { refHash, type Terms } from './terms.js';

/** Pure hash of the terms; it does not apply the link allow list. Use validateTerms first for untrusted input.
 * keccak256(abi.encode(chainId, factory, token, payee, amount, expiry, refHash)). */
export function invoiceId(terms: Terms, factory: Address): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'uint256' },
        { type: 'address' },
        { type: 'address' },
        { type: 'address' },
        { type: 'uint256' },
        { type: 'uint64' },
        { type: 'bytes32' },
      ],
      [BigInt(terms.chainId), factory, terms.token, terms.payee, terms.amount, terms.expiry, refHash(terms)],
    ),
  );
}

/** The vault implementation is created by the factory constructor: CREATE with nonce 1 (EIP-161). */
export function implementationAddress(factory: Address): Address {
  return getContractAddress({ opcode: 'CREATE', from: factory, nonce: 1n });
}

/** EIP-1167 minimal proxy creation code, as used by OpenZeppelin Clones. */
export function eip1167InitCode(implementation: Address): Hex {
  return concat(['0x3d602d80600a3d3981f3363d3d373d3d3d363d73', implementation, '0x5af43d82803e903d91602b57fd5bf3']);
}

/** Clones.predictDeterministicAddress(implementation, invoiceId, factory). */
export function invoiceAddress(terms: Terms, ctx: { factory: Address; vaultImplementation: Address }): Address {
  return getContractAddress({
    opcode: 'CREATE2',
    from: ctx.factory,
    salt: invoiceId(terms, ctx.factory),
    bytecode: eip1167InitCode(ctx.vaultImplementation),
  });
}
