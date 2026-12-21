import { RouterProvider } from "react-router-dom"
import { installPlatformTransport } from "@easyssh/app/contracts/platform-transport"
import { accessTransport, isSharePage } from "./platform/access-session"
import { browserTransport } from "./platform/http-transport"
import { createAppRouter } from "./router"

// This module is evaluated once, outside React and before any route loader.
installPlatformTransport(isSharePage() ? accessTransport : browserTransport)
const router = createAppRouter()

export default function WebEntry() {
  return <RouterProvider router={router} />
}
