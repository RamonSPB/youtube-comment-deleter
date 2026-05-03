# YouTube Comment Deleter

A Chrome extension that automatically bulk-deletes all your YouTube comments from Google My Activity.

## Why

YouTube doesn't provide a native way to delete all your comments at once. The only official path is going through [Google My Activity](https://myactivity.google.com/page?hl=es&utm_medium=web&utm_source=youtube&page=youtube_comments) and deleting them one by one. This extension automates that process.

## Demo

> Navigate to your YouTube comments activity page → open the extension popup → click **Iniciar borrado** → watch the counter go up.

## Features

- Deletes comments automatically, one by one, without manual interaction
- Handles both UI variants on Google My Activity (contextual menu and direct delete button)
- Handles confirmation dialogs when they appear
- Automatically scrolls down to load more comments (infinite scroll)
- Stops safely after 5 consecutive errors
- Persists the deleted counter even if you close and reopen the popup mid-run
- Validates you are on the correct page before starting

## Installation

This extension is not published on the Chrome Web Store. Install it in developer mode:

1. Download or clone this repository
2. Open Chrome and go to `chrome://extensions`
3. Enable **Developer mode** (top-right toggle)
4. Click **Load unpacked**
5. Select the project folder

## Usage

1. Open the extension popup
2. Click the **Mis comentarios de YouTube** link (or navigate there manually)
3. Wait for the page to fully load and show your comments
4. Click **Iniciar borrado**
5. Click **Detener** at any time to pause

The counter shows how many comments have been deleted in the current session.

## How it works

```
User clicks "Iniciar borrado"
        │
        ▼
popup.js — validates URL, sends { startDeletion } to content script
        │
        ▼
content.js — runs deleteAllComments() loop
  ┌──────────────────────────────────────────────────────┐
  │ 1. findDeleteTrigger()                                │
  │    Looks for a ⋮ menu button or a direct delete btn  │
  │    Skips toast notifications and already-clicked btns │
  │ 2. Clicks the button                                  │
  │ 3. If menu: finds "Eliminar" option by text, clicks   │
  │ 4. If confirmation dialog appears: confirms it        │
  │ 5. waitForRemoval() — waits for the card to leave DOM │
  │    (prevents double-counting during "Eliminando...")  │
  │ 6. Sends progress update → background → popup        │
  │ 7. If no items visible: scrolls down, waits 2.5 s    │
  │ 8. If 5 consecutive errors or empty list: stops      │
  └──────────────────────────────────────────────────────┘
        │
        ▼
background.js — persists state in chrome.storage.local
               relays messages to popup if it's open
        │
        ▼
popup.js — updates counter and status message
```

### Why the card removal wait?

After clicking delete, Google My Activity briefly keeps the card in the DOM with a "Eliminando…" loading state before removing it. Without waiting for actual DOM removal, the next loop iteration would find the same card again and count it as a second deletion.

### Why a WeakSet for processed elements?

Even if a button matches the selectors, if it has already been clicked in this session it is skipped. This prevents re-clicking the same button while the card is transitioning out of the DOM.

## File structure

```
youtube-comment-deleter/
├── manifest.json   — Extension config (Manifest V3), permissions, content script declaration
├── content.js      — Injected into myactivity.google.com, runs the deletion loop
├── background.js   — Service worker, message relay and state persistence
├── popup.html      — Extension popup UI
└── popup.js        — Popup logic, communicates with content script via messages
```

## Permissions used

| Permission | Reason |
|---|---|
| `activeTab` | Read the URL of the current tab to validate it before starting |
| `scripting` | Required by Manifest V3 for content script injection |
| `storage` | Persist the deleted counter across popup open/close cycles |
| Host: `myactivity.google.com` | Allow the content script to run on the activity page |
| Host: `youtube.com` | Reserved for potential future use |

No data ever leaves your browser. The extension makes no network requests and stores only UI state (a counter and a status string) in local storage.

## Limitations

- **Language selectors**: The delete option is found by matching button text that includes "eliminar" or "delete". This covers Spanish and English. Other languages may require adding extra text patterns to `content.js`.
- **Google UI changes**: Google periodically updates the HTML structure of My Activity. If the extension stops working after a Google update, the selectors in `content.js` will need to be updated by inspecting the page with DevTools.
- **Rate limiting**: Deleting hundreds of comments quickly may trigger Google's rate limiting. If the extension stops making progress, wait a few minutes and try again.

## Development

To reload the extension after code changes:

1. Go to `chrome://extensions`
2. Click the **↺ Reload** button on the extension card

> After changing `manifest.json` a full reload is always required.

To debug the content script, open DevTools on the My Activity tab (`F12`) and check the **Console** tab.

## License

MIT
