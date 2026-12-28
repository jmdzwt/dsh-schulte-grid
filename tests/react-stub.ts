// Minimal React stand-in for unit tests; production uses the host's React.
export function createElement(...args: unknown[]): unknown {
  return { args };
}

export function useRef<T>(initial: T): { current: T } {
  return { current: initial };
}

export function useEffect(): void {
  // Effects are covered through mountSchulteGrid tests.
}
