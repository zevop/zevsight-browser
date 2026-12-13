# @zevsight/browser

Errors, crashes and logs from the browser to [ZevSight](https://zevsight.com). Errors are grouped into issues on each service's **Errors** tab, with the stack, the release, the user, and what happened just before.

About 4 kB gzipped. No dependencies. It never throws into your app.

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
| `console` | `console.*` messages, cut to 300 characters |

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
| `ignoreErrors` | | Strings or regexes; matching errors are not sent |
| `inApp(file)` | same origin, not `node_modules` | Which frames are your code |
| `maxBreadcrumbs` | `50` | At most 100 |
| `breadcrumbs` | all on | `{ console, clicks, navigation, http }`, each can be `false` |
| `maxErrorsPerMinute` | `30` | Stops an error loop from flooding your quota |
| `enabled` | `true` | `false` to capture nothing, for example in development |

## Privacy

Page URLs and request URLs are sent without their query string or fragment. Request and response bodies, headers, cookies, form values and clicked text are never read. The user is only what you pass to `setUser`. Use `beforeSend` to remove anything else.

## Delivery

Events go in batches of up to 20, a second after the first one. If ZevSight asks it to slow down, or the network is down, the SDK waits and tries again, keeping at most 100 events. When the page is closed, what is left is sent with `navigator.sendBeacon`. Call `await flush()` to send now.

## License

MIT
