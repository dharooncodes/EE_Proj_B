// Author:      Wajid Ali Saleem Chaudhry
// Description: Entry point — reads config, connects to Postgres,
//              creates the app and starts listening on PORT. The only
//              file that opens a network port.

import { createApp } from "./app.js"
import { createTokenVerifier } from "./auth/verifyToken.js"
import { loadConfig } from "./config.js"
import { createPool } from "./db/pool.js"

// --- Startup ---

const config = loadConfig()
const pool = createPool(config.databaseUrl)
const verifyToken = createTokenVerifier(config.auth)
const app = createApp({ pool, verifyToken })

app.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`)
})
