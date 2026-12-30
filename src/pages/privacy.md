---
layout: ../layouts/Legal.astro
title: Privacy Policy
description: How Korgi handles data across the self-hosted server, the iOS app, the website, and the optional push notification relay.
effective: 2026-12-30
---

Korgi is an open-source, self-hosted personal AI agent. By design, you run your own server and keep control of your own data. This policy explains what limited data touches services operated by Korgi (this website and the optional push notification relay), and what stays strictly on your own infrastructure.

## 1. Your self-hosted server

When you deploy the Korgi server (`korgisi/korgi`), your credentials, chats, uploaded files, generated attachments, agent persona, memory, todos, scheduled follow-ups, and MCP credentials are stored exclusively in **your** Postgres database and **your** S3-compatible bucket.

The Korgi server emits no telemetry to us. OpenTelemetry export is disabled by default and only sends traces or logs to an endpoint you explicitly configure.

When you chat or use tools, your self-hosted server sends requests directly to the third-party services you configure (such as OpenRouter and any remote MCP servers you add). Those services process data under their own privacy policies.

## 2. The iOS app

The Korgi iOS app communicates directly with the server URL you configure. We do not collect analytics, crash reports, advertising identifiers, or cross-app tracking data from the iOS app.

## 3. Optional push notification relay (`push.korgi.si`)

Apple Push Notification service (APNs) requires notifications for the App Store build of Korgi to be signed with our publisher key. To make push notifications possible for self-hosted servers, we operate a stateless open-source push relay at `push.korgi.si` ([source code](https://github.com/korgisi/push-relay)).

If you choose to enable push notifications by configuring `PUSH_RELAY_URL`:

- **Registration (`POST /register`):** the iOS app sends its APNs device token, push environment (`production` or `sandbox`), and your server's `serverId` (a SHA-256 hash of your `PUSH_RELAY_SECRET`). The relay returns an encrypted `relayToken` sealed with the relay's key and stores nothing.
- **Delivery (`POST /push`):** your server sends the `relayToken`, your `PUSH_RELAY_SECRET` (to verify ownership of `serverId`), and the APNs payload. The relay unseals the token in memory, forwards the push to Apple APNs, and discards everything.
- **No database, no payload logging:** the relay has no database and never logs device tokens, server secrets, or notification content. When the iOS app registers an optional encryption key with your server, notification previews are end-to-end encrypted before leaving your server so neither the relay nor Apple can read them.
- **Abuse protection:** the relay keeps short-lived, in-memory rate-limit counters (per IP, per `serverId`, and per device) to prevent abuse.

Push notifications are completely optional: leave `PUSH_RELAY_URL` unset on your server to disable them.

## 4. This website (`korgi.si`)

This website is a static marketing and documentation site hosted on Netlify. It has no user accounts, no login, and no third-party ad trackers. We use Google Analytics to measure aggregate website traffic and page views **only if you click Accept** on our cookie banner; no analytics script or cookies are loaded if you decline or ignore the banner. Your choice is saved locally in your browser's `localStorage`, and you can change or withdraw consent at any time using the **Cookies** link in the footer. Standard server access logs (such as IP address and requested URL) may also be processed briefly by our hosting provider (Netlify) for security and delivery. This website analytics does not apply to the Korgi iOS app or your self-hosted Korgi server.

## 5. Emails you send us

If you email [sup@korgi.si](mailto:sup@korgi.si) for support or security reports, we use your email address and message only to respond to your request.

## 6. Your rights

Because we do not store user accounts or chat data, there is no hosted account to delete — uninstalling the app and deleting your own database removes all of your data immediately. For any emails or privacy inquiries you have sent us, you may request access or deletion under applicable data protection laws (including UK GDPR and EU GDPR) by emailing [sup@korgi.si](mailto:sup@korgi.si).

## 7. Children

Korgi is not intended for children under 16, and we do not knowingly collect personal data from children.

## 8. Changes

We may update this policy as Korgi evolves. Material changes will be reflected by updating the effective date at the top of this page.

## 9. Contact

Privacy questions or requests: [sup@korgi.si](mailto:sup@korgi.si).
