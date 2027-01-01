# Capricorn Friend Invite Proxy (Cloudflare Worker)

Lets you share Capricorn with friends using per-friend invite codes and daily quotas without ever exposing your Groq, Fish Audio, or Brave API keys in the desktop `.exe`.

## 1. One-Time Cloudflare Setup (Free Tier)

From inside `proxy/`:

```powershell
# Log into Cloudflare (opens browser)
npx wrangler login

# Create the KV namespace for invite codes & daily counters
npx wrangler kv namespace create CAPRICORN_INVITES
```

Copy the `id` printed by Wrangler into `proxy/wrangler.toml` (`REPLACE_WITH_YOUR_KV_NAMESPACE_ID`).

## 2. Upload Your API Keys as Encrypted Worker Secrets

```powershell
# Required: your Groq key + a strong random admin password for managing invites
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put ADMIN_SECRET

# Optional: include if you want friends to use Capri's voice & Brave search too
npx wrangler secret put FISH_AUDIO_API_KEY
npx wrangler secret put BRAVE_API_KEY
```

## 3. Deploy

```powershell
npx wrangler deploy
```

Wrangler prints your worker URL, e.g.:
`https://capricorn-proxy.<your-subdomain>.workers.dev`

## 4. Create & Manage Friend Invite Codes

```powershell
$env:CAPRICORN_PROXY_URL = "https://capricorn-proxy.<your-subdomain>.workers.dev"
$env:CAPRICORN_ADMIN_SECRET = "<your-admin-secret>"

# Generate a code for a friend with custom daily limits and 14-day expiry
node manage-invites.mjs create "Hamza" --chat 50 --tts 30 --stt 25 --days 14

# Check usage across all friends
node manage-invites.mjs list

# Pause or permanently revoke a code anytime
node manage-invites.mjs disable CAPRI-XXXX-XXXX
node manage-invites.mjs revoke CAPRI-XXXX-XXXX
```

## 5. Build a Friend-Ready `.exe` (Optional Zero-URL Setup)

If you set `CAPRICORN_PROXY_URL` when running `npm run dist`, Capricorn bakes your proxy URL as its default so friends **only** have to paste their invite code—no URL or API keys required:

```powershell
$env:CAPRICORN_PROXY_URL = "https://capricorn-proxy.<your-subdomain>.workers.dev"
npm run dist
```

(Only the public Worker URL is baked into the build—never any API keys or secrets.)
