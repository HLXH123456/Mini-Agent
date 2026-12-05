import { OpenAI } from "openai"
import { Sandbox, SandboxTask } from "./sandbox.ts"

type ToolHandler = (args: any) => Promise<unknown> | unknown

const sandbox = Sandbox.sandbox

/* 后台任务表：id -> 任务 + 已读游标，job_output 只返回「上次读取之后」的新输出 */
interface Job {
    id: string
    command: string
    task: SandboxTask
    out: number
    err: number
}

const jobs = new Map<string, Job>()
let seq = 0
const MAX_FINISHED = 20

function registerJob(command: string, task: SandboxTask): Job {
    const job: Job = { id: `job-${++seq}`, command, task, out: 0, err: 0 }
    jobs.set(job.id, job)
    /* 已结束的任务只保留最近若干条，避免长会话内存一直涨 */
    const finished = [...jobs.values()].filter((j) => j.task.done)
    for (const old of finished.slice(0, Math.max(0, finished.length - MAX_FINISHED))) {
        jobs.delete(old.id)
    }
    return job
}

/* stdout/stderr 都只追加，按长度切片即可拿到增量 */
function drain(job: Job): { stdout: string, stderr: string } {
    const result = job.task.result
    const stdout = result.stdout.slice(job.out)
    const stderr = result.stderr.slice(job.err)
    job.out = result.stdout.length
    job.err = result.stderr.length
    return { stdout, stderr }
}

function describe(job: Job, chunk: { stdout: string, stderr: string }): string {
    const result = job.task.result
    const status = job.task.done
        ? `已结束（exit=${result.exitCode}${result.timeOut ? "，超时" : ""}）`
        : `运行中（pid ${job.task.pid}）`
    const body = (chunk.stdout + chunk.stderr).trim()
    return `[${job.id}] ${status}\n命令: ${job.command}\n${body || "(无新输出)"}`
}

async function pwsh(command: string, background: boolean): Promise<string> {
    if (!background) {
        const result = await sandbox.runSandbox(command)
        if (result.exitCode === 0) return result.stdout
        if (result.timeOut) return `[超时]\n${result.stderr || result.stdout}`
        return result.stderr || `[退出码 ${result.exitCode}]`
    }
    const job = registerJob(command, await sandbox.spawnSandbox(command))

    const t0 = Date.now()
    while (!job.task.done && !job.task.result.stdout && !job.task.result.stderr && Date.now() - t0 < 1500) {
        await new Promise((r) => setTimeout(r, 50))
    }
    const log = (job.task.result.stdout + job.task.result.stderr).trim()
    if (job.task.done) return `命令已结束（exit=${job.task.result.exitCode}），没有留在后台\n${log || "(无输出)"}`
    return `已在后台启动 ${job.id}（pid ${job.task.pid}）\n用 job_output 读后续输出，用 job_kill 停止\n${log || "(暂无输出)"}`
}

/* 读取后台任务输出：已有新内容 / 任务结束 / 等到超时就返回 */
async function jobOutput(job_id: string, timeout_ms: number): Promise<string> {
    const job = jobs.get(job_id)
    if (!job) return `[错误] 没有任务 ${job_id}（只认识本次运行里后台启动过的 id，例如 job-1）`

    const deadline = Date.now() + Math.min(Math.max(timeout_ms, 0), 30_000)
    for (;;) {
        const chunk = drain(job)
        if (chunk.stdout || chunk.stderr || job.task.done || Date.now() >= deadline) {
            return describe(job, chunk)
        }
        await new Promise((r) => setTimeout(r, 100))
    }
}

/* 停止后台任务，并等到进程真的退出 */
async function jobKill(job_id: string): Promise<string> {
    const job = jobs.get(job_id)
    if (!job) return `[错误] 没有任务 ${job_id}`
    if (job.task.done) return `[${job.id}] 已经结束（exit=${job.task.result.exitCode}），无需停止`

    job.task.kill()
    const t0 = Date.now()
    while (!job.task.done && Date.now() - t0 < 3_000) {
        await new Promise((r) => setTimeout(r, 50))
    }
    if (!job.task.done) return `[${job.id}] 已发出停止信号，但 3 秒内未退出（pid ${job.task.pid}）`
    return `[${job.id}] 已停止（exit=${job.task.result.exitCode}）`
}

export const tools: OpenAI.Responses.Tool[] = [
    {
        type: "function",
        name: "pwsh",
        description: "终端命令运行工具",
        parameters: {
            type: "object",
            properties: {
                command: {type: "string"},
                background: {type: "boolean", description: "是否要在后台运行"}
            },
            required: ["command", "background"]
        },
        strict: true
    },
    {
        type: "function",
        name: "job_output",
        description: "读取后台任务的输出，只返回上次读取之后的新内容；任务已结束则带上退出码",
        parameters: {
            type: "object",
            properties: {
                job_id: {type: "string", description: "后台启动返回的任务 id，例如 job-1"},
                timeout_ms: {type: "number", description: "最多等待多少毫秒再返回，0 表示立即返回"}
            },
            required: ["job_id", "timeout_ms"],
            additionalProperties: false
        },
        strict: true
    },
    {
        type: "function",
        name: "job_kill",
        description: "停止一个后台任务（比如启动的 dev server）",
        parameters: {
            type: "object",
            properties: {
                job_id: {type: "string", description: "要停止的任务 id，例如 job-1"}
            },
            required: ["job_id"],
            additionalProperties: false
        },
        strict: true
    }
]

const registry = new Map<string, ToolHandler>([
        ["pwsh", async (args: {command: string, background: boolean}) => {
            return await pwsh(args.command, args.background)
        }],
        ["job_output", async (args: {job_id: string, timeout_ms: number}) => {
            return await jobOutput(args.job_id, args.timeout_ms)
        }],
        ["job_kill", async (args: {job_id: string}) => {
            return await jobKill(args.job_id)
        }]
])

/* 工具执行器 */
export async function toolExecutor (functionCall: OpenAI.Responses.ResponseFunctionToolCall[]): Promise<OpenAI.Responses.ResponseInputItem.FunctionCallOutput[]> {
    const callResult: OpenAI.Responses.ResponseInputItem.FunctionCallOutput[] = []
    for (const call of functionCall) {
        // 获取工具函数
        const executor = registry.get(call.name)
        /* 每个 call_id 都必须有 output，否则下一次请求会报 "No tool output found" */
        let result: unknown
        if (!executor) {
            result = `[工具不存在] ${call.name}`
        } else {
            try {
                /* 解析参数并执行 */
                const args = JSON.parse(call.arguments)
                console.log(args)
                result = await executor(args)
            } catch (err) {
                result = `[工具执行失败] ${err instanceof Error ? err.message : String(err)}`
            }
        }
        callResult.push({
            "type": "function_call_output",  
            "call_id": call.call_id,
            "output": JSON.stringify(result)
        })
    }
    return callResult
}
