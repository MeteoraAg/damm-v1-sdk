# Mercurial Dynamic AMM CLI

# Build
`cargo build -p cli`

# Example

```
$cli --rpc-url $rpc --priority-fee $priority_fee --keypair-path $root_keypair dynamic-amm withdraw\
 --pool $pool --pool-token-amount $pool_token_amount --minimum-a-token-out $minimum_a_token_out --minimum-b-token-out $minimum_b_token_out
```

`create-pool` and `deposit` are deprecated. They fail with `EndpointDeprecated` from program 0.6.0.
