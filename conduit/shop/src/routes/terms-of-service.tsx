import { createFileRoute } from "@tanstack/react-router"
import { ProductTermsOfService } from "../components/ProductTermsOfService"

export const Route = createFileRoute("/terms-of-service")({
  component: ProductTermsOfService,
})
