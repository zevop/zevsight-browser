# Changelog

## Unreleased

- `@zevsight/browser/vite`: a Vite plugin that uploads a production build's source maps for the release and deletes them from the output, so errors show the original source.

## 0.1.0

- First version: uncaught errors and unhandled rejections as crashes, `captureException`, `captureMessage`, `logger`, user, tags, context, route.
- Breadcrumbs of navigation, clicks, `fetch` and XHR, and the console, without queries, bodies or text.
- Batched delivery with retries, an idempotency key per batch, and `sendBeacon` when the page closes.
- `@zevsight/browser/react`: `ErrorBoundary`, `zevSightRootOptions()` for React 19, `useZevSightRoute`.
