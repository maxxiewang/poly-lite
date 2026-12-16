import { AddressesByChainId, ChainId, ECDSAValidatorAbi, OrderBuilder, Side } from '@predictdotfun/sdk'
import { Contract, computeAddress, formatEther, getAddress, parseEther, type JsonRpcProvider } from 'ethers'

export function identity(env: Record<string, string | undefined>) {
  const account = getAddress(env.PREDICT_FUN_ACCOUNT || '')
  const value = env.PREDICT_FUN_PRIVATE_KEY?.trim() || ''
  // A pasted public address is useful for read-only checks but cannot sign.
  if (/^0x[0-9a-f]{40}$/i.test(value)) return { account, signer: getAddress(value), hasKey: false }
  if (!value) return { account, signer: getAddress(env.PREDICT_FUN_SIGNER_ADDRESS || ''), hasKey: false }
  if (!/^(0x)?[a-f0-9]{64}$/i.test(value)) throw Error('invalid configuration')
  const signer = computeAddress('0x' + value.replace(/^0x/i, ''))
  return { account, signer, hasKey: true }
}

export async function inspect(provider: JsonRpcProvider, { account, signer }: ReturnType<typeof identity>) {
  const chain = ChainId.BnbMainnet
  const [network, height] = await Promise.all([provider.getNetwork(), provider.getBlockNumber()])
  if (network.chainId !== BigInt(chain)) throw Error('wrong network')
  const blockTag = height - 12
  const addresses = AddressesByChainId[chain]
  const validator = new Contract(addresses.ECDSA_VALIDATOR, ECDSAValidatorAbi, provider)
  const owner = await validator.ecdsaValidatorStorage(account, { blockTag })
  if (getAddress(owner) !== signer) return { blockTag, ownerMatches: false }
  const builder = await OrderBuilder.make(chain)
  const scopes = [false, true].flatMap((isYieldBearing) =>
    [false, true].map((isNegRisk) => ({
      isYieldBearing,
      isNegRisk,
      steps: builder.getApprovalSteps({ operation: 'TRADE', side: Side.BUY, isYieldBearing, isNegRisk }),
    })),
  )
  const token = new Contract(addresses.USDT, ['function balanceOf(address) view returns(uint256)'], provider)
  const [balance, gas, approvals] = await Promise.all([
    token.balanceOf(account, { blockTag }),
    provider.getBalance(signer, blockTag),
    Promise.all(
      scopes.map(async ({ isYieldBearing, isNegRisk, steps }) => {
        const checks = await Promise.all(
          steps.map(async (step) => {
            if (step.type === 'ERC20_ALLOWANCE') {
              const erc20 = new Contract(
                step.token,
                ['function allowance(address,address) view returns(uint256)'],
                provider,
              )
              const allowance = await erc20.allowance(account, step.spender, { blockTag })
              return { id: step.id, sufficient: allowance >= parseEther('5'), zero: allowance === BigInt(0) }
            }
            const erc1155 = new Contract(
              step.token,
              ['function isApprovedForAll(address,address) view returns(bool)'],
              provider,
            )
            return {
              id: step.id,
              sufficient: await erc1155.isApprovedForAll(account, step.spender, { blockTag }),
            }
          }),
        )
        return {
          isYieldBearing,
          isNegRisk,
          approvedFor5: checks.length > 0 && checks.every((c) => c.sufficient),
          checks,
        }
      }),
    ),
  ])
  return { blockTag, ownerMatches: true, usdt: formatEther(balance), signerBNB: formatEther(gas), approvals }
}
