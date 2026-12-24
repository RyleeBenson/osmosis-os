# Contributing to OSMOSIS OS

Thanks for helping improve OSMOSIS OS!

## How to contribute

1. Fork the repository and create a branch from `main`.
2. Make focused, minimal changes with matching tests under `tests/`.
3. Verify locally before opening a pull request:
   ```bash
   npm ci
   npm run typecheck
   npm run build
   npm run build:server
   ```
4. Never commit secrets, `.env` files, personal emails, or real customer data.
5. Keep all UI copy plain, direct, and free of hype.

## License agreement

By submitting a pull request, you agree that your contribution will be licensed under the same [GNU AGPLv3](LICENSE) license as the repository.
