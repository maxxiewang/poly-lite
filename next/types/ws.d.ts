declare module 'ws' {
  type RawData = Buffer | ArrayBuffer | Buffer[]

  export default class WebSocket {
    constructor(address: string)
    send(data: string): void
    close(): void
    on(event: 'open', listener: () => void): this
    on(event: 'message', listener: (data: RawData) => void): this
    on(event: 'error', listener: (error: Error) => void): this
    on(event: 'close', listener: (code: number, reason: Buffer) => void): this
  }
}
