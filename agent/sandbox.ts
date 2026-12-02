import { policy, run } from "@microsoft/mxc-sdk/v1"
import path from 'node:path'
import { fileURLToPath } from "node:url"

/* 沙箱内运行结果 */
interface SandboxResult {
    stdout: string
    stderr: string
    exitCode: number
    timeOut: boolean
}

/* Agent运行隔离沙箱 */
export class Sandbox {
    workspace: string
    tools: any

    public constructor() {
        this.workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") + "/workspace",
        this.tools = policy.filesystem.getAvailableToolsPolicy(process.env)
    }

    async runSandbox(command: string): Promise<SandboxResult> {
        const finalConmand = "pwsh -NoProfile -Command " + command
        const result = await run({
            command: finalConmand,
            filesystem: {
                readonlyPaths: [
                    ...this.tools.readonlyPaths,
                    path.parse(process.cwd()).root
                ],
                readwritePaths: [this.workspace]
            },
            network: {egress: {default: "deny"}},
            ui: {disable: false},
            timeoutMs: 30_000
        })
        return {
            stdout: result.stdout,
            stderr: result.stderr,
            exitCode: result.exitCode,
            timeOut: result.timedOut
        }
    }

    
    public static get sandbox() : Sandbox {
        return new Sandbox()
    }
    
} 