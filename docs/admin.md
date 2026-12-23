# Administration

CogSend remains a single-instance deployment, but an operator may allow selected user accounts to administer all accounts in that installation. This is not an organization/tenant boundary.

## Configure administrators

Set `ADMIN_EMAILS` to a comma-separated list of exact account emails, for example `operator@example.com`. Use a Worker variable or secret for the deployment; do not commit personal addresses in shared configuration. The account must first be created through the normal registration or setup flow. Matching is case-insensitive. Without this setting, no user can access the admin panel.

Administrators can open **Administration** from the workspace menu or visit `/admin`. The panel shows account counts, names and emails, connected profile names/handles/statuses, published-target count, drafts, media count and storage size, and automation counts. Account password hashes, provider tokens, API keys, post content, and media bytes are never shown.

## Suspend an account

The **Ban** action records an optional reason, invalidates the account's existing browser sessions, and blocks subsequent authenticated access, including personal API keys. **Desbanir** restores access. The admin account cannot suspend itself. This does not delete the user's content or credentials.

## Support access

Password viewing and password disclosure are intentionally unsupported. Use the user's consented session or normal account recovery for access. Temporary audited impersonation is not implemented yet.
