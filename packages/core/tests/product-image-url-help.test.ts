/**
 * Known issues batch 3: the product form only said an image URL must start
 * with https:// once a wrong one was typed. The requirement is now the
 * field's help text from the start, with no error before anything is typed.
 *
 * The seller app's image field is rendered on the server (no DOM in bun
 * test), with no media server, as a new product shows it.
 */
import { describe, expect, it } from "bun:test"
import { createElement } from "react"
import { renderToString } from "react-dom/server"
import { ProductImageUrlCollectionField } from "../../ui/src/components/ProductImageUrlCollectionField"

const HELP = "Use a public image link that starts with https://."

function renderField(url: string): string {
  return renderToString(
    createElement(ProductImageUrlCollectionField, {
      id: "product-image",
      images: [{ url }],
      onChange: () => {},
      previewTitle: "Mug",
    })
  )
}

describe("the product image URL field", () => {
  it("says the link must start with https:// before anything is typed, with no error", () => {
    const html = renderField("")
    expect(html).toContain(HELP)
    expect(html).toContain('aria-describedby="product-image-url-help"')
    expect(html).not.toContain('role="alert"')
  })

  it("a link that is not https still shows the error, next to the help", () => {
    const html = renderField("http://images.shop.test/mug.jpg")
    expect(html).toContain(HELP)
    expect(html).toContain("Image URL must start with https://")
    expect(html).toContain(
      'aria-describedby="product-image-url-help product-image-0-error"'
    )
  })
})
