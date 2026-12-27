# Reporting a vulnerability

Please report vulnerabilities privately. Do not open a public issue or pull request.

Use one of these channels:

- **Security → Report a vulnerability** in this repository, if the button is there.
- An email to <hello@getadpulse.app> with "Security" in the subject. Ask for a secure way to send details if you need one.

Include:

- the revision, or the image digest
- what an attacker needs and what they gain
- the shortest reproduction that works on the synthetic demo

Leave out passwords, tokens, cookies, webhook URLs, customer data and database dumps. Test only on an installation you own.

## Supported versions

Only the latest release gets security fixes. `0.1.0` is the initial release for evaluation. Verify the providers you intend to use before relying on them in production.

## If your own installation is affected

Whoever operates an installation is responsible for it. Revoke the affected provider credentials, reset passwords with `sh scripts/self-hosted.sh install exec app node dist/scripts/manageLocalAccount.js reset-password owner@example.com`, which also ends existing sessions, and keep the logs. Changing `JWT_SECRET` and `REFRESH_TOKEN_SECRET` signs everyone out. Do not replace `AD_PULSE_TOKEN_ENCRYPTION_KEY` in place, because stored provider credentials can only be read with the key that encrypted them.
