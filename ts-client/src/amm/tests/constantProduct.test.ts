import { AnchorProvider, BN } from '@coral-xyz/anchor';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { CONSTANT_PRODUCT_DEFAULT_TRADE_FEE_BPS, DEFAULT_SLIPPAGE, PROGRAM_ID } from '../constants';
import AmmImpl from '../index';
import { derivePoolAddress, derivePoolAddressWithConfig, getOnchainTime } from '../utils';
import { BTC, getOrCreateATA, mockWallet, USDC } from './utils';
import { getMint, Mint } from '@solana/spl-token';

describe('Constant product pool', () => {
  const connection = new Connection('http://127.0.0.1:8899', 'confirmed');
  const provider = new AnchorProvider(connection, mockWallet, {
    commitment: connection.commitment,
  });

  let mockWalletBtcATA: PublicKey;
  let mockWalletUsdcATA: PublicKey;

  let btcMint: Mint;
  let usdcMint: Mint;

  let cpPoolFeeTiered: AmmImpl;
  let cpPoolConfig: AmmImpl;

  beforeAll(async () => {
    [mockWalletBtcATA, mockWalletUsdcATA] = await Promise.all(
      [BTC, USDC].map((mint) => getOrCreateATA(connection, mint, mockWallet.publicKey, mockWallet.payer)),
    );
    [btcMint, usdcMint] = await Promise.all([BTC, USDC].map((mint) => getMint(connection, mint)));
  });

  describe('With fee tier', () => {
    test('Load constant product pool', async () => {
      const tradeFeeBps = new BN(CONSTANT_PRODUCT_DEFAULT_TRADE_FEE_BPS);
      const poolKey = derivePoolAddress(
        connection,
        btcMint.address,
        usdcMint.address,
        btcMint.decimals,
        usdcMint.decimals,
        false,
        tradeFeeBps,
      );
      cpPoolFeeTiered = await AmmImpl.create(connection, poolKey);

      expect(poolKey.toBase58()).toBe(cpPoolFeeTiered.address.toBase58());
      expect(cpPoolFeeTiered.isStablePool).toBe(false);
      expect(cpPoolFeeTiered.tokenAMint.address.toString()).toBe(BTC.toString());
      expect(cpPoolFeeTiered.tokenBMint.address.toString()).toBe(USDC.toString());
    });

    test('Get pool mint and supply', async () => {
      const lpMint = cpPoolFeeTiered.getPoolTokenMint();
      expect(lpMint).toBeDefined();

      const lpSupply = await cpPoolFeeTiered.getLpSupply();
      expect(lpSupply).toBeDefined();
    });

    test('Get user balance', async () => {
      const poolBalance = await cpPoolFeeTiered.getUserBalance(mockWallet.publicKey);
      expect(poolBalance).toBeDefined();
    });

    test('Withdraw', async () => {
      await cpPoolFeeTiered.updateState();
      const lpTokenBalance = await cpPoolFeeTiered.getUserBalance(mockWallet.publicKey);
      const lpTokenToWithdraw = lpTokenBalance.div(new BN(2));

      const withdrawQuote = await cpPoolFeeTiered.getWithdrawQuote(lpTokenToWithdraw, 0);

      const withdrawTx = await cpPoolFeeTiered.withdraw(
        mockWallet.publicKey,
        withdrawQuote.poolTokenAmountIn,
        withdrawQuote.tokenAOutAmount,
        withdrawQuote.tokenBOutAmount,
      );

      try {
        const beforeTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletBtcATA)
          .then((v) => new BN(v.value.amount));
        const beforeTokenBBalance = await provider.connection
          .getTokenAccountBalance(mockWalletUsdcATA)
          .then((v) => new BN(v.value.amount));

        const withdrawResult = await provider.sendAndConfirm(withdrawTx);
        console.log('Withdraw', withdrawResult);

        const afterTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletBtcATA)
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

    test('Swap A → B', async () => {
      await cpPoolFeeTiered.updateState();
      const inAmountLamport = new BN(0.1 * 10 ** cpPoolFeeTiered.tokenAMint.decimals);
      const inTokenMint = new PublicKey(cpPoolFeeTiered.tokenAMint.address);

      const { swapOutAmount, minSwapOutAmount } = cpPoolFeeTiered.getSwapQuote(
        inTokenMint,
        inAmountLamport,
        DEFAULT_SLIPPAGE,
      );
      expect(swapOutAmount.toNumber()).toBeGreaterThan(0);

      const swapTx = await cpPoolFeeTiered.swap(mockWallet.publicKey, inTokenMint, inAmountLamport, minSwapOutAmount);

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
      await cpPoolFeeTiered.updateState();
      const inAmountLamport = new BN(0.1 * 10 ** cpPoolFeeTiered.tokenBMint.decimals);
      const inTokenMint = new PublicKey(cpPoolFeeTiered.tokenBMint.address);

      const { swapOutAmount, minSwapOutAmount } = cpPoolFeeTiered.getSwapQuote(
        inTokenMint,
        inAmountLamport,
        DEFAULT_SLIPPAGE,
      );
      expect(swapOutAmount.toNumber()).toBeGreaterThan(0);

      const swapTx = await cpPoolFeeTiered.swap(mockWallet.publicKey, inTokenMint, inAmountLamport, minSwapOutAmount);

      try {
        const beforeTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletBtcATA)
          .then((v) => new BN(v.value.amount));

        const swapResult = await provider.sendAndConfirm(swapTx);
        console.log('Swap Result of B → A', swapResult);

        const afterTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletBtcATA)
          .then((v) => new BN(v.value.amount));

        const tokenAReceived = afterTokenABalance.sub(beforeTokenABalance);
        expect(tokenAReceived.toString()).toBe(swapOutAmount.toString());
      } catch (error: any) {
        console.trace(error);
        throw new Error(error.message);
      }
    });
  });

  describe('With config', () => {
    test('Load constant product pool', async () => {
      const configs = await AmmImpl.getFeeConfigurations(connection);
      const poolKey = derivePoolAddressWithConfig(BTC, USDC, configs[0].publicKey, new PublicKey(PROGRAM_ID));
      cpPoolConfig = await AmmImpl.create(connection, poolKey);

      expect(poolKey.toBase58()).toBe(cpPoolConfig.address.toBase58());
      expect(cpPoolConfig.isStablePool).toBe(false);
      expect(cpPoolConfig.tokenAMint.address.toString()).toBe(BTC.toString());
      expect(cpPoolConfig.tokenBMint.address.toString()).toBe(USDC.toString());
      const poolFees = cpPoolConfig.poolState.fees;
      expect(poolFees.tradeFeeNumerator.gt(new BN(0))).toBe(true);
      expect(poolFees.protocolTradeFeeNumerator.gt(new BN(0))).toBe(true);
    });

    test('Get pool mint and supply', async () => {
      const lpMint = cpPoolConfig.getPoolTokenMint();
      expect(lpMint).toBeDefined();

      const lpSupply = await cpPoolConfig.getLpSupply();
      expect(lpSupply).toBeDefined();
    });

    test('Get user balance', async () => {
      const poolBalance = await cpPoolConfig.getUserBalance(mockWallet.publicKey);
      expect(poolBalance).toBeDefined();
    });

    test('Withdraw', async () => {
      await cpPoolConfig.updateState();
      const lpTokenBalance = await cpPoolConfig.getUserBalance(mockWallet.publicKey);
      const lpTokenToWithdraw = lpTokenBalance.div(new BN(2));

      const withdrawQuote = await cpPoolConfig.getWithdrawQuote(lpTokenToWithdraw, 0);

      const withdrawTx = await cpPoolConfig.withdraw(
        mockWallet.publicKey,
        withdrawQuote.poolTokenAmountIn,
        withdrawQuote.tokenAOutAmount,
        withdrawQuote.tokenBOutAmount,
      );

      try {
        const beforeTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletBtcATA)
          .then((v) => new BN(v.value.amount));
        const beforeTokenBBalance = await provider.connection
          .getTokenAccountBalance(mockWalletUsdcATA)
          .then((v) => new BN(v.value.amount));

        const withdrawResult = await provider.sendAndConfirm(withdrawTx);
        console.log('Withdraw', withdrawResult);

        const afterTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletBtcATA)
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

    test('Swap A → B', async () => {
      await cpPoolConfig.updateState();
      const inAmountLamport = new BN(0.1 * 10 ** cpPoolConfig.tokenAMint.decimals);
      const inTokenMint = new PublicKey(cpPoolConfig.tokenAMint.address);

      const { swapOutAmount, minSwapOutAmount } = cpPoolConfig.getSwapQuote(
        inTokenMint,
        inAmountLamport,
        DEFAULT_SLIPPAGE,
      );
      expect(swapOutAmount.toNumber()).toBeGreaterThan(0);

      const swapTx = await cpPoolConfig.swap(mockWallet.publicKey, inTokenMint, inAmountLamport, minSwapOutAmount);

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
      await cpPoolConfig.updateState();
      const inAmountLamport = new BN(0.1 * 10 ** cpPoolConfig.tokenBMint.decimals);
      const inTokenMint = new PublicKey(cpPoolConfig.tokenBMint.address);

      const { swapOutAmount, minSwapOutAmount } = cpPoolConfig.getSwapQuote(
        inTokenMint,
        inAmountLamport,
        DEFAULT_SLIPPAGE,
      );
      expect(swapOutAmount.toNumber()).toBeGreaterThan(0);

      const swapTx = await cpPoolConfig.swap(mockWallet.publicKey, inTokenMint, inAmountLamport, minSwapOutAmount);

      try {
        const beforeTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletBtcATA)
          .then((v) => new BN(v.value.amount));

        const swapResult = await provider.sendAndConfirm(swapTx);
        console.log('Swap Result of B → A', swapResult);

        const afterTokenABalance = await provider.connection
          .getTokenAccountBalance(mockWalletBtcATA)
          .then((v) => new BN(v.value.amount));

        const tokenAReceived = afterTokenABalance.sub(beforeTokenABalance);
        expect(tokenAReceived.toString()).toBe(swapOutAmount.toString());
      } catch (error: any) {
        console.trace(error);
        throw new Error(error.message);
      }
    });

    test('Swap with referral', async () => {
      await cpPoolConfig.updateState();
      const inAmountLamport = new BN(10 * 10 ** cpPoolConfig.tokenAMint.decimals);
      const inTokenMint = new PublicKey(cpPoolConfig.tokenAMint.address);

      const { swapOutAmount, minSwapOutAmount } = cpPoolConfig.getSwapQuote(
        inTokenMint,
        inAmountLamport,
        DEFAULT_SLIPPAGE,
      );
      expect(swapOutAmount.toNumber()).toBeGreaterThan(0);

      const referralKeypair = Keypair.generate();
      const referralATA = await getOrCreateATA(connection, inTokenMint, referralKeypair.publicKey, mockWallet.payer);

      const swapTx = await cpPoolConfig.swap(
        mockWallet.publicKey,
        inTokenMint,
        inAmountLamport,
        minSwapOutAmount,
        referralKeypair.publicKey,
      );

      try {
        const beforeTokenBalance = await provider.connection
          .getTokenAccountBalance(referralATA)
          .then((v) => new BN(v.value.amount));

        const swapResult = await provider.sendAndConfirm(swapTx);
        console.log('Swap Result of A → B', swapResult);

        const afterTokenBalance = await provider.connection
          .getTokenAccountBalance(referralATA)
          .then((v) => new BN(v.value.amount));

        const referralFeeReceived = afterTokenBalance.sub(beforeTokenBalance);
        expect(referralFeeReceived.gt(new BN(0))).toBe(true);
      } catch (error: any) {
        console.trace(error);
        throw new Error(error.message);
      }
    });

    test('Partner claim fee', async () => {
      const [beforeTokenABalance, beforeTokenBBalance] = await Promise.all([
        provider.connection.getTokenAccountBalance(mockWalletBtcATA).then((v) => new BN(v.value.amount)),
        provider.connection.getTokenAccountBalance(mockWalletUsdcATA).then((v) => new BN(v.value.amount)),
      ]);

      const tx = await cpPoolConfig.partnerClaimFees(
        mockWallet.publicKey,
        new BN(Number.MAX_SAFE_INTEGER),
        new BN(Number.MAX_SAFE_INTEGER),
      );

      tx.sign(mockWallet.payer);
      const txSig = await connection.sendRawTransaction(tx.serialize());
      await connection.confirmTransaction(txSig, 'finalized');

      const [afterTokenABalance, afterTokenBBalance] = await Promise.all([
        provider.connection.getTokenAccountBalance(mockWalletBtcATA).then((v) => new BN(v.value.amount)),
        provider.connection.getTokenAccountBalance(mockWalletUsdcATA).then((v) => new BN(v.value.amount)),
      ]);

      expect(afterTokenABalance.gt(beforeTokenABalance)).toBe(true);
      expect(afterTokenBBalance.gt(beforeTokenBBalance)).toBe(true);
    });

    test('Claim lock fee', async () => {
      await cpPoolConfig.updateState();
      const lockEscrow = await cpPoolConfig.getUserLockEscrow(mockWallet.publicKey);
      expect(lockEscrow!.fee.unClaimed.lp!.gt(new BN(0))).toBe(true);

      const [beforeTokenABalance, beforeTokenBBalance] = await Promise.all([
        provider.connection.getTokenAccountBalance(mockWalletBtcATA).then((v) => new BN(v.value.amount)),
        provider.connection.getTokenAccountBalance(mockWalletUsdcATA).then((v) => new BN(v.value.amount)),
      ]);

      const tx = await cpPoolConfig.claimLockFee(
        mockWallet.publicKey,
        new BN(Number.MAX_SAFE_INTEGER),
        mockWallet.publicKey,
      );
      await provider.sendAndConfirm(tx);

      const [afterTokenABalance, afterTokenBBalance] = await Promise.all([
        provider.connection.getTokenAccountBalance(mockWalletBtcATA).then((v) => new BN(v.value.amount)),
        provider.connection.getTokenAccountBalance(mockWalletUsdcATA).then((v) => new BN(v.value.amount)),
      ]);

      expect(afterTokenABalance.sub(beforeTokenABalance).eq(lockEscrow!.fee.unClaimed.tokenA)).toBe(true);
      expect(afterTokenBBalance.sub(beforeTokenBBalance).eq(lockEscrow!.fee.unClaimed.tokenB)).toBe(true);
    });
  });
});
