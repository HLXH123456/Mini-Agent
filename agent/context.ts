import { OpenAI } from "openai"

export class Context {

    messages: OpenAI.Responses.ResponseInputItem[]

    constructor() {
        this.messages = []
    }
}

export const context = new Context()