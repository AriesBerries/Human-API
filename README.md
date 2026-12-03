# Human API

Human API links any two Chrome tabs. When one chat finishes a reply, the extension types that reply into the other tab and sends it, then does the reverse. You send the first message yourself.

Use it for the copy-and-paste loop between two chats you already have open: two Claude chats, Claude and Cowork, Claude and Codex, Claude and Copilot, or any other chat page in Chrome. There is no account, server, API key, or build step. The script runs only in the two tabs you link.

It is free to use, copy, and change under the [MIT license](LICENSE).

Each site still applies its own login, usage limit, and terms. Both chats receive the forwarded text. The extension does not bypass a login wall or a rate limit.

## Install

Chrome is not going to offer this from the Web Store. You load the folder yourself.

1. Download the project. Either clone it:

   ```bash
   git clone https://github.com/AriesBerries/Human-API.git
   ```

   or use **Code → Download ZIP** and unzip it. The ZIP unpacks to a folder named `Human-API-main`.

2. Open `chrome://extensions`.
3. Turn on **Developer mode**. The switch is on that page. **Load unpacked** stays hidden until it is on.
4. Click **Load unpacked** and select the folder that contains `manifest.json`. That is the cloned `Human-API` folder, or `Human-API-main` after a ZIP download. Do not select your Downloads folder, and do not select a file inside the project.
5. Pin **Human API** from the puzzle-piece menu, then click it. The dashboard opens in a tab.

Leave that folder where it is. Chrome reads the extension from that path. Moving or deleting it disables the extension.

Node.js is only for the tests below. You do not need it to use the extension.

Microsoft Edge can load the same folder from `edge://extensions`. Firefox is not supported.

## Use

1. Open the two chats and sign in as you normally would.
2. In the dashboard, click **Refresh tabs**, choose the two tabs, and set **Maximum forwards** (default 4, maximum 20). Start with 2 the first time.
3. Click **Link**, then wait a second so the bridge can snapshot the pages.
4. Send the first message yourself in either linked tab. Each chat shows a green **A** or blue **B** tag in the corner, and the extension icon shows the same letter. The dashboard lists both tabs. **Show tab** opens the one you mean.
5. When a reply stops changing for about a second and a half, it is pasted into the other chat and sent. The next reply comes back the same way.
6. **Pause** holds the next forward. **Resume** continues. **Stop** removes the tags and ends the loop.

The loop also stops when the forward limit is hit, when the next reply repeats the text just sent, when the destination box already has other text, or when a linked tab closes.

The first forward includes the new text since you linked, which usually means the message you just sent plus the reply. After that, the bridge leaves out the text it pasted itself.

## If you get stuck

These are the problems that show up on a first install.

| What you see | What to do |
| --- | --- |
| **Load unpacked** is missing | Turn on **Developer mode** at the top of `chrome://extensions`. |
| "Manifest file is missing or unreadable" | You selected the wrong folder. Select the folder that directly contains `manifest.json`. A GitHub ZIP is one level down, inside `Human-API-main`. |
| The icon never appears | Click the puzzle piece and pin **Human API**. The dashboard does not open from a chat page. |
| Chrome warns that it can read and change data on all sites | That permission is how it can type into whichever two chats you picked. Nothing is sent to a server for this project. Remove the extension at any time from `chrome://extensions`. |
| The tab you want is not in the list | Only normal `http` and `https` pages can be linked. `chrome://` pages, the Web Store, and PDF viewer tabs will not appear. Click **Refresh tabs** after the chat finishes loading. |
| Two chats have the same title | Trust the **A** and **B** tags on the pages, and use **Show tab** in the dashboard. The list also shows the site. |
| You linked, sent a message, and nothing happened | Wait a second after **Link** before the first send. Confirm both corner tags are visible. Confirm the other chat box is empty. Confirm the forward count has not already hit the limit. |
| It typed into a search box, or a banner asks you to click the page | Click the message list, then the text box. **Pick boxes** starts that step again. The choice is remembered for that site. |
| It stopped because the other box already has text | Delete that draft or send it yourself, then link again. The bridge will not overwrite something you typed. |
| An update from GitHub did nothing | On `chrome://extensions`, click **Reload** on Human API. Then refresh both chat tabs. An old copy of the page script keeps running until you do. |
| `npm test` says node is missing | Install Node 20 or newer only if you want to run tests. The extension itself does not need it. |

A linked chat still has to be a page you can type into by hand. If the site rebuilds its text box, click **Pick boxes** again.

## Privacy

Text stays in your browser. The extension reads the conversation in the two tabs you link and writes the reply into the other one. Settings and the forwarded transcript are stored with `chrome.storage.local` on that computer. There is no account and no analytics.

When you file a bug, do not paste a private chat, a cookie, or a session token. Describe the site, what the tags said, and what the dashboard status said.

## Develop

```bash
npm test
```

Tests cover the relay rules: what counts as a new reply, the hop limit, a repeated reply, and a chat box that already has text. The live handoff still needs your own signed-in tabs. See [CONTRIBUTING.md](CONTRIBUTING.md).

After you change the code, click **Reload** on the extension card and refresh the open chats.
