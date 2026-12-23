import { Wallet } from '@coral-xyz/anchor';
import { getOrCreateAssociatedTokenAccount } from '@solana/spl-token';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import localnetAdmin from '../../../../../keys/localnet/admin-bossj3JvwiNK7pvjr149DqdtJxf2gdygbcmEPTkb2F1.json';

export const getOrCreateATA = async (connection: Connection, mint: PublicKey, owner: PublicKey, payer: Keypair) => {
  const ata = await getOrCreateAssociatedTokenAccount(connection, payer, mint, owner, true);
  return ata.address;
};

// Program 0.6.0 can't create pools. The test pools were created on 0.5.7 and are loaded from
// dynamic-amm-quote/tests/fixtures/accounts. This wallet holds SOL, their tokens and their LP, and is
// the partner of the config pool and the owner of its lock escrow
export const mockWallet = new Wallet(Keypair.fromSecretKey(Uint8Array.from(localnetAdmin)));

export const BTC = new PublicKey('51W16s1VgmNssBsDQ4kcaYddiFcX3Rk8r7w6Szh53Bxu');
export const USDC = new PublicKey('DWGqPkCLVom2BJX92SUakqRV27Qsh1DunFy5rhWnpRdg');
export const USDT = new PublicKey('4otB84cQ72JD3GZm15Suf2Ciw1L5AeWoa1gwHZW6N8Qj');

// export const MAINNET = {
//   connection: new Connection(process.env.MAINNET_RPC_ENDPOINT as string),
//   cluster: 'mainnet-beta',
// };

// export const DEVNET = {
//   connection: new Connection('https://api.devnet.solana.com/', {
//     commitment: 'confirmed',
//   }),
//   cluster: 'devnet',
// };
