import { describe, expect, test } from "bun:test"
import { normalizePiError } from "@/lib/pi/client"
import { isFormAlreadySettledError, isFormRequestNotFoundError } from "./form-request-error"

describe("isFormRequestNotFoundError", () => {
  test("matches a 404 from form.reply, including a status-only error", () => {
    expect(isFormRequestNotFoundError(Object.assign(new Error("form.reply failed (404): FormNotFoundError"), { status: 404 }))).toBe(true)
    expect(isFormRequestNotFoundError({ status: 404 })).toBe(true)
    expect(isFormRequestNotFoundError("Form request not found")).toBe(true)
  })

  test("does not match a real submit failure", () => {
    expect(isFormRequestNotFoundError(new Error("Form reply failed"))).toBe(false)
    expect(isFormRequestNotFoundError(Object.assign(new Error("unavailable"), { status: 500 }))).toBe(false)
    expect(isFormRequestNotFoundError(null)).toBe(false)
  })
})

describe("isFormAlreadySettledError", () => {
  // The bodies the host 2.3.0 returns with HTTP 409 (protocol/src/errors.ts), as the client turns them into errors.
  test("matches the already-settled tag and no other 409", () => {
    const settled = normalizePiError("session.form.cancel", { _tag: "FormAlreadySettledError", id: "frm_1", message: "Form already settled: frm_1" })
    expect(settled.status).toBe(409)
    expect(isFormAlreadySettledError(settled)).toBe(true)
    expect(isFormAlreadySettledError(normalizePiError("session.form.cancel", { _tag: "SessionBusyError", message: "busy" }))).toBe(false)
    expect(isFormAlreadySettledError(Object.assign(new Error("conflict"), { status: 409 }))).toBe(false)
  })
})
