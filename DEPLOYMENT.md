# Deployment

GitHub Pages hosts the frontend. The WhatsApp backend must stay on Railway
because it maintains a live WhatsApp connection and stores linked-device
credentials on disk.

1. In GitHub repository **Settings → Pages**, select **GitHub Actions** as the
   build and deployment source.
2. In **Settings → Secrets and variables → Actions → Variables**, add
   `VITE_API_BASE_URL` with the Railway service's public URL, without a trailing
   slash (for example, `https://your-service.up.railway.app`).
3. Ensure the Railway service has a persistent volume mounted at `/data`.
   Set `CORS_ORIGINS` to `https://ayomikuntemidayo756-web.github.io` if that
   variable is already configured on the service. This origin is allowed by
   default otherwise.
4. Push to `main` or manually run **Deploy GitHub Pages** from the Actions tab.
   The site URL is `https://ayomikuntemidayo756-web.github.io/X-Corp-AI-/`.

The Railway service can continue serving its own frontend; GitHub Pages is an
additional static frontend using the same Railway API. For Railway-hosted
frontend requests, `VITE_API_BASE_URL` can be left unset so `/api` uses the
same origin. Set `GEMINI_API_KEY` on Railway if AI replies are needed.
