# Railway deployment

Railway serves both the web app and its WhatsApp backend from one persistent
Node service. Keep the service running continuously and attach a persistent
volume mounted at `/data` so linked-device credentials and media survive
deployments and restarts.

When the WhatsApp socket connects, it marks the account available/online.
WhatsApp may still show a last-active time during a service restart, network
outage, or WhatsApp-side disconnect.

The Railway service uses `Dockerfile` and `railway.json`. Its restart policy is
`ALWAYS` so Railway retries after a process exit. A deployment or an upstream
Railway/WhatsApp outage can still briefly interrupt the connection; the saved
session lets the service reconnect after startup. Set `GEMINI_API_KEY` on
Railway if AI replies are needed.
