# DraftLatch

DraftLatch is a release-readiness workspace for **SNH’26 Web Development · SNH-WD-01 StateSync Web**. Start a release review, work through its checks, record a sign-off, and resume the exact review step and selected check later or on another device.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npx wrangler d1 migrations apply resumepoint --local
npm run build
npm run preview
```

Open the Local URL printed by Vite. Use the built preview for offline reload tests because the production build generates the service worker. Run `npm run dev` for ordinary frontend development and `npm test` for model and API tests.

After applying the local migration and building, run `npx playwright install chromium` once and `npm run test:e2e` to run the judge flow in isolated browser profiles.
To test a deployment, set `RESUMEPOINT_TEST_URL` to its HTTPS address before running the same test.

## Try the judge flow

1. Select **Create demo workspace**, open **Checklist**, and choose **Checkout and payment**. Add a draft note and wait for **Synced across devices**.
2. Open **Handoff** and copy the private link into a second browser profile or a phone. It should open the same step, check, and note.
3. Disconnect the first browser. Change its note and set the result to **Failed**. Wait for **Saved on this device**, then reload. The changes should survive locally. For an initial offline trial, let the service worker install before disconnecting.
4. While the first browser is offline, edit the same note in the second browser. Let it sync. Reconnect the first browser. Select a note under **Resolve conflicting edits** and save. The independent change to the result should survive as well.
5. Select **Sync now** in the second browser and verify both show the chosen note and the same synced revision. Open the workspace URL without its key in a fresh browser profile to verify the private workspace stays inaccessible.
6. With both devices already paired and offline, open **Handoff → Send offline** on one device and **Handoff → Receive offline** on the other. Scan the QR code, select a QR image, or import the checkpoint file. Preview the changes and select **Resume here**.
7. Open **History** to preview an earlier synced revision. Restoring it creates a new draft and preserves its original revision.

## Architecture

```mermaid
flowchart LR
    A[React review UI] <--> B[(IndexedDB draft and pending write)]
    A <-->|Authorized fetch| C[Cloudflare Worker]
    C <-->|Conditional revision insert| D[(D1 workspaces and revisions)]
    E[Service worker] -->|Caches app shell and static assets| A
    C <-->|Handoff link opens latest synced revision| F[Second browser]
```

The browser stores working context and content locally before pushing. The Worker checks the workspace key and accepts a write only when its base revision is still current. Each accepted revision records a mutation ID, so replaying a write whose response was lost returns the original receipt. A three-way comparison merges edits to different fields. Divergent edits to the same field require an explicit choice.

First-time access on another device needs an internet connection. After pairing, the devices can transfer pending edits directly through a QR code or checkpoint file. The receiving device validates the workspace, restores the review position, and asks for a choice when a local field differs. Checkpoints contain draft changes and should be treated as private. The service worker caches app files. Private snapshots are kept in IndexedDB and retrieved through authenticated API calls.

When the browser supports Web Locks, one tab edits a local copy at a time. Other tabs show the stored draft and can take over after the active editor closes. Separate browser profiles and devices continue to reconcile changes through the Worker.

Each demo workspace has a random ID and a 21-day access key. The handoff link carries that key in a URL fragment. The app stores it on authorized devices and sends it in an authorization header. D1 stores only the key hash. Use demo data and share the link only with someone who should be able to edit.

## Deploy on Cloudflare Free

Use Cloudflare Workers Free and its included `workers.dev` address. The app needs one free D1 database and no paid APIs. Confirm your account is on Free before deploying.

```sh
npx wrangler login
npx wrangler d1 create resumepoint
```

Replace the placeholder `database_id` in `wrangler.jsonc` with the ID returned by Cloudflare, then deploy:

```sh
npx wrangler d1 migrations apply resumepoint --remote
npm run deploy
```

Cloudflare Free includes 100,000 dynamic Worker requests per day. D1 Free includes 5 million row reads and 100,000 row writes per day, with a 500 MB limit per database. Drafts persist locally if the API becomes unavailable. See [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/).
