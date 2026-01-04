import OpenAI from 'openai'

const SILICONFLOW_API_KEY = 'sk-ihjkooeplvugmjvxgcmoqamxasypxuzxjulzpbhpfqkamyud'
const SILICONFLOW_BASE_URL = 'https://api.siliconflow.cn/v1'
const MODEL = 'Pro/zai-org/GLM-4.7'

async function testSiliconFlow() {
  const client = new OpenAI({
    apiKey: SILICONFLOW_API_KEY,
    baseURL: SILICONFLOW_BASE_URL,
  })

  console.log('测试硅基流动 API 连接...')
  console.log(`模型: ${MODEL}`)
  console.log(`Base URL: ${SILICONFLOW_BASE_URL}`)

  try {
    const completion = await client.chat.completions.create({
      model: MODEL,
      messages: [
        {
          role: 'user',
          content: '你好，请简单介绍一下你自己',
        },
      ],
      temperature: 0.7,
    })

    const response = completion.choices[0]?.message?.content
    console.log('\n=== API 调用成功 ===')
    console.log('响应内容:')
    console.log(response)

    console.log('\n=== 令牌使用统计 ===')
    const usage = completion.usage
    if (usage) {
      console.log(`Prompt tokens: ${usage.prompt_tokens}`)
      console.log(`Completion tokens: ${usage.completion_tokens}`)
      console.log(`Total tokens: ${usage.total_tokens}`)
    }

    return true
  } catch (error) {
    console.error('\n=== API 调用失败 ===')
    if (error instanceof OpenAI.APIError) {
      console.error(`状态码: ${error.status}`)
      console.error(`错误类型: ${error.type}`)
      console.error(`错误信息: ${error.message}`)
    } else {
      console.error(error)
    }
    return false
  }
}

testSiliconFlow()
  .then((success) => {
    console.log(`\n测试${success ? '通过' : '失败'}`)
    process.exit(success ? 0 : 1)
  })
  .catch((error) => {
    console.error('测试执行异常:', error)
    process.exit(1)
  })
