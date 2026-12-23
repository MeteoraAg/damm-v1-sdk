import { AnchorProvider, BN } from '@coral-xyz/anchor';
import { Connection, PublicKey } from '@solana/web3.js';
import { DEFAULT_SLIPPAGE, MAINNET_POOL, STABLE_SWAP_DEFAULT_TRADE_FEE_BPS } from '../constants';
import AmmImpl from '../index';
import { derivePoolAddress } from '../utils';
import { getOrCreateATA, mockWallet, USDC, USDT } from './utils';
import { getMint, Mint, NATIVE_MINT } from '@solana/spl-token';

const connection = new Connection('http://127.0.0.1:8899', 'confirmed');
const provider = new AnchorProvider(connection, mockWallet, {
  commitment: connection.commitment,
});

describe('Stable Swap pool', () => {
  let mockWalletUsdtATA: PublicKey;
  let mockWalletUsdcATA: PublicKey;

  let usdtMint: Mint;
  let usdcMint: Mint;

  let stableSwapFeeTiered: AmmImpl;

  beforeAll(async () => {
    [mockWalletUsdtATA, mockWalletUsdcATA] = await Promise.all(
      [USDT, USDC].map((m) => getOrCreateATA(connection, m, mockWallet.publicKey, mockWallet.payer)),
    );
    [usdtMint, usdcMint] = await Promise.all([USDT, USDC].map((mint) => getMint(connection, mint)));
  });

  describe('With fee tier', () => {
    test('Load stable swap pool', async () => {
      const tradeFeeBps = new BN(STABLE_SWAP_DEFAULT_TRADE_FEE_BPS);
      const poolKey = derivePoolAddress(
        connection,
        usdtMint.address,
        usdcMint.address,
        usdtMint.decimals,
        usdcMint.decimals,
        true,
        tradeFeeBps,
      );
      stableSwapFeeTiered = await AmmImpl.create(connection, poolKey);

      expect(poolKey.toBase58()).toBe(stableSwapFeeTiered.address.toBase58());
      expect(stableSwapFeeTiered.isStablePool).toBe(true);
      expect(stableSwapFeeTiered.tokenAMint.address.toString()).toBe(USDT.toString());
      expect(stableSwapFeeTiered.tokenBMint.address.toString()).toBe(USDC.toString());
    });

    test('Get pool mint and supply', async () => {
      const lpMint = stableSwapFeeTiered.getPoolTokenMint();
      expect(lpMint).toBeDefined();

      const lpSupply = await stableSwapFeeTiered.getLpSupply();
      expect(lpSupply).toBeDefined();
    });

    test('Get user balance', async () => {
      const poolBalance = await stableSwapFeeTiered.getUserBalance(mockWallet.publicKey);
      expect(poolBalance).toBeDefined();
    });

    test('Withdraw', async () => {
      await stableSwapFeeTiered.updateState();
      const lpTokenBalance = await stableSwapFeeTiered.getUserBalance(mockWallet.publicKey);
      const lpTokenToWithdraw = lpTokenBalance.div(new BN(2));

      const withdrawQuote = await stableSwapFeeTiered.getWithdrawQuote(lpTokenToWithdraw, 0);

      const withdrawTx = await stableSwapFeeTiered.withdraw(
        mockWallet.publicKey,
        withdrawQuote.poolTokenAmountIn,
        withdrawQuote.tokenAOutAmount,
        withdrawQuote.tokenBOutAmount,
      );

      try {
        const beforeTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletUsdtATA)
          .then((v) => new BN(v.value.amount));
        const beforeTokenBBalance = await provider.connection
          .getTokenAccountBalance(mockWalletUsdcATA)
          .then((v) => new BN(v.value.amount));

        const withdrawResult = await provider.sendAndConfirm(withdrawTx);
        console.log('Withdraw', withdrawResult);

        const afterTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletUsdtATA)
          .then((v) => new BN(v.value.amount));
        const afterTokenBBalance = await provider.connection
          .getTokenAccountBalance(mockWalletUsdcATA)
          .then((v) => new BN(v.value.amount));

        const tokenAWithdrawn = afterTokenABalance.sub(beforeTokenABalance);
        const tokenBWithdrawn = afterTokenBBalance.sub(beforeTokenBBalance);
        expect(tokenAWithdrawn.eq(withdrawQuote.tokenAOutAmount)).toBe(true);
        expect(tokenBWithdrawn.eq(withdrawQuote.tokenBOutAmount)).toBe(true);
      } catch (error: any) {
        console.trace(error);
        throw new Error(error.message);
      }
    });

    test('Withdraw with a zero minimum returns both tokens', async () => {
      await stableSwapFeeTiered.updateState();
      const lpTokenBalance = await stableSwapFeeTiered.getUserBalance(mockWallet.publicKey);
      const withdrawQuote = stableSwapFeeTiered.getWithdrawQuote(lpTokenBalance.div(new BN(2)), 0);

      const getBalances = () =>
        Promise.all(
          [mockWalletUsdtATA, mockWalletUsdcATA].map((ata) =>
            connection.getTokenAccountBalance(ata).then((v) => new BN(v.value.amount)),
          ),
        );
      const [beforeTokenABalance, beforeTokenBBalance] = await getBalances();

      const withdrawTx = await stableSwapFeeTiered.withdraw(
        mockWallet.publicKey,
        withdrawQuote.poolTokenAmountIn,
        withdrawQuote.tokenAOutAmount,
        new BN(0),
      );
      await provider.sendAndConfirm(withdrawTx);

      const [afterTokenABalance, afterTokenBBalance] = await getBalances();
      expect(afterTokenABalance.sub(beforeTokenABalance).eq(withdrawQuote.tokenAOutAmount)).toBe(true);
      expect(afterTokenBBalance.sub(beforeTokenBBalance).eq(withdrawQuote.tokenBOutAmount)).toBe(true);
    });

    test('Swap A → B', async () => {
      await stableSwapFeeTiered.updateState();
      const inAmountLamport = new BN(0.1 * 10 ** stableSwapFeeTiered.tokenAMint.decimals);
      const inTokenMint = new PublicKey(stableSwapFeeTiered.tokenAMint.address);

      const { swapOutAmount, minSwapOutAmount } = stableSwapFeeTiered.getSwapQuote(
        inTokenMint,
        inAmountLamport,
        DEFAULT_SLIPPAGE,
      );
      expect(swapOutAmount.toNumber()).toBeGreaterThan(0);

      const swapTx = await stableSwapFeeTiered.swap(
        mockWallet.publicKey,
        inTokenMint,
        inAmountLamport,
        minSwapOutAmount,
      );

      try {
        const beforeTokenBBalance = await provider.connection
          .getTokenAccountBalance(mockWalletUsdcATA)
          .then((v) => new BN(v.value.amount));

        const swapResult = await provider.sendAndConfirm(swapTx);
        console.log('Swap Result of A → B', swapResult);

        const afterTokenBBalance = await provider.connection
          .getTokenAccountBalance(mockWalletUsdcATA)
          .then((v) => new BN(v.value.amount));

        const tokenBReceived = afterTokenBBalance.sub(beforeTokenBBalance);
        expect(tokenBReceived.toString()).toBe(swapOutAmount.toString());
      } catch (error: any) {
        console.trace(error);
        throw new Error(error.message);
      }
    });

    test('Swap B → A', async () => {
      await stableSwapFeeTiered.updateState();
      const inAmountLamport = new BN(0.1 * 10 ** stableSwapFeeTiered.tokenBMint.decimals);
      const inTokenMint = new PublicKey(stableSwapFeeTiered.tokenBMint.address);

      const { swapOutAmount, minSwapOutAmount } = stableSwapFeeTiered.getSwapQuote(
        inTokenMint,
        inAmountLamport,
        DEFAULT_SLIPPAGE,
      );
      expect(swapOutAmount.toNumber()).toBeGreaterThan(0);

      const swapTx = await stableSwapFeeTiered.swap(
        mockWallet.publicKey,
        inTokenMint,
        inAmountLamport,
        minSwapOutAmount,
      );

      try {
        const beforeTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletUsdtATA)
          .then((v) => new BN(v.value.amount));

        const swapResult = await provider.sendAndConfirm(swapTx);
        console.log('Swap Result of B → A', swapResult);

        const afterTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletUsdtATA)
          .then((v) => new BN(v.value.amount));

        const tokenAReceived = afterTokenABalance.sub(beforeTokenABalance);
        expect(tokenAReceived.toString()).toBe(swapOutAmount.toString());
      } catch (error: any) {
        console.trace(error);
        throw new Error(error.message);
      }
    });
  });
});

