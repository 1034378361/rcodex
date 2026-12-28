import assert from "node:assert/strict"
import test from "node:test"

import { formatSubscriptionExpiry } from "../src/lib/subscription-expiry.ts"

const NOW = new Date(2026, 11, 27, 12, 0, 0) // 2026-12-27 local

test("formatSubscriptionExpiry 缺失或非法时间返回 null", () => {
  assert.equal(formatSubscriptionExpiry(undefined, { now: NOW }), null)
  assert.equal(formatSubscriptionExpiry("", { now: NOW }), null)
  assert.equal(formatSubscriptionExpiry("   ", { now: NOW }), null)
  assert.equal(formatSubscriptionExpiry("not-a-date", { now: NOW }), null)
})

test("formatSubscriptionExpiry 常规（>7天）中英文与 valueOnly", () => {
  const future = new Date(2027, 0, 20, 12, 0, 0).toISOString()
  const zh = formatSubscriptionExpiry(future, { now: NOW })
  assert.equal(zh?.tone, "normal")
  assert.equal(zh?.label, "会员到期 2027-01-20")
  assert.equal(zh?.date, "2027-01-20")

  const en = formatSubscriptionExpiry(future, { isEnglish: true, now: NOW })
  assert.equal(en?.label, "Expires 2027-01-20")

  const val = formatSubscriptionExpiry(future, { valueOnly: true, now: NOW })
  assert.equal(val?.label, "2027-01-20")
})

test("formatSubscriptionExpiry 临期（≤7天）与今日到期", () => {
  const fiveDays = new Date(2027, 0, 1, 10, 0, 0).toISOString()
  const zh = formatSubscriptionExpiry(fiveDays, { now: NOW })
  assert.equal(zh?.tone, "expiring")
  assert.equal(zh?.daysRemaining, 5)
  assert.equal(zh?.label, "到期 2027-01-01 · 剩 5 天")

  const en = formatSubscriptionExpiry(fiveDays, { isEnglish: true, now: NOW })
  assert.equal(en?.label, "Expires 2027-01-01 · 5d left")

  const today = new Date(2026, 11, 27, 23, 30, 0).toISOString()
  assert.equal(formatSubscriptionExpiry(today, { now: NOW })?.label, "今日到期")
  assert.equal(
    formatSubscriptionExpiry(today, { isEnglish: true, now: NOW })?.label,
    "Expires today",
  )
})

test("formatSubscriptionExpiry 已过期", () => {
  const past = new Date(2026, 11, 20, 10, 0, 0).toISOString()
  const zh = formatSubscriptionExpiry(past, { now: NOW })
  assert.equal(zh?.tone, "expired")
  assert.equal(zh?.label, "会员已过期 2026-12-20")

  const en = formatSubscriptionExpiry(past, { isEnglish: true, now: NOW })
  assert.equal(en?.label, "Expired 2026-12-20")
})
