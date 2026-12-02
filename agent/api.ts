import OpenAI from "openai"
import config from "../config.json" with {type: 'json'}

const client = new OpenAI({
    baseURL: config.baseURL,
    apiKey: config.apiKey
})

export async function request (
    model: string, 
    input: string | OpenAI.Responses.ResponseInputItem[], 
    tools: OpenAI.Responses.Tool[]
): Promise<OpenAI.Responses.Response> {
    const response = await client.responses.create({
        model: model,
        input: input,
        tools: tools,
    })
    return response
}