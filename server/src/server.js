// Author:      Wajid Ali Saleem Chaudhry
// Description: Entry point — creates the app and starts listening on
//              PORT. The only file that opens a network port.

import { createApp } from "./app.js"

// --- Startup ---

const port = Number(process.env.PORT ?? 3000)
const app = createApp()

app.listen(port, () => {
  console.log(`API listening on http://localhost:${port}`)
})
