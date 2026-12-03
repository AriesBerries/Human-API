# Contributing

Human API stays free to install: clone or download the folder, then use **Load unpacked**. Changes should keep that path working for someone who has never loaded an extension before.

## Keep these promises

- The repository root contains `manifest.json`. Do not move the extension into a `src/` or `extension/` folder. The wrong folder is the most common failed install.
- Do not add a build step, a package bundle, or an account. `npm test` is the only command, and it has no dependencies.
- Do not publish this package to npm. `"private": true` in `package.json` is intentional. GitHub is the distribution.
- Do not add a server, telemetry, or a new permission unless a linked tab truly cannot be read without it. The current host permission is already the part that makes installers hesitate. Explain any new permission in the README.
- Keep the on-page **A** / **B** tags and the dashboard list in agreement. People link two chats that have the same title.
- A site-specific adapter is a last resort. The page script is generic on purpose. If a site breaks, prefer a clearer **Pick boxes** recovery over a hardcoded selector.

## Change the code

1. Fork the repository and branch from `main`.
2. Run `npm test`. Node 20 or newer is enough. There is no install step.
3. If you change what the dashboard or the page tags say, update the matching step in [README.md](README.md).
4. Open a pull request that says what broke for a user and how you checked it.

GitHub Actions runs `npm test` on every pull request. A live two-tab check is still manual: load the folder, link two chats, and watch one reply go across and come back.

## Share a modification

Post experiments and local changes in [Show and tell](https://github.com/AriesBerries/Human-API/discussions/categories/show-and-tell). Say what you changed, what got better, and link a fork if you have one. Use a pull request when the change should land in this repository.

## Report a problem

Use the bug or install template. Include the Chrome version, the two sites, the dashboard status line, and whether the **A** and **B** tags were visible. Leave out the contents of the chat.
