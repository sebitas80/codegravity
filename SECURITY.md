# Security policy

## Supported versions

Only the [latest release](https://github.com/sebitas80/codegravity/releases/latest) gets security fixes.

## Reporting a vulnerability

**Please don't open a public issue.** Use the
[private report form](https://github.com/sebitas80/codegravity/security/advisories/new) instead: only the
maintainer can read it. English and Spanish are both fine.

Include, if you can:

- the version (Help → About) and your Windows version,
- the steps to reproduce it, and what someone could do with it,
- a proof of concept, **without real API keys or personal data**.

This is a project kept by one person, so there is no guaranteed response time. You will be credited when the
fix is published, unless you prefer not to be.

## What matters most

- Reading or leaking API keys. On Windows they are stored encrypted for your user account.
- A web page shown in a preview reaching the app's commands or your files.
- Changes made by the agent without your approval.
- Files outside the open folder being reached through Live Server.

Problems in an AI provider's own service should be reported to that provider.

---

**En español:** no abras una incidencia pública. Usá el
[formulario privado](https://github.com/sebitas80/codegravity/security/advisories/new); solo lo lee quien
mantiene el proyecto. No incluyas claves de API reales.
