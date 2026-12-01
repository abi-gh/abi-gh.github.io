# Integration Map (static, GitHub Pages)

A static website that shows how your tools connect. It has no server. The admin page saves by committing `data.json` to this repository through the GitHub API, and GitHub Pages republishes the site.

- **`index.html`** is the public view. Hover or click a tool to see its connections. It also has search, a category filter, zoom and pan, and it checks for updates every 60 seconds.
- **`admin.html`** is the editor. You can add, edit, move, recolor and delete items and connections; manage categories and line types; undo and redo; export and import JSON; and load any earlier version from the commit history.
- **`data.json`** holds the map itself: 29 tools and 50 connections to start.

---

## 1. Create the repository and publish it

1. Create a new GitHub repository, for example `integration-map`.
2. Upload every file in this folder to the root of the repository, including the hidden `.nojekyll` file.
3. Go to **Settings → Pages → Build and deployment**, set **Source** to **Deploy from a branch**, choose **main** and **/ (root)**, then click **Save**.
4. After about a minute, the site is at `https://<your-user-or-org>.github.io/integration-map/`.

GitHub Pages sites are public on the internet, even when the repository is private (unless you have GitHub Enterprise Cloud). Don't put anything in the map you wouldn't want public.

---

## 2. Create a token for the editor

1. Go to GitHub **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. **Resource owner:** the account or organization that owns the repository.
3. **Repository access:** Only select repositories, then pick this repository.
4. **Permissions → Repository permissions → Contents:** Read and write. Nothing else is needed.
5. Set an expiration date and generate the token. Store it in your password manager.

Each person who edits the map uses their own token. Removing their access to the repository, or revoking the token, cuts off their editing.

---

## 3. Edit the map

1. Open `https://<your-user-or-org>.github.io/integration-map/admin.html`.
2. Owner and repository fill in automatically on github.io. Paste the token and click **Connect**.
   - With **Remember token on this device** unchecked, the token is only kept until you close the tab.
   - **Disconnect** removes the token from the browser.
3. Make changes, then click **Save** or press **Ctrl+S**. Each save is one commit. The public page shows the change once Pages finishes publishing, usually within a minute.

**Editor controls**

- **Move items:** drag them. Drag the background to pan, and scroll to zoom. **Snap** aligns items to a 20px grid.
- **Add an item:** click **+ Item** or press **N**.
- **Connect items:** click **Connect** or press **C**, then click two items. It stays on for more links until you press **Esc**. The dropdown next to the button sets the line type for new links.
- **Fix a connection:** click the line, or find it on the **Links** tab, then change either end, the type, label, color or notes.
- **Delete:** press **Delete**, or use the ✕ buttons. **Undo** brings it back.
- **Colors:** set them on the **Categories** and **Lines** tabs, or override a single item or line.
- **Restore an old version:** go to **Settings → Show history → Load**, review it, then **Save**.
- **Two editors at once:** if someone saves while you're editing, you're asked before your save overwrites theirs. Their version stays in the commit history.

---

## Other static hosts

Any host that publishes this GitHub repository works the same way, because saving always goes to GitHub. That includes Cloudflare Pages, Netlify, and Azure Static Web Apps. On a host other than github.io, enter the owner and repository by hand the first time you connect.

To make the view private, host it on a service that supports sign-in in front of the site, such as Cloudflare Pages with Cloudflare Access, or Azure Static Web Apps with Entra ID. GitHub Pages can't restrict viewers on standard plans.

---

## Security notes

- The token is never written into the site files. It stays in your browser's session storage, or local storage if you choose Remember.
- Use a fine-grained token limited to this one repository with Contents read and write only, and give it an expiration date.
- The pages set a Content-Security-Policy that only allows scripts from the site itself and network requests to the site and `api.github.com`. Everything on the page is inserted as plain text, never as HTML.
- The editor validates data before saving: colors, `http`/`https`-only links, text lengths, and connections that point to items that don't exist.
