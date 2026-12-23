# Administration

CogSend remains a single-instance deployment, but an operator may allow selected user accounts to administer all accounts in that installation. This is not an organization/tenant boundary.

## Configure the first administrator

Sign in to the only account registered on a fresh installation, then open `/admin`. The setup panel lets that account claim administrator access; the selection is stored in D1 and can only be claimed once. Create and register the intended admin account before allowing other users to register. If additional accounts already exist, the self-service setup is intentionally disabled; configure `ADMIN_EMAILS` as a comma-separated Worker variable or secret to recover/setup access. Explicit `ADMIN_EMAILS` configuration takes precedence as an additional allowlist.

Administrators can open **Administration** from the workspace menu or visit `/admin`. The panel shows account counts, names and emails, connected profile names/handles/statuses, published-target count, drafts, media count and storage size, and automation counts. Account password hashes, provider tokens, API keys, post content, and media bytes are never shown.

## Suspend an account

The **Ban** action records an optional reason, invalidates the account's existing browser sessions, and blocks subsequent authenticated access, including personal API keys. **Desbanir** restores access. The admin account cannot suspend itself. This does not delete the user's content or credentials.

## Support access

Password viewing and password disclosure are intentionally unsupported. Use the user's consented session or normal account recovery for access. Temporary audited impersonation is not implemented yet.
