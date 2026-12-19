import React from "react"
import { createRoot } from "react-dom/client"
import { ResourceBoundary } from "@easyssh/app/components/resource-boundary"
import { AppLoadingScreen } from "@easyssh/app/components/app-loading"
import "@easyssh/app/i18n"
import "@easyssh/app/styles/vendor-styles"
import "./styles/app.css"
import WebEntry from "./web-entry"

const rootElement = document.getElementById("root")

if (!rootElement) {
  throw new Error("Root element #root was not found")
}

// Neither the owner router nor its transport is imported by the isolated specimen.
// Production builds cannot select the preview based on a URL or query parameter.
const Entry = import.meta.env.DEV && window.location.pathname === "/_preview/console"
  ? React.lazy(() => import("@easyssh/app/pages/dashboard/console-preview"))
  : import.meta.env.DEV && window.location.pathname === "/_preview/workspace"
    ? React.lazy(() => import("@easyssh/app/pages/dashboard/workspace-preview"))
    : WebEntry

createRoot(rootElement).render(
  <React.StrictMode>
    <ResourceBoundary listenForResourceErrors>
      <React.Suspense fallback={<AppLoadingScreen />}>
        <Entry />
      </React.Suspense>
    </ResourceBoundary>
  </React.StrictMode>,
)
