const CODE = /^[A-Z][A-Z0-9_]{0,39}$/;

/**
 * An error as a code that may leave the server: `ECONNREFUSED`, `TimeoutError`. Never its message,
 * which can hold an address or a path. `fetch` keeps the network's own code in `cause`.
 */
export function errorCode(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const { cause } = error;
  const code = cause instanceof Error && "code" in cause ? cause.code : null;
  return typeof code === "string" && CODE.test(code) ? code : error.name;
}