describe('LST pool', () => {
  let mockWalletMsolATA: PublicKey;

  let lstPool: AmmImpl;

  let mSolMint: Mint;

  beforeAll(async () => {
    mSolMint = await getMint(connection, new PublicKey('mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So'));

    mockWalletMsolATA = await getOrCreateATA(connection, mSolMint.address, mockWallet.publicKey, mockWallet.payer);

    lstPool = await AmmImpl.create(connection, MAINNET_POOL.SOL_MSOL);
  });

  test('Is LST', () => {
    expect(lstPool.isLST).toBe(true);
  });

  test('Swap SOL -> mSOL', async () => {
    await lstPool.updateState();
    const inAmountLamport = new BN(5 * 10 ** 9);
    const inTokenMint = NATIVE_MINT;

    const { swapOutAmount, minSwapOutAmount } = await lstPool.getSwapQuote(
      inTokenMint,
      inAmountLamport,
      DEFAULT_SLIPPAGE,
    );
    expect(swapOutAmount.toNumber()).toBeGreaterThan(0);

    const swapTx = await lstPool.swap(mockWallet.publicKey, inTokenMint, inAmountLamport, minSwapOutAmount);
    swapTx.sign(mockWallet.payer);

    try {
      const beforeMsolBalance = await provider.connection
        .getTokenAccountBalance(mockWalletMsolATA)
        .then((v) => new BN(v.value.amount));

      const swapResult = await provider.sendAndConfirm(swapTx);
      console.log('Swap Result of SOL → mSOL', swapResult);

      const afterMsolBalance = await provider.connection
        .getTokenAccountBalance(mockWalletMsolATA)
        .then((v) => new BN(v.value.amount));

      const mSolReceived = afterMsolBalance.sub(beforeMsolBalance);
      expect(mSolReceived.gte(minSwapOutAmount)).toBe(true);
      // This is true when the profit drip is not too fast
      // expect(mSolReceived.toString()).toBe(swapOutAmount.toString());
    } catch (error: any) {
      console.trace(error);
      throw new Error(error.message);
    }
  });

  test('Swap mSOL -> SOL', async () => {
    await lstPool.updateState();
    const inAmountLamport = new BN(1 * 10 ** 9);
    const inTokenMint = mSolMint.address;

    const { swapOutAmount, minSwapOutAmount } = await lstPool.getSwapQuote(
      inTokenMint,
      inAmountLamport,
      DEFAULT_SLIPPAGE,
    );
    expect(swapOutAmount.toNumber()).toBeGreaterThan(0);

    const swapTx = await lstPool.swap(mockWallet.publicKey, inTokenMint, inAmountLamport, minSwapOutAmount);
    swapTx.sign(mockWallet.payer);

    try {
      const beforeSolBalance = await provider.connection.getBalance(mockWallet.publicKey);

      const swapResult = await provider.sendAndConfirm(swapTx);
      console.log('Swap Result of mSOL → SOL', swapResult);

      await getOrCreateATA(connection, NATIVE_MINT, mockWallet.publicKey, mockWallet.payer);

      const afterSolBalance = await provider.connection.getBalance(mockWallet.publicKey);

      const solReceived = afterSolBalance - beforeSolBalance + 10000.0; // 0.000005 * 2 * 10 ** 9, tx fee for swap + create ATA
      expect(solReceived).toBeGreaterThanOrEqual(minSwapOutAmount.toNumber());
      // This is true when the profit drip is not too fast
      // expect(solReceived).toBe(swapOutAmount.toNumber());
    } catch (error: any) {
      console.trace(error);
      throw new Error(error.message);
    }
  });

  test('Get pool mint and supply', async () => {
    const lpMint = lstPool.getPoolTokenMint();
    expect(lpMint).toBeDefined();

    const lpSupply = await lstPool.getLpSupply();
    expect(lpSupply).toBeDefined();
  });

  test('Get user balance', async () => {
    await lstPool.updateState();
    const poolBalance = await lstPool.getUserBalance(mockWallet.publicKey);
    expect(poolBalance).toBeDefined();
  });

  test('Withdraw', async () => {
    await lstPool.updateState();
    const lpTokenBalance = await lstPool.getUserBalance(mockWallet.publicKey);
    const lpTokenToWithdraw = lpTokenBalance.div(new BN(2));

    const withdrawQuote = await lstPool.getWithdrawQuote(lpTokenToWithdraw, DEFAULT_SLIPPAGE);

    const withdrawTx = await lstPool.withdraw(
      mockWallet.publicKey,
      withdrawQuote.poolTokenAmountIn,
      withdrawQuote.tokenAOutAmount,
      withdrawQuote.tokenBOutAmount,
    );

    try {
      const beforeTokenABalance = new BN(await provider.connection.getBalance(mockWallet.publicKey));
      const beforeTokenBBalance = await provider.connection
        .getTokenAccountBalance(mockWalletMsolATA)
        .then((v) => new BN(v.value.amount));

      const withdrawResult = await provider.sendAndConfirm(withdrawTx);
      console.log('Withdraw', withdrawResult);

      const afterTokenABalance = new BN(await provider.connection.getBalance(mockWallet.publicKey));
      const afterTokenBBalance = await provider.connection
        .getTokenAccountBalance(mockWalletMsolATA)
        .then((v) => new BN(v.value.amount));

      const tokenAWithdrawn = afterTokenABalance.sub(beforeTokenABalance);
      const tokenBWithdrawn = afterTokenBBalance.sub(beforeTokenBBalance);

      expect(tokenAWithdrawn.gte(withdrawQuote.minTokenAOutAmount)).toBe(true);
      expect(tokenBWithdrawn.gte(withdrawQuote.minTokenBOutAmount)).toBe(true);
    } catch (error: any) {
      console.trace(error);
      throw new Error(error.message);
    }
  });
});
