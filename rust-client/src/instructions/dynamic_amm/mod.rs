use crate::*;
pub mod create_pool;
pub use create_pool::*;
pub mod deposit;
pub use deposit::*;
pub mod withdraw;
pub use withdraw::*;

pub mod swap;
pub use swap::*;

pub mod quote;
pub use quote::*;

pub mod get_pool_info;
pub use get_pool_info::*;

#[derive(Debug, Parser, Clone)]
pub enum DynamicAmmCommands {
    /// Create pool (deprecated, fails from program 0.6.0)
    CreatePool(CreateDynamicAmmPoolArgs),
    /// Deposit (deprecated, fails from program 0.6.0)
    Deposit(DepositDynamicAmmArgs),
    /// Withdraw
    Withdraw(WithdrawDynamicAmmArgs),
    /// Swap
    Swap(SwapDynamicAmmArgs),
    /// Quote
    Quote(QuoteDynamicAmmArgs),
    /// Get pool info
    GetPoolInfo(PoolInfoDynamicAmmArgs),
}
