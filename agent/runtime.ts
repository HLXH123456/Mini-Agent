import type { OpenAI } from "openai"
import { createInterface } from "node:readline/promises"
import { stdin, stdout } from "node:process"
import { fileURLToPath } from "node:url"
import { request } from "./api.ts"
import { toolExecutor, tools } from "./tools.ts"
import { context } from "./context.ts"
import config from "../config.json" with {type: 'json'}

export class Runtime {

    private model: string
    private tools: OpenAI.Responses.Tool[]
    private messages: OpenAI.Responses.ResponseInputItem[]

    public constructor() {
        this.model = config.model
        this.tools = tools
        this.messages = context.messages
    }

    /* 一轮用户输入：模型 ↔ 工具循环，直到模型不再请求工具 */
    public async step(userInput: string): Promise<void> {
        this.messages.push({"role": "user", "content": userInput})
        while (true) {
            const stream = await request(this.model, this.messages, this.tools)
            let assistant = ""
            const toolCalls: OpenAI.Responses.ResponseFunctionToolCall[] = []
            for await (const event of stream) {
                if (event.type === "response.reasoning_summary_text.delta" ||
                    event.type === "response.reasoning_text.delta") {
                    process.stdout.write(`\x1b[90m${event.delta}\x1b[0m`)
                } else if (event.type === "response.output_text.delta") {
                    assistant += event.delta
                    process.stdout.write(event.delta)
                } else if (event.type === "response.output_item.done") {
                    if (event.item.type === "function_call") {
                        toolCalls.push(event.item)
                    }
                } else if (event.type === "response.completed") {
                    break
                } else if (event.type === "response.failed") {
                    throw new Error(JSON.stringify(event.response))
                }
            }
            process.stdout.write("\n")

            /* 先把本轮 assistant 的输出写回历史：文本 + 每个 function_call。
               漏掉 function_call 这段，下一轮请求里的 function_call_output 就会
               报 "No tool call found for tool output with call_id ..." */
            if (assistant) {
                this.messages.push({"role": "assistant", "content": assistant})
            }
            for (const call of toolCalls) {
                this.messages.push({
                    "type": "function_call",
                    "call_id": call.call_id,
                    "name": call.name,
                    "arguments": call.arguments
                })
            }

            if (toolCalls.length === 0) {
                return
            }

            /* 执行工具并把每个 call_id 的结果写回历史 */
            const toolCallResults = await toolExecutor(toolCalls)
            this.messages.push(...toolCallResults)
        }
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
                await this.step(input)
            }
        } finally {
            readline.close()
        }
    }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const runtime = new Runtime()
    runtime.agent_loop()
}
