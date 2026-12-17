import { FetchRequest, JsonRpcProvider } from 'ethers'
import { identity, inspect } from '../sports-arbitrage/predict-check'

async function main() {
  const config = identity(process.env)
  console.log(config.hasKey ? '已在本地推导签名地址' : '仅有公开地址，无法签名')
  process.exitCode = 1
  for (const endpoint of ['https://bsc-dataseed.bnbchain.org/', 'https://bsc-rpc.publicnode.com']) {
    const request = new FetchRequest(endpoint)
    request.timeout = 10000
    const provider = new JsonRpcProvider(request, undefined, { batchMaxCount: 1 })
    try {
      const result = await inspect(provider, config)
      console.log(JSON.stringify(result, null, 2))
      if (config.hasKey && result.ownerMatches) process.exitCode = 0
      return
    } catch {
      console.error('链上读取未完成', new URL(endpoint).hostname)
    } finally {
      provider.destroy()
    }
  }
}
main().catch(() => {
  console.error('请检查 Predict 账户及签名配置格式')
  process.exitCode = 1
})
