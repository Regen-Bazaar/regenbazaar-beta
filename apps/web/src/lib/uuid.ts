// One strict id check for every route that puts an id from the URL into a uuid column: Postgres answers an id
// that is not a uuid with an error (HTTP 500), so a malformed id must be turned away before the query ("not found").
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}
