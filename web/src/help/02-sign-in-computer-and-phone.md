# Sign in on your computer and your phone


## On a computer
1. Open your server's address.
2. Type your email, click **Email me a code**, and type in the 6-digit code.

## On a phone
1. Open your server's address in your phone's browser (Safari on iPhone, Chrome on Android).
2. Sign in with your email and the code.
3. The first time, OSMOSIS suggests adding it to your home screen. Do it: it opens full screen like an app, and on iPhone that's what allows notifications.
4. People on the **Staff** role land on **My day**: their jobs, the clock and their work orders. Everyone else lands where their role starts.

## The clock needs signal
**Start day**, **Arrived on site** and **End day** need signal. If a tap doesn't go through, OSMOSIS says so and nothing is recorded: tap again when you have signal. Your taps draft your timesheet, so open **My time** and fix the **Start** or **Finish** before you submit the day. The office sees it marked as changed, and can fix it too.

## Light or dark
**Settings** → **You** → **Appearance**: **Paper** (light, easiest to read in daylight) or **Night** (dark). It's saved on each device.

On a computer, **Hide the menu** shrinks the left menu to icons (**Cmd + \\** on Mac, **Ctrl + \\** on Windows). OSMOSIS remembers your choice.

## Notifications
**Settings** → **You** → **Phone notifications** → **Turn on notifications**, then **Send me a test (email + phone)** to check it works.

## Signing out
**Settings** → **You** → **Sign out**. Lost a phone, or signed in on a shared computer? **Sign out everywhere** ends every session on every device.

If you don't open OSMOSIS for 14 days, you're signed out on that device. Sign in again with your email and a new code.

## The desktop app
There's also a desktop app for Windows and Mac at [github.com/RyleeBenson/serviceroad-desktop](https://github.com/RyleeBenson/serviceroad-desktop). It's OSMOSIS in its own window, keeps running in the tray or menu bar, and tells you when a new ticket comes in. The app isn't code-signed yet, so Windows or macOS shows a warning the first time you open it; its readme explains the steps.

## Let OSMO work on your computer
With the desktop app (0.2.0 or later), OSMO can find, read and work with files on your own computer. It's off until you turn it on.

1. In the desktop app, open **Settings** → **Computers** and press **Link this computer**.
2. In the window that opens, choose **Folders I pick** or **The whole computer**.
3. Choose what it can do there:
   - **Look only:** find and read files.
   - **Look and change:** also make, edit, copy and move files.
   - **Full access:** also delete files to the Trash or Recycle Bin, and run commands.
4. Press **Open it up**.

**Before it changes anything,** the app shows you the step. Press **Deny**, **Allow once**, or **Always allow** in that folder. If your owner allows it, you can pick **Run without asking**, which ends when you close the app. On Windows, commands ask every time.

**Owners set the limit** for each role or person under **Settings** → **Computers**. Until an owner changes it, everyone else can go as far as Look only, in folders they pick. Owners also see a list of what was opened, changed and run, but only you can have OSMO work on your computer.

**What stays shut:** files that look like password or key files, and system folders. Commands are the exception to watch: on Windows a command can reach anything your own Windows account can, so read it before you allow it.

**What leaves your computer:** what OSMO reads is sent to the AI to do the work. The files themselves aren't stored. Your request and the answer, which can quote a file, are deleted after 30 days. The start of the request stays in the owners' log.

**To undo:** deleted files are in your Trash or Recycle Bin. When OSMO edits a text file, the app keeps the earlier version on your computer. Changes made by a command aren't kept this way.

**To turn it off,** remove a folder in the app's **Computer access** window, or take the computer off under **Settings** → **Computers**. An owner can take any computer off.

## Use tools that run on your computer
With the desktop app (0.2.2 or later), OSMO can use tool servers (MCP) that run on your own computer. A tool server is a program you chose to run, and it can do anything your account can. Turn on only what you trust. What it sends back goes to the AI to answer you.

1. Link this computer: **Settings** → **Computers** → **Link this computer**. You don't have to open any folders.
2. In the app's tray or menu bar menu, press **Local tools…**.
3. Press **Add a server**, or import from Claude Desktop, Cursor or a Cursor project. Importing shows what it found and turns nothing on.
4. Press **Turn on…**, read the command, then press **Turn on**.
5. An owner opens **Connections** → **Linked tools**, picks the tool, chooses Look only, Look and change, or Full access, and turns it on.
6. Ask OSMO, for example "Look in Notes for Lakeview Dairy". The app asks: **Deny**, **Always allow this tool** or **Allow once**.

Only you can turn one on or use it, at that computer, while the app is open. Deletes, merges, money, messages, settings and keys ask every time.

**Good to know:**
- A change is confirmed in OSMO first, then on the computer, unless you chose Always allow.
- If the app says a tool runs from a folder where OSMO may change files, move it out of there or set that folder to Look only.
- To stop a tool, press **Turn off** in Local tools. If you remove it, an owner also presses **Unlink** in Connections.
- After an update on a Mac, macOS may ask for your Mac password once, when a tool with a saved key starts.
