import { policy, run, spawn, type ContainerRequest, type MxcProcess } from "@microsoft/mxc-sdk/v1"
import { StringDecoder } from "node:string_decoder"
import path from 'node:path'
import { fileURLToPath } from "node:url"

/* 沙箱内运行结果 */
interface SandboxResult {
    stdout: string
    stderr: string
    exitCode: number | null
    timeOut: boolean
}

/* 后台任务：result 随进程输出实时更新 */
export class SandboxTask {
    readonly result: SandboxResult = { stdout: "", stderr: "", exitCode: null, timeOut: false }
    private readonly proc: MxcProcess

    constructor(proc: MxcProcess) {
        this.proc = proc
        /* 一个中文字符可能被切成两个 chunk，用 StringDecoder 拼回完整字符 */
        const outDec = new StringDecoder("utf8")
        const errDec = new StringDecoder("utf8")
        proc.standardOutput?.on("data", (c: Buffer) => { this.result.stdout += outDec.write(c) })
        proc.standardError?.on("data", (c: Buffer) => { this.result.stderr += errDec.write(c) })
        proc.wait()
            .then((r) => {
                this.result.stdout += outDec.end()
                this.result.stderr += errDec.end()
                this.result.exitCode = r.exitCode
                this.result.timeOut = r.timedOut
            })
            .catch(() => { this.result.exitCode = -1 })
    }

    get pid() { return this.proc.id }
    get done() { return this.result.exitCode !== null }
    kill() { this.proc.kill() }
}

/* Agent运行隔离沙箱 */
export class Sandbox {
    workspace: string
    tools: any

    public constructor() {
        this.workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") + "/workspace",
        this.tools = policy.filesystem.getAvailableToolsPolicy(process.env)
    }

    private buildSandboxRequest(command: string): ContainerRequest {
        const encodedCommand = Buffer.from(command, "utf16le").toString("base64")
        return {
            command: `pwsh -NoProfile -EncodedCommand ${encodedCommand}`,
            filesystem: {
                readonlyPaths: [
                    ...this.tools.readonlyPaths,
                    path.parse(process.cwd()).root
                ],
                readwritePaths: [this.workspace]
            },
            workingDirectory: this.workspace,
            network: {
                egress: {
                    default: "deny",
                    allow: [
                        { "to": [{ "cidr": "127.0.0.1/32" }] }
                    ]
                },
                ingress: {
                    default: "deny",
                    hostLoopback: "allow"
                }
            },
            ui: {disable: false},
        }
    }

    async runSandbox(command: string): Promise<SandboxResult> {
        const result = await run({
            ...this.buildSandboxRequest(command),
            timeoutMs: 30_000
        })
        return {
            stdout: result.stdout,
            stderr: result.stderr,
            exitCode: result.exitCode,
            timeOut: result.timedOut
        }
    }

    async spawnSandbox(command: string): Promise<SandboxTask> {
        return new SandboxTask(await spawn(this.buildSandboxRequest(command)))
    }
    
    public static get sandbox() : Sandbox {
        return new Sandbox()
    }
    
} 