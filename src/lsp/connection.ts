interface Message {
  jsonrpc: '2.0'
  id?: number | string
  method?: string
  params?: unknown
  result?: unknown
  error?: { code: number; message: string }
}

const METHOD_NOT_FOUND = -32601

/** A running language server: requests, notifications and the few questions it may ask back. */
export class LspConnection {
  private seq = 0
  private waiting = new Map<number, { resolve: (result: unknown) => void; reject: (err: Error) => void }>()
  private closed = false

  private constructor(
    private readonly id: string,
    private readonly onNotification: (method: string, params: any) => void,
    private readonly onClose: () => void
  ) {}

  static async start(command: string[], cwd: string, onNotification: (method: string, params: any) => void, onClose: () => void) {
    const connection = new LspConnection(crypto.randomUUID(), onNotification, onClose)
    const [program, ...args] = command
    const res = await window.codegravity.lspStart(connection.id, program, args, cwd, raw => connection.receive(raw))
    if (!res.success) throw new Error(res.error)
    return { connection, processId: res.processId! }
  }

  request<T>(method: string, params: unknown): Promise<T> {
    if (this.closed) return Promise.reject(new Error('closed'))
    const id = ++this.seq
    this.send({ jsonrpc: '2.0', id, method, params })
    return new Promise<T>((resolve, reject) => this.waiting.set(id, { resolve: resolve as (r: unknown) => void, reject }))
  }

  notify(method: string, params: unknown) {
    if (!this.closed) this.send({ jsonrpc: '2.0', method, params })
  }

  stop() {
    if (this.closed) return
    this.close()
    void window.codegravity.lspStop(this.id)
  }

  private send(message: Message) {
    void window.codegravity.lspSend(this.id, JSON.stringify(message))
  }

  private close() {
    this.closed = true
    for (const { reject } of this.waiting.values()) reject(new Error('closed'))
    this.waiting.clear()
  }

  private receive(raw: string) {
    if (this.closed) return
    if (!raw) { this.close(); this.onClose(); return }
    const message = JSON.parse(raw) as Message
    if (message.method && message.id !== undefined) this.answer(message)
    else if (message.method) this.onNotification(message.method, message.params)
    else {
      const waiting = this.waiting.get(message.id as number)
      this.waiting.delete(message.id as number)
      if (message.error) waiting?.reject(new Error(message.error.message))
      else waiting?.resolve(message.result)
    }
  }

  /** Servers ask for their settings (none here: they use their defaults) and for leave to show progress. */
  private answer({ id, method, params }: Message) {
    const reply = (rest: Partial<Message>) => this.send({ jsonrpc: '2.0', id, ...rest })
    if (method === 'workspace/configuration') reply({ result: (params as { items: unknown[] }).items.map(() => null) })
    else if (/^(client\/(un)?registerCapability|window\/workDoneProgress\/create|workspace\/\w+\/refresh)$/.test(method!)) reply({ result: null })
    else reply({ error: { code: METHOD_NOT_FOUND, message: method! } })
  }
}
