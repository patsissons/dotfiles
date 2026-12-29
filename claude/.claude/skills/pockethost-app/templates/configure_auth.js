/// <reference path="../pb_data/types.d.ts" />

// pb_migrations/<unix-ts>_configure_auth.js — enables the chosen auth methods
// on the users collection. OAuth2 providers are configured separately
// (pb_hooks/oauth.pb.js or the admin UI). MFA needs two enabled methods.
migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    users.passwordAuth.enabled = true
    users.otp.enabled = false // needs SMTP configured on the instance
    users.mfa.enabled = false
    app.save(users)
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    users.passwordAuth.enabled = true
    users.otp.enabled = false
    users.mfa.enabled = false
    app.save(users)
  },
)
