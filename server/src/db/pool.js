// Author:      Wajid Ali Saleem Chaudhry
// Description: Postgres connection pool and a transaction helper.
//              Every query in src/db uses $1-style parameters (S14).

import pg from "pg"

// Pool connecting as the least-privilege api_server role (S18)
export function createPool(connectionString, log = console.error) {
  const pool = new pg.Pool({ connectionString, max: 10 })
  // An idle connection dropped by the server must not crash the API;
  // the pool replaces it on the next query
  pool.on("error", (error) => log("Idle database client error:", error))
  return pool
}

// Run fn(client) in one transaction: commit on success, roll back on
// any error. Row locks taken inside are held until it ends.
export async function withTransaction(pool, fn) {
  const client = await pool.connect()
  try {
    await client.query("begin")
    const result = await fn(client)
    await client.query("commit")
    return result
  } catch (error) {
    await client.query("rollback")
    throw error
  } finally {
    client.release()
  }
}
