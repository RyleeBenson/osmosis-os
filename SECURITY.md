# Security Policy

Please **do not** report security vulnerabilities through public GitHub issues or pull requests.

## Reporting a vulnerability

Report suspected vulnerabilities directly to `rylee@serviceroad.ca` with:
- A clear description of the issue and affected endpoint or file.
- Steps to reproduce (use synthetic data only).
- Impact assessment if known.

We will acknowledge reports promptly and coordinate fixes before public disclosure.

## Important self-hosting notes

- Always generate a unique 32-byte base64 `MAIL_TOKEN_KEY` per deployment; it encrypts stored API keys, mailbox tokens, and connector credentials via AES-GCM.
- Never paste consumer Claude/ChatGPT subscription tokens as API keys.
- Run behind HTTPS in production and restrict PostgreSQL network access.
