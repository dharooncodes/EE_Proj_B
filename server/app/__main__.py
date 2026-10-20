# Author:      Wajid Ali Saleem Chaudhry
# Description: `python -m app` — runs the API locally with live reload,
#              reading settings from server/.env.

import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "app.main:build_app",
        factory=True,
        reload=True,
        env_file=".env",
        port=int(os.environ.get("PORT", "3000")),
    )
