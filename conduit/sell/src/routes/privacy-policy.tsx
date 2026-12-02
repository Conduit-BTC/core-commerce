import { createFileRoute } from "@tanstack/react-router"
import { ProductPrivacyPolicy } from "../components/ProductPrivacyPolicy"

export const Route = createFileRoute("/privacy-policy")({
  component: ProductPrivacyPolicy,
})
