import assert from "node:assert/strict"
import test from "node:test"
import { connectionRoute, type DirectoryServer } from "../src/pages/dashboard/components/dashboard-data"

function server(id: string, jump?: string): DirectoryServer {
  return {
    id, name: id, host: id, port: 22, username: "user", connected: false,
    favorite: false, countryCode: "", region: "", jump_server_id: jump,
  }
}

test("a direct target has no intermediate hosts even when another server uses a jump", () => {
  const target = server("target")
  const hosts = new Map([
    ["target", target],
    ["other", server("other", "hk")],
    ["hk", server("hk")],
  ])
  assert.deepEqual(connectionRoute(target, hosts), [target])
})

test("only configured SSH jumps appear in connection order", () => {
  const first = server("first")
  const second = server("second", first.id)
  const target = server("target", second.id)
  const hosts = new Map([[first.id, first], [second.id, second], [target.id, target]])
  assert.deepEqual(connectionRoute(target, hosts), [first, second, target])
})

test("missing and cyclic jumps leave a gap before the known route", () => {
  const target = server("target", "jump")
  const hosts = new Map([[target.id, target]])
  assert.deepEqual(connectionRoute(target, hosts), [null, target])
  const jump = server("jump", target.id)
  hosts.set(jump.id, jump)
  assert.deepEqual(connectionRoute(target, hosts), [null, jump, target])
})
