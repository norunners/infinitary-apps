# Pushing cards to an Android phone

A phone's registration for `inf:devices:push` may carry the new optional field `service`, `"apns"` or `"fcm"`; without it the registration is Apple's, as every one was before.
An Android phone names `"fcm"` with its Firebase Cloud Messaging registration token and `environment: "production"` (docs/phone-push.md, "An Android phone").
The computer keeps such a registration in `devices/push-fcm.json`, beside `devices/pushes.json`, which keeps the shape an older app reads.
It names the service on every card push and withdrawal it posts to the relay, and sends an Android phone's withdrawals within a minute rather than spaced 20 minutes apart.
A renew letter may carry `service` in the same way.
A computer without this change does not list it, so an Android phone hands it no registration, since that computer's registration refuses unknown fields, and says that computer needs an update; an iPhone hands the same registration as before.
