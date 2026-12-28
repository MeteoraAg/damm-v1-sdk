import AmmImpl from '..';
import { BTC, mockWallet, USDC, USDT } from './utils';
import {
  CONSTANT_PRODUCT_DEFAULT_TRADE_FEE_BPS,
  MAINNET_POOL,
  PROGRAM_ID,
  STABLE_SWAP_DEFAULT_TRADE_FEE_BPS,
  U64_MAX,
} from '../constants';
import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { AnchorProvider, BN } from '@coral-xyz/anchor';
import DynamicAmmError from '../error';
import { NATIVE_MINT } from '@solana/spl-token';
import { derivePoolAddress, derivePoolAddressWithConfig } from '../utils';
import { ActivationType } from '../types';

const EXCEEDED_SLIPPAGE = 6004;
const ENDPOINT_DEPRECATED = 6066;

describe('Error parsing', () => {
  const connection = new Connection('http://127.0.0.1:8899', 'confirmed');
  const provider = new AnchorProvider(connection, mockWallet, {
    commitment: connection.commitment,
  });
  const owner = mockWallet.publicKey;
  const amount = new BN(1_000_000);

  let stablePool: AmmImpl;
  let cpPool: AmmImpl;
  let lstPool: AmmImpl;

  const expectError = async (transactions: Transaction | Transaction[], errorCode: number) => {
    const send = async () => {
      for (const transaction of [transactions].flat()) {
        await provider.sendAndConfirm(transaction);
      }
    };
    const error = await send().then(
      () => null,
      (error) => new DynamicAmmError(error),
    );
    expect(error?.errorCode).toBe(errorCode);
  };

  beforeAll(async () => {
    stablePool = await AmmImpl.create(
      connection,
      derivePoolAddress(connection, USDT, USDC, 6, 6, true, new BN(STABLE_SWAP_DEFAULT_TRADE_FEE_BPS)),
    );
    cpPool = await AmmImpl.create(
      connection,
      derivePoolAddress(connection, BTC, USDC, 8, 6, false, new BN(CONSTANT_PRODUCT_DEFAULT_TRADE_FEE_BPS)),
    );
    lstPool = await AmmImpl.create(connection, MAINNET_POOL.SOL_MSOL);
  });

  test('Should throw slippage error', async () => {
    for (const pool of [cpPool, lstPool, stablePool]) {
      await expectError(await pool.swap(owner, pool.tokenAMint.address, amount, U64_MAX), EXCEEDED_SLIPPAGE);
    }
  });

  describe('Deprecated endpoints', () => {
    test('Create pool', async () => {
      const [config] = await AmmImpl.getFeeConfigurations(connection);
      const newPool = [connection, owner, USDT, BTC, amount, amount] as const;

      await expectError(await AmmImpl.createPermissionlessPool(...newPool, false, new BN(25)), ENDPOINT_DEPRECATED);
      await expectError(await AmmImpl.createPermissionlessPool(...newPool, false, new BN(100)), ENDPOINT_DEPRECATED);
      await expectError(
        await AmmImpl.createPermissionlessConstantProductPoolWithConfig(...newPool, config.publicKey),
        ENDPOINT_DEPRECATED,
      );
      await expectError(
        await AmmImpl.createPermissionlessConstantProductPoolWithConfig2(...newPool, config.publicKey),
        ENDPOINT_DEPRECATED,
      );
      await expectError(
        await AmmImpl.createPermissionlessConstantProductMemecoinPoolWithConfig(...newPool, config.publicKey, {
          isMinted: true,
        }),
        ENDPOINT_DEPRECATED,
      );
      await expectError(
        await AmmImpl.createCustomizablePermissionlessConstantProductPool(
          connection,
          owner,
          BTC,
          NATIVE_MINT,
          amount,
          amount,
          {
            tradeFeeNumerator: 2500,
            activationType: ActivationType.Timestamp,
            activationPoint: null,
            hasAlphaVault: false,
            padding: Array(90).fill(0),
          },
        ),
        ENDPOINT_DEPRECATED,
      );
    });

    test('Deposit', async () => {
      const cpQuote = cpPool.getDepositQuote(amount, new BN(0), true, 1);
      await expectError(
        await cpPool.deposit(owner, cpQuote.tokenAInAmount, cpQuote.tokenBInAmount, cpQuote.minPoolTokenAmountOut),
        ENDPOINT_DEPRECATED,
      );
      await expectError(await stablePool.deposit(owner, amount, amount, new BN(0)), ENDPOINT_DEPRECATED);
    });

    test('Lock liquidity', async () => {
      const [config] = await AmmImpl.getFeeConfigurations(connection);
      const configPool = await AmmImpl.create(
        connection,
        derivePoolAddressWithConfig(BTC, USDC, config.publicKey, new PublicKey(PROGRAM_ID)),
      );

      // `owner` has a lock escrow in this pool, so this only calls `lock`
      await expectError(await configPool.lockLiquidity(owner, amount), ENDPOINT_DEPRECATED);
      // `create_lock_escrow` comes first for a new owner
      await expectError(
        await configPool.lockLiquidity(Keypair.generate().publicKey, amount, owner),
        ENDPOINT_DEPRECATED,
      );
    });
  });
});
