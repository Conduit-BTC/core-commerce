import { describe, expect, it } from "bun:test"
import { getMediaFallbackLinksFor } from "../../ui/src/brand"

// Devin's review of #94: the upload disclosure names the brand's media
// provider (its terms and privacy policy) only when uploads go to that
// provider's server.
const links = {
  name: "nostr.build",
  homeUrl: "https://nostr.build/",
  serviceUrl: "https://blossom.nostr.build/",
  plansUrl: null,
  termsUrl: "https://nostr.build/tos/",
  privacyUrl: "https://nostr.build/privacy/",
}

describe("the media provider named in the upload form", () => {
  it("is named when uploads go to its server", () => {
    expect(getMediaFallbackLinksFor(links, "https://blossom.nostr.build")).toBe(
      links
    )
  })

  it("is not named when the operator set another Blossom server", () => {
    expect(
      getMediaFallbackLinksFor(links, "https://blossom.example.com")
    ).toBeNull()
  })

  it("is not named without a fallback server or links", () => {
    expect(getMediaFallbackLinksFor(links, null)).toBeNull()
    expect(
      getMediaFallbackLinksFor(null, "https://blossom.nostr.build")
    ).toBeNull()
  })
})
