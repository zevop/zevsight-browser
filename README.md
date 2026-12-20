# @zevsight/browser

Errors, crashes and logs from the browser to [ZevSight](https://zevsight.com). Errors are grouped into issues on each service's **Errors** tab, with the stack, the release, the user, and what happened just before.

About 4.5 kB gzipped. No dependencies. It never throws into your app.

```sh
npm install @zevsight/browser
```

## Set up

Create a **client key** in ZevSight: open the project, then **Create → Client key (browser, app)**, and add your site's origins. A client key is public: it ships in your page, and can only send logs and errors to that one project from those origins.

```ts
import { init } from '@zevsight/browser';

init({
  key: 'zsc_…',
  service: 'web',                      // the service in ZevSight
  environment: 'production',
  release: import.meta.env.VITE_GIT_SHA, // ties each error to its deploy
});
```

Call `init` as early as you can, before your app renders. From then on, uncaught errors and unhandled promise rejections are sent as crashes.

## Report and log

```ts
import { captureException, captureMessage, logger, setUser, setTag } from '@zevsight/browser';

try {
  await pay(cart);
} catch (err) {
  captureException(err, { attrs: { step: 'pay' } }); // handled: not a crash
  showRetry();
}

captureMessage('Checkout stuck on the payment step');

setUser({ id: user.id });   // errors and logs carry user.id; setUser(null) on sign-out
setTag('plan', 'pro');      // an attribute on every event: attrs.plan:pro

logger.warn('Slow checkout', { ms: '5200' }); // a log line, next to your server's
```

Every event carries `session.id`, so an issue's **Logs of this session** shows the browser's lines and your own logs from the same session.

## React

```tsx
import { ErrorBoundary, useZevSightRoute, zevSightRootOptions } from '@zevsight/browser/react';

// React 19: errors no boundary catches.
createRoot(document.getElementById('root')!, zevSightRootOptions()).render(<App />);

function App() {
  return (
    <ErrorBoundary fallback={({ reset }) => <button onClick={reset}>Try again</button>}>
      <Routes />
    </ErrorBoundary>
  );
}

// The route on screen, on every error and log (React Router shown).
function Layout() {
  useZevSightRoute(useMatches().at(-1)?.id);
  return <Outlet />;
}
```

`ErrorBoundary` reports what it catches as a crash with the component stack.

## Breadcrumbs

The last 50 of these go with each error:

| Kind | What is kept |
|---|---|
| `navigation` | From and to path |
| `ui.click` | The element, like `button#pay.primary` (never its text) |
| `http` | `fetch` and XHR: method, URL without its query, status, time (never bodies or headers) |
| `console` | `console.*` messages, cut to 300 characters, without credentials, emails or request payloads |

Add your own with `addBreadcrumb({ category: 'cart', message: 'Coupon applied' })`.

## Options

| Option | Default | |
|---|---|---|
| `key` | | The client key, `zsc_…` |
| `service` | | The service name in ZevSight |
| `environment` | `production` | |
| `release`, `dist` | | The version running (a git sha or version) |
| `sampleRate` | `1` | Share of errors sent |
| `beforeSend(event)` | | Change an event, or return `null` to drop it (scrub data here) |
| `beforeBreadcrumb(breadcrumb)` | | Change a breadcrumb, or return `null` to drop it |
| `ignoreErrors` | | Strings or regexes; matching errors are not sent |
| `inApp(file)` | same origin, not `node_modules` | Which frames are your code |
| `maxBreadcrumbs` | `50` | At most 100 |
| `breadcrumbs` | all on | `{ console, clicks, navigation, http }`, each can be `false` |
| `maxErrorsPerMinute` | `30` | Stops an error loop from flooding your quota |
| `enabled` | `true` | `false` to capture nothing, for example in development |

## Readable stack traces (source maps)

A production build is minified, so its stack says `at o (index-D1xQ2aZk.js:1:47)`. Upload the build's source maps and ZevSight shows the original file, function and line, with the code around it, and groups the error by it, so the same bug stays one issue across deploys.

With Vite, add the plugin:

```ts
// vite.config.ts
import { zevSight } from '@zevsight/browser/vite';

export default defineConfig({
  plugins: [react(), zevSight()],
});
```

On each production build it makes hidden source maps (not referenced by your files), uploads them for the release, and deletes them from the output so they are never deployed. It needs two things in the build environment:

- `ZEVSIGHT_INGEST_KEY`: an ingest token (`zsi_…`) of the same project, kept as a CI secret. Never the client key: that one ships in the page.
- The release: the plugin uses the commit your CI builds (Vercel, GitHub Actions, Cloudflare Pages, Netlify) or `ZEVSIGHT_RELEASE`. Pass the same value to `init({ release })`, for example `process.env.VERCEL_GIT_COMMIT_SHA` through Vite's `define`.

Without a key it warns, uploads nothing and still removes the maps. Options: `release`, `dist`, `ingestKey`, `endpoint`, `deleteAfterUpload` (default `true`), `failOnError` (default `false`), `disabled`.

Other bundlers: build with source maps, then run `zevsight sourcemaps upload dist --release <release> --delete` from [the CLI](https://docs.zevsight.com/tools/cli) before deploying. Errors that arrive before their maps are uploaded stay minified.

## Content Security Policy

If your site sends a `Content-Security-Policy` header, add `https://ingest.zevsight.com` to its `connect-src`:

```
connect-src 'self' https://ingest.zevsight.com
```

Without it the browser blocks every report and nothing appears in ZevSight. The browser console then shows a `connect-src` error. If you set `endpoint`, allow that address instead.

To check, run this in the browser console on your live site. The error appears in ZevSight within a few seconds:

```js
setTimeout(() => { throw new Error('ZevSight check') });
```

## Privacy

Page URLs and request URLs are sent without their query string or fragment. Request and response bodies, headers, cookies, form values and clicked text are never read. The user is only what you pass to `setUser`.

Console messages, breadcrumbs and error messages are cleaned before they are kept: passwords, tokens, API keys and email addresses are replaced, and a request or response written into an error's message (GraphQL clients do this) is cut. This matches patterns, so it can't know every secret; use `beforeBreadcrumb` and `beforeSend` to remove anything else. Text you send yourself with `captureMessage` and `logger` is sent as you wrote it.

## Delivery

Events go in batches of up to 20, a second after the first one. If ZevSight asks it to slow down, or the network is down, the SDK waits and tries again, keeping at most 100 events. When the page is closed, what is left is sent with `navigator.sendBeacon`. Call `await flush()` to send now.

## License

MIT
