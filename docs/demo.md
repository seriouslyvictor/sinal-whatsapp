# The demo

`NEXT_PUBLIC_DEMO=1` builds Sinal as a demo. The screens are the real ones. In place of the API, `lib/demo` answers every `/api` request inside the visitor's browser, using the app's own rules for templates, lists and sends.

- **Nothing is sent.** Messages advance on a clock in the browser, one every 2.5 seconds.
- **No AI is called.** The assistant's answers are written in `lib/demo/assistant.ts` and picked by words in the request. The chat says so.
- **No data leaves the browser.** What a visitor types or attaches stays in the tab's session storage and ends with the tab.
- **The server has nothing to protect.** There is no login, and the server answers 404 to every `/api` request.

## Host it

Any host that runs Next.js works. On Vercel, import the repository and set these before building:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_DEMO` | `1` |
| `NEXT_PUBLIC_BASE_PATH` | The path it is served under, such as `/sinal`. Leave it out at the root of a domain. |
| `AUTH_URL` | The site's address, such as `https://example.com`. Used for the link preview image. |

Set no keys and no database: the demo reads none.

To serve it under a path of another Vercel site, add rewrites to that site:

```json
{
  "rewrites": [
    { "source": "/sinal", "destination": "https://YOUR-DEMO.vercel.app/sinal" },
    { "source": "/sinal/:path*", "destination": "https://YOUR-DEMO.vercel.app/sinal/:path*" }
  ]
}
```

Pages on the same domain can show the demo in a frame. Other sites cannot.

## Test it

`pnpm run test:e2e:demo` builds the demo under `/sinal` and walks through it in a browser. It fails if any page asks a server for data. Set `DEMO_URL=https://example.com` to test a published demo instead. Set `PLAYWRIGHT_CHANNEL=chrome` to use the installed Chrome.
