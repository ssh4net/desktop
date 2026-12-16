// eslint-disable-next-line no-restricted-syntax
export default function assert(
  condition: unknown,
  message?: string
): asserts condition {
  if (!condition) {
    throw new Error(message ?? 'Assertion failed')
  }
}

export function ok(condition: unknown, message?: string): asserts condition {
  assert(condition, message)
}

export function strictEqual<T>(
  actual: unknown,
  expected: T,
  message?: string
): asserts actual is T {
  if (actual !== expected) {
    throw new Error(
      message ?? `Expected ${String(actual)} === ${String(expected)}`
    )
  }
}
