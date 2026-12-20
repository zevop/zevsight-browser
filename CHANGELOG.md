# Changelog

## 0.3.0

- Console breadcrumbs, other breadcrumbs and error messages no longer carry credentials, email addresses or request payloads. Before, logging or capturing a GraphQL client's error could send the request's variables.
- `beforeBreadcrumb(breadcrumb)`: change a breadcrumb, or return `null` to drop it.
- Errors in console breadcrumbs are kept as name and message.

## 0.2.0

- `@zevsight/browser/vite`: a Vite plugin that uploads a production build's source maps for the release and deletes them from the output, so errors show the original source.

## 0.1.0

- First version: uncaught errors and unhandled rejections as crashes, `captureException`, `captureMessage`, `logger`, user, tags, context, route.
- Breadcrumbs of navigation, clicks, `fetch` and XHR, and the console, without queries, bodies or text.
- Batched delivery with retries, an idempotency key per batch, and `sendBeacon` when the page closes.
- `@zevsight/browser/react`: `ErrorBoundary`, `zevSightRootOptions()` for React 19, `useZevSightRoute`.
