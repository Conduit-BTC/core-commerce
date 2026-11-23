import { expect, test } from "bun:test"
import { classifyImport, layerOf } from "../scripts/ci/boundaries"

test("files outside the layered folders are not checked themselves", () => {
  expect(layerOf("hooks/useWallets.ts")).toBeUndefined()
  expect(layerOf("config.ts")).toBeUndefined()
  expect(classifyImport("hooks/useWallets.ts", "db/index.ts")).toBeUndefined()
})

test("protocol may import only protocol", () => {
  expect(
    classifyImport("protocol/catalog/a.ts", "protocol/kernel/kinds.ts")
  ).toBeUndefined()
  for (const target of [
    "config.ts",
    "db/index.ts",
    "hooks/useWallets.ts",
    "engine/ports/signer.ts",
    "platform-web/relay/relay-reader.ts",
  ])
    expect(classifyImport("protocol/catalog/a.ts", target)).toBe(
      "protocol-imports-outside-protocol"
    )
})

test("engine may import protocol and engine, but shop and merchant stay apart", () => {
  expect(
    classifyImport("engine/shop/a.ts", "protocol/kernel/kinds.ts")
  ).toBeUndefined()
  expect(
    classifyImport("engine/shop/a.ts", "engine/messaging/b.ts")
  ).toBeUndefined()
  expect(classifyImport("engine/shop/a.ts", "engine/merchant/b.ts")).toBe(
    "engine-shop-merchant"
  )
  expect(classifyImport("engine/merchant/a.ts", "engine/shop/b.ts")).toBe(
    "engine-shop-merchant"
  )
  expect(classifyImport("engine/runtime/a.ts", "platform-web/relay/b.ts")).toBe(
    "engine-imports-outside-protocol"
  )
  expect(classifyImport("engine/runtime/a.ts", "hooks/useWallets.ts")).toBe(
    "engine-imports-outside-protocol"
  )
})

test("implementations see protocol and the engine ports only", () => {
  for (const [from, rule] of [
    ["platform-web/relay/a.ts", "platform-web-imports-above"],
    ["wallets/nwc/a.ts", "wallets-imports-above"],
  ] as const) {
    expect(classifyImport(from, "protocol/kernel/kinds.ts")).toBeUndefined()
    expect(classifyImport(from, "engine/ports/signer.ts")).toBeUndefined()
    expect(classifyImport(from, "engine/runtime/outbox.ts")).toBe(rule)
    expect(classifyImport(from, "react/useProfile.ts")).toBe(rule)
    expect(classifyImport(from, "config.ts")).toBe(rule)
  }
  expect(
    classifyImport("platform-web/relay/a.ts", "platform-web/signers/b.ts")
  ).toBeUndefined()
  expect(classifyImport("wallets/nwc/a.ts", "platform-web/relay/b.ts")).toBe(
    "wallets-imports-above"
  )
})

test("react sits above sdk, engine and protocol", () => {
  for (const target of [
    "sdk/index.ts",
    "engine/shop/a.ts",
    "protocol/kernel/kinds.ts",
    "react/useProfile.ts",
  ])
    expect(classifyImport("react/a.ts", target)).toBeUndefined()
  for (const target of [
    "platform-web/relay/a.ts",
    "wallets/nwc/a.ts",
    "db/index.ts",
  ])
    expect(classifyImport("react/a.ts", target)).toBe("react-imports-below-sdk")
  expect(classifyImport("sdk/index.ts", "react/a.ts")).toBe("sdk-imports-above")
  expect(
    classifyImport("sdk/index.ts", "platform-web/relay/a.ts")
  ).toBeUndefined()
})
