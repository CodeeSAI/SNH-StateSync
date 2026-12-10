# DraftLatch

Contributed by [R SAI GANESH](https://github.com/CodeeSAI).

[Open the live app](https://resumepoint.green-space-2bf.workers.dev/) and follow the [judge walkthrough](#try-the-judge-flow).

DraftLatch is a release-readiness workspace for **SNH’26 Web Development · SNH-WD-01 StateSync Web**. It restores the current step, selected check, filter, unfinished notes, text selection, remaining-time estimate, and draft decision.

![DraftLatch landing page showing a release review moving from a laptop to a phone](docs/screenshots/sprint-landing.png)

### Release review workspace

![DraftLatch sample release checklist opened against the local Worker and D1 database](docs/screenshots/sprint-workspace.png)

The appearance follows your system at first. Use **Dark mode** in the header to pick a theme for this device. It stays selected when the app is reopened offline.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npx wrangler d1 migrations apply DB --local
npm run build
npm run preview
```

Open the Local URL printed by Vite. Use the built preview for offline reload tests because the production build generates the service worker. Run `npm run dev` for ordinary frontend development and `npm test` for model and API tests.

After applying the local migration and building, run `npx playwright install chromium` once and `npm run test:e2e` to run the judge flow in isolated browser profiles.
To test a deployment, set `RESUMEPOINT_TEST_URL` to its HTTPS address before running the same test.

## Try the judge flow

1. Select **Start a sample review**, then **Next check** to reach **Place a test order**. Add a note and wait for **Saved online**.
2. Select **Use another device** and copy the private link into a second browser profile or a phone. It should open the same check and note.
3. Disconnect the first browser. Change its note and choose **Needs fixing**. Wait for **Saved on this device**, then reload. For an initial offline trial, let the service worker install before disconnecting.
4. While the first browser is offline, edit the same note in the second browser and wait for **Saved online**. Reconnect the first browser. Under **Which edit should we keep?**, pick a version and save. The independent change to the result should survive as well.
5. Select **More → Check for updates** on the second browser. Verify both show the chosen note. Open the review URL without its key in a fresh browser profile and verify it asks for the private link.
6. Pair both devices while online and wait for **Ready for offline use on this device** under **Use another device**. Then go offline and choose **Transfer without internet** on both. Select **Send offline** on one and **Receive offline** on the other. Scan the QR code or pick a file, preview the changes, and select **Resume here**.
7. Use **More → Past saves** to preview an earlier saved revision. Restoring it creates a new draft and preserves the original saves.
8. Open **More → Review board** to edit statuses and reorder checks. Open the link in another profile to recover the board. On the first device, select **More → Pause sync**, edit a note, and reload. Select **Resume sync** to publish the queued changes.

### Show the recovered state

Open **More → Recovery proof** on each device. It shows the locally saved draft, the last online revision, the workspace layout, scroll position, and whether the device opened from a local draft, a link, or an offline transfer.

1. Select part of a note on the laptop and wait for **Saved online**. Open the edit link on a second device. The same check and text selection are restored. **Jump to saved edit** focuses the corresponding field.
2. Open **Finish review**, expand **Estimated time left**, and enter a time per remaining check. Choose a decision and write a final note. Leave the decision in draft. The second device recovers both the calculated estimate and the unfinished decision.
3. Choose **View only** under **Use another device**. The new link opens the same saved review. Editing and restoring earlier saves require an edit link.

### StateSync acceptance checks

| Requirement | What the tests verify |
| --- | --- |
| State capture | The draft preserves notes, the current step, selected check, filter, text selection, workspace view, and relative scroll position. |
| State synchronization | A second browser receives the accepted revision. Retrying the same mutation returns the original receipt, and stale saves trigger reconciliation. |
| Conflict resolution | Changes to different fields merge. The user chooses between conflicting edits to the same field, including when importing a checkpoint. |
| Cross-device recovery | A private link restores state in a separate browser profile. A previously paired device with an older copy recovers the sender’s saved revision and offline edits by QR code or checkpoint file. |
| Offline and online transition | An unsynced draft survives a full browser restart and a renderer crash. Reconnecting publishes the draft. |
| Unfinished workflows | The second device can resume a draft decision, sign-off notes, and a temporary time estimate. An API test also advances the clock by a week and reopens the same draft. |

Security coverage includes access-key validation, expiry, view-only write restrictions, link rotation, private-response cache headers, request validation, write limits, and signed checkpoint integrity. Review content and access keys saved for offline use are readable by the local browser profile. Exported checkpoint files carry draft text in plain text. Access is based on possession of the assigned link, and the default online lifetime is 21 days. Production browser tests use independent Chromium profiles to represent devices.

### Configuration

Project metadata, contributor credit, starter templates, and the default workspace lifetime come from [config/project.json](config/project.json). Review names, checklist names and instructions, order, board status, and layout belong to the saved workspace. Fixed check IDs keep earlier saves and signed transfers readable when the displayed names change.

## Architecture

```mermaid
flowchart LR
    A[React review UI] <--> B[(IndexedDB draft and pending write)]
    A <-->|Authorized fetch| C[Cloudflare Worker]
    C <-->|Conditional revision insert| D[(D1 workspaces and revisions)]
    E[Service worker] -->|Caches app shell and static assets| A
    C <-->|Handoff link opens latest synced revision| F[Second browser]
```

The browser stores working context and content locally before pushing. The Worker checks the workspace key and its role, then accepts an edit only when its base revision is still current. Each accepted revision records a mutation ID, so replaying a write whose response was lost returns the original receipt. A three-way comparison merges edits to different fields. Divergent content edits require an explicit choice. Text position travels as one field-and-selection value so conflicting cursors cannot block merging content.

First-time access on another device needs an internet connection and opens the last online save. To recover edits made after the source lost its connection, reconnect the source or use a direct QR or file transfer. New checkpoints include the source’s saved revision, pending edits, and workflow position. A paired device with an older copy merges these with its own changes and asks for a choice when edits conflict. The device verifies new checkpoints with an HMAC derived from the edit key. Older unsigned files require explicit confirmation. Checkpoints contain saved review content and draft changes and should be treated as private. The service worker caches app files. Private snapshots are kept in IndexedDB and retrieved through authenticated API calls.

When the browser supports Web Locks, one tab edits a local copy at a time. Other tabs show the stored draft and can take over after the active editor closes. Separate browser profiles and devices continue to reconcile changes through the Worker.

Each demo workspace has a random ID and a 21-day edit key. The handoff link carries its key in a URL fragment. The app stores it on authorized devices and sends it in an authorization header. D1 stores the edit key hash and a viewer nonce. Editors can replace the view-only link without invalidating edit links. The Worker denies writes from view-only links and denies online access from replaced links. Offline copies already shared with a viewer cannot be recalled remotely.

## Deploy on Cloudflare Free

Use Cloudflare Workers Free and its included `workers.dev` address. The app needs one free D1 database and no paid APIs. Confirm your account is on Free before deploying.

```sh
npx wrangler login
npx wrangler d1 create resumepoint
```

Set `DRAFTLATCH_D1_DATABASE_ID` to the database UUID from Cloudflare. When your login has several accounts, also set `CLOUDFLARE_ACCOUNT_ID`. The release command applies pending migrations to that database and deploys the built Worker.

```sh
npm run deploy
```

Cloudflare Free includes 100,000 dynamic Worker requests per day. D1 Free includes 5 million row reads and 100,000 row writes per day, with a 500 MB limit per database. Drafts persist locally if the API becomes unavailable. See [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/).

The workspace navigation and board take visual cues from Diki Ramdani’s [project dashboard](https://dribbble.com/shots/26714589-Project-Management-Dashboard-Saas), and the saved revisions take cues from Jeremy Blaze’s [activity timeline](https://dribbble.com/shots/26274293-Version-History-with-Activity-Timeline). Inter and Manrope are served from the app and available offline.
