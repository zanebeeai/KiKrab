export type Role = "system" | "user" | "assistant"

export type ChatMessage = {
  role: Role
  content: string
}

export type ChatResult = {
  content: string
  raw?: unknown
}

export type Provider = {
  type: string
  chat: (messages: ChatMessage[], opts?: { signal?: AbortSignal }) => Promise<ChatResult>
}
