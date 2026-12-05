// Discovery can span many network requests. Publish liveness independently of its completion.
export function startStopHeartbeat(write: () => void) {
  write()
  const timer = setInterval(write, 10_000)
  return () => clearInterval(timer)
}
