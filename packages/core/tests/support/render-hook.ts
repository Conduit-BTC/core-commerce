/**
 * Renders a hook with react-dom inside bun test, where there is no DOM, so
 * its effects and state updates run as they do in the browser (`act` flushes
 * them). The test component renders nothing: react-dom then needs only an
 * element to hold the root and the few window fields it reads on each
 * commit, which `installHookWindow` adds beside any the test already set.
 */
import { act, createElement, type ReactElement } from "react"
import { createRoot } from "react-dom/client"

const noop = () => {}

/** Adds what react-dom reads to `window`; returns a restore for afterAll. */
export function installHookWindow(): () => void {
  const scope = globalThis as unknown as {
    window?: Record<string, unknown>
    IS_REACT_ACT_ENVIRONMENT?: boolean
  }
  const hadWindow = "window" in globalThis
  const previous = scope.window
  const document = {
    nodeType: 9,
    activeElement: null,
    addEventListener: noop,
    removeEventListener: noop,
  }
  scope.window = {
    ...previous,
    event: undefined,
    document,
    HTMLIFrameElement: class {},
  }
  scope.IS_REACT_ACT_ENVIRONMENT = true
  return () => {
    if (hadWindow) scope.window = previous
    else delete scope.window
    delete scope.IS_REACT_ACT_ENVIRONMENT
  }
}

export type RenderedHook<P, R> = {
  /** What the hook returned on its latest render. */
  readonly result: R
  /** What it returned on every render, oldest first. */
  readonly history: readonly R[]
  rerender(props: NoInfer<P>): Promise<void>
  /** Runs `work` (timers, promises) inside act, then flushes the renders. */
  run(work: () => Promise<unknown>): Promise<void>
  unmount(): Promise<void>
}

/** `wrap` puts the test component inside providers (a query client). */
export async function renderHook<P, R>(
  hook: (props: P) => R,
  props: NoInfer<P>,
  wrap: (probe: ReactElement) => ReactElement = (probe) => probe
): Promise<RenderedHook<P, R>> {
  const history: R[] = []
  function Probe(probeProps: { props: P }) {
    history.push(hook(probeProps.props))
    return null
  }
  const container = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    ownerDocument: (
      globalThis as unknown as { window?: { document?: unknown } }
    ).window?.document,
    textContent: "",
    addEventListener: noop,
    removeEventListener: noop,
  }
  const root = createRoot(container as unknown as Element)
  const render = (next: P) =>
    act(async () => root.render(wrap(createElement(Probe, { props: next }))))
  await render(props)
  return {
    get result() {
      return history[history.length - 1]!
    },
    history,
    rerender: render,
    run: (work) =>
      act(async () => {
        await work()
      }),
    unmount: () => act(async () => root.unmount()),
  }
}
