import { describe, expect, it } from "bun:test"
import { IDBFactory } from "fake-indexeddb"
import {
  RETIRED_DATABASE_NAMES,
  deleteRetiredBrowserDatabases,
} from "../src/platform-web/storage-dexie/retired-databases"

function open(factory: IDBFactory, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1)
    request.onupgradeneeded = () =>
      request.result.createObjectStore("record", { keyPath: "id" })
    request.onsuccess = () => {
      request.result.close()
      resolve()
    }
    request.onerror = () => reject(request.error)
  })
}

async function names(factory: IDBFactory): Promise<string[]> {
  return (await factory.databases()).map((database) => database.name!).sort()
}

describe("deleteRetiredBrowserDatabases", () => {
  it("retires exactly the old conduit database", () => {
    expect(RETIRED_DATABASE_NAMES).toEqual(["conduit"])
  })

  it("deletes the old database and leaves the current ones", async () => {
    const factory = new IDBFactory()
    for (const name of ["conduit", "conduit-commerce", "conduit-local-key"])
      await open(factory, name)
    expect(await deleteRetiredBrowserDatabases(factory)).toEqual(["conduit"])
    expect(await names(factory)).toEqual([
      "conduit-commerce",
      "conduit-local-key",
    ])
  })

  it("does nothing when the old database is absent", async () => {
    const factory = new IDBFactory()
    await open(factory, "conduit-commerce")
    expect(await deleteRetiredBrowserDatabases(factory)).toEqual([])
    expect(await names(factory)).toEqual(["conduit-commerce"])
  })

  it("deletes by name when the browser cannot list databases", async () => {
    const factory = new IDBFactory()
    await open(factory, "conduit")
    await open(factory, "conduit-commerce")
    const unlisted = Object.create(factory, {
      databases: { value: undefined },
    }) as IDBFactory
    expect(await deleteRetiredBrowserDatabases(unlisted)).toEqual(["conduit"])
    expect(await names(factory)).toEqual(["conduit-commerce"])
  })

  it("returns nothing without IndexedDB", async () => {
    expect(await deleteRetiredBrowserDatabases(undefined)).toEqual([])
  })
})
