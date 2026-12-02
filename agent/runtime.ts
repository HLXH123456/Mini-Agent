import { createInterface } from "node:readline/promises"
import { stdin, stdout } from "node:process"
import { request } from "./api.ts"
import { toolExecutor, tools } from "./tools.ts"
import { context } from "./context.ts"

class Runtime {
    
    private model
    private tools
    private messages

    public constructor() {
        this.model = "qwen3.8-flash"
        this.tools = tools
        this.messages = context.messages
    }

    async agent_loop(): Promise<void> {
        const readline = createInterface({
            input: stdin,
            output: stdout
        })
        try {
            while (true) {
                const input = await readline.question("")
                if (!input) continue
                if (input === "q") break
                this.messages.push({"role": "user", "content": input})
                // const response = await request(this.model, this.messages, this.tools)
                // const toolCall = response.output.filter(item => item.type === "function_call")
                // if (!toolCall) {
                //     this.messages.push({"role": "assistant", "content": response.output_text})
                // }
                // const toolCallResult = await toolExecutor(toolCall)
                // this.messages.push({"role": "assistant", "content": response.output_text, "functionCall": toolCallResult})
                // console.log(response)
                while (true) {
                    const response = await request(this.model, this.messages, this.tools)
                    const toolCalls = response.output.filter(item => item.type === "function_call")
                    if (toolCalls.length === 0) {
                        this.messages.push({
                            "role": "assistant",
                            "content": response.output_text
                        })
                        console.log(response.output_text)
                        break
                    }
                    this.messages.push(...toolCalls)
                    // 执行工具
                    const toolCallResults = await toolExecutor(toolCalls)
                    // 保存工具执行结果
                    this.messages.push(...toolCallResults)
                }
            }
        } finally{
            readline.close()
        }
    }
}

const runtime = new Runtime()
runtime.agent_loop()