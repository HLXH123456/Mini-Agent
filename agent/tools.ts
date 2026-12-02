import { OpenAI } from "openai"
import {Sandbox} from "./sandbox.ts"

type ToolHandler = (args: any) => Promise<unknown> | unknown

const sandbox = Sandbox.sandbox

async function bash(command: string): Promise<string> {
    const result = await sandbox.runSandbox(command)
    if (result.exitCode === 0) {
        return result.stdout
    } else if (result.exitCode === 1) {
        return result.stderr
    }
    return "timeout"
}

export const tools: OpenAI.Responses.Tool[] = [
    {
        type: "function",
        name: "bash",
        description: "终端命令运行工具",
        parameters: {
            type: "object",
            properties: {command: {type: "string"}},
            required: ["command"]
        },
        strict: true
    }
]

const registry = new Map<string, ToolHandler>([
        ["bash", async (args: {command: string}) => {
            return await bash(args.command)
        }]
])

/* 工具执行器 */
export async function toolExecutor (functionCall: OpenAI.Responses.ResponseFunctionToolCall[]): Promise<OpenAI.Responses.ResponseInputItem.FunctionCallOutput[]> {
    const callResult: OpenAI.Responses.ResponseInputItem.FunctionCallOutput[] = []
    for (const call of functionCall) {
        // 获取工具函数
        const executor = registry.get(call.name)
        if (!executor) {
            throw new Error(`tool ${call.name} not found`)
        }
        /* 解析参数 */
        const args = JSON.parse(call.arguments)
        console.log(args)
        const result = await executor(args)
        callResult.push({
            "type": "function_call_output",  
            "call_id": call.call_id,
            "output": JSON.stringify(result)
        })
    }
    return callResult
}