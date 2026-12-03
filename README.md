# Human API

**Beta.** Chat websites change their pages without notice, so the first time you link two tabs you should watch the corner tags and use **Pick boxes** if a reply does not land. It is free, and it is not a finished Chrome Web Store product.

Human API is a free Chrome extension that copies a finished reply from one chat tab, pastes it into a second chat tab, and sends it. When the second tab finishes, that reply is sent back. You send the first message yourself. The two tabs can be Claude and ChatGPT, Claude and Microsoft Copilot, two Claude tabs, Claude and Cowork, Claude and Codex, or any other chat pages already open in Chrome.

It uses the websites you are signed into. It does not need an API key, an account on this project, or a server. It is free to use, copy, and change under the [MIT license](LICENSE).

## Questions

### What does this do?

It replaces the copy-and-paste loop between two browser chats. One tab finishes a reply. The extension waits until that text stops changing, types it into the other tab, and sends it. Then it does the same thing in reverse.

### Why was this needed?

The person was the API. A finished answer in one window had to be copied, carried to the other window, pasted, and sent, over and over. The two chats are unrelated, so neither one can see the other. Official APIs are a separate product and a separate bill, and they do not type into the website session you already pay for. One-time "move this conversation" tools copy the old transcript once and stop. This repository exists so the two open tabs can keep answering each other without that manual shuttle.

### Can it send messages between Claude and ChatGPT automatically?

Yes, when both are normal Chrome tabs and you are signed in. The same path works for Microsoft Copilot, Gemini, two tabs on the same site, and other chat pages. Link the tabs, send the first message by hand, and each finished reply is forwarded until you pause, stop, or reach the forward limit.

### Will the two chats talk forever?

For as long as you leave them linked. The dashboard starts at 20 forwards. Type a higher number for a longer run, or choose **Until I stop** and the pair keeps going through the night until you pause or stop it. There is no ceiling of 20. The loop still stops if the next reply repeats the text just sent, if the other box already has text, or if a linked tab closes. Each site still counts the messages toward your own usage.

### What happens to files?

A real download is passed to the next chat when it is a standard file, and a markdown file goes first when one is available. A generated file that is only shown on the page, or that is not a standard format, is not attached. Before anything is attached, Human API reads the next chat's file button. A format that button does not accept is named in the message, and every file that button does accept is still passed. The next message includes a markdown note named **File limitation** listing what was left behind and why.

If a file still gets through and the other chat rejects it, that handoff starts over once. The rejected file is named, and only the files that chat left standing are sent again. A second rejection stops the bridge instead of attaching the files another time. A complaint that does not name one of the sent files, when more than one file was sent, is left alone so a good file is not dropped by mistake.

### Do I need an API key?

No. The extension types into the page the way you would. Each site still applies its own login, usage limit, and terms. It does not bypass a login wall or a rate limit.

### Is the conversation uploaded?

No. The text stays in your browser and moves only between the two tabs you link. There is no analytics. The company behind each chat still receives whatever you forward, because the message is sent through that site's normal page.

## How it works

![Human API dashboard with Claude linked as tab A and Copilot linked as tab B](docs/screenshots/dashboard.png)

You choose the two open chats in the dashboard. The same A and B letters appear on the extension icon.

![A finished reply in tab A is pasted into tab B, with the green and blue Human API tags](docs/screenshots/handoff.png)

A finished reply in tab A is typed into tab B and sent. Tab B’s next reply goes back to tab A. These windows show that path with the real tags. They are not a capture of a signed-in Claude or Copilot account.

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
2. In the dashboard, click **Refresh tabs**, choose the two tabs, and set **Maximum forwards**. The box starts at 20. Raise it for a long run, or check **Until I stop** to keep going until you pause or stop.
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

## Share a modification

If you changed Human API and it worked better for you, post it in [Show and tell](https://github.com/AriesBerries/Human-API/discussions/categories/show-and-tell). Choose that category and start from the modification form. A pull request is only for a change you want added to this repository. A post can just be what you tried.

Include:

- what you changed
- what got better, and for which chats
- a link to your fork or branch, if you have one
- anything that still fails

Leave out private chats, cookies, and tokens. Other people can reply with their own version.

## Develop

```bash
npm test
```

Tests cover the relay rules: what counts as a new reply, the hop limit, a repeated reply, and a chat box that already has text. The live handoff still needs your own signed-in tabs. See [CONTRIBUTING.md](CONTRIBUTING.md).

After you change the code, click **Reload** on the extension card and refresh the open chats.
