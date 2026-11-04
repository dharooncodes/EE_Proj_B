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
        # Don't advertise the server software (S16)
        server_header=False,
        # Client IPs for rate limits come from X-Forwarded-For only when
        # it is set by a trusted proxy (the Vite dev proxy locally)
        proxy_headers=True,
        forwarded_allow_ips=os.environ.get("FORWARDED_ALLOW_IPS", "127.0.0.1"),
    )
