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

createRoot(rootElement).render(
  <React.StrictMode>
    <ResourceBoundary listenForResourceErrors>
      <React.Suspense fallback={<AppLoadingScreen />}>
        <WebEntry />
      </React.Suspense>
    </ResourceBoundary>
  </React.StrictMode>,
)
