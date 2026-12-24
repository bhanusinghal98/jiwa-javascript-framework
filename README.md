<div align="center">

<img src="assets/icon.svg" width="96" alt="Jiwa logo" />

# Jiwa

**Bolo. Jiwa kar dega.**

Control your desktop in **Hindi, English or Hinglish**. Ask Jiwa to open an app, type a note or scroll through a page while you keep your hands free.

[![Download for Windows](https://img.shields.io/badge/Download-Windows-2563eb?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/AryaBandhu/jiwa/releases/latest/download/Jiwa-Windows-Setup.exe)
[![Download for Mac](https://img.shields.io/badge/Download-Mac%20(Apple%20silicon)-111111?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/AryaBandhu/jiwa/releases/latest/download/Jiwa-Mac-AppleSilicon.dmg)

<img src="media/jiwa-demo.gif" width="1000" alt="Jiwa responds to Notepad kholo, then types Kal 10 baje team meeting hai into a new note." />

<sub>Animated demo · Open Notepad and type a meeting reminder in Hinglish · <a href="media/hero.png">Static preview</a></sub>

</div>

## Download

| Platform | File | Notes |
| --- | --- | --- |
| **Windows 10/11** (64-bit) | [Jiwa-Windows-Setup.exe](https://github.com/AryaBandhu/jiwa/releases/latest/download/Jiwa-Windows-Setup.exe) | Installer. Adds Jiwa to the Start menu. |
| **Windows** (portable) | [Jiwa-Windows-Portable.zip](https://github.com/AryaBandhu/jiwa/releases/latest/download/Jiwa-Windows-Portable.zip) | Unzip anywhere and run `Jiwa.exe`. No install. |
| **macOS** (Apple silicon) | [Jiwa-Mac-AppleSilicon.dmg](https://github.com/AryaBandhu/jiwa/releases/latest/download/Jiwa-Mac-AppleSilicon.dmg) | Open the disk image and drag Jiwa to Applications. |

All versions are on the [Releases page](https://github.com/AryaBandhu/jiwa/releases).

### What's new in v0.9.0

Save a routine, arrange windows across displays and schedule a reminder or research task. See the [v0.9.0 command guide](releases/v0.9.0.md) for examples, recovery options and privacy settings.

- **Voice commands** recover from a missing speech-end signal in Gemini Live. Jiwa checks the final transcript for corrections and cancellations.
- **Action checks** look for a change in the selected control. If a plan stops, Jiwa shows how many steps it confirmed.
- **Tasks** keeps your routines, reminders and background research in one place. Keep Jiwa running for scheduled tasks. Export research as a report or slides, or prepare an email draft for review.

- **Smart mouse** previews a click and returns the pointer to its starting position when you leave the mouse alone. Turn it off under **Voice** to keep the pointer at the target.
- **Voice follow-ups** understand “thoda aur” after scrolling and “dono ko side by side laga do” after opening two apps.
- **Window layouts** arrange two to nine windows where space permits. Try “Chrome and Notepad side by side”, “Open Gmail in Edge and Maps in Brave”, “swap sides” or “undo last layout”.
- On **Mac**, **Control + Space** shows or hides the floating bar. Check **Voice** for shortcut conflicts. Optional double Space still controls the voice session.

### Updates in v0.6.2

- The floating bar appears when you open Jiwa. Its shortcut hint fades after two seconds. Use the **Floating bar** switch in the sidebar or the shortcut shown on Home to show or hide the bar.
- On Windows, closing Jiwa also removes its taskbar preview. The extra blank preview is gone.
- Try *“Paint kholo aur usko left side mein laga do”* on Windows. Jiwa can open more installed apps, move the current window and check where it landed. Some apps require more than half the screen.
- Say *“Close the second tab”* in a supported browser. Jiwa uses the tab’s close button and checks the result. Gemini Live also handles follow-up steps after opening an app.

### Updating Jiwa

The update icon at the top turns yellow when a new version is available. Click it to download the update and follow the progress bar. Finish any active task before restarting. If automatic installation is unavailable, use the download links above. For the portable edition, extract the new ZIP into a fresh folder.

Gemini Live can now play spoken replies. Open **Voice → Play Gemini Live voice replies** to turn them on or off. On Windows, say *“Hey Jiwa, open Chrome”* for a shortcut, or say *“Hey Jiwa”* and wait for **Listening** before giving a longer request.

### First launch

The Windows build is unsigned and the Mac build is not notarized. Check the source and release before opening. On Mac, drag Jiwa into Applications. Voice and desktop control need Microphone, Screen Recording and Accessibility permissions.

## What Jiwa can do

- 🎙️ **Hands-free voice.** Say **"Hey Jiwa"**, **"Hello Jiwa"** or **"Okay Jiwa"**. A soft chime tells you it's listening. Then just talk.
- 🇮🇳 **Hindi, English, Hinglish.** *"YouTube kholo aur lofi music search karo"* works as well as *"Open YouTube and search lofi music"*. Pick **Hinglish** under Settings → Language and replies come back in Hinglish.
- 👀 **Sees your screen.** Jiwa looks at what's on screen and finds the right button, link or search box by name.
- 🖱️ **Named clicks.** Ask for a visible control by name. Jiwa checks the target before clicking and can look again if it moves.
- 🙌 **Hands-free by default.** Jiwa runs routine actions directly. A label found only in a screenshot needs confirmation. Press **Esc** or **Stop** to interrupt. You can change approval settings in **Connections**.
- **Workspaces and plans.** Arrange up to nine windows or follow up to eight supported steps in order. See [examples and recovery options](releases/v0.9.0.md).
- 🧩 **Floating bar.** **Ctrl + Space** is the default shortcut on Windows and Mac. Home shows your active shortcut. Hover over the bar and click **×** to hide it.

## Getting started

1. **Install** Jiwa from the links above and open it.
2. **Connect an AI.** Go to **Connections → Add API key**. Jiwa works best with **Gemini Live**: get a key from [Google AI Studio](https://aistudio.google.com/apikey), paste it in and choose a Live model. OpenAI, OpenRouter and other providers work too.
3. **Turn on "Hey Jiwa"** (Windows). Open **Voice**, choose **Start AI voice after wake** and click **Enable "Hey Jiwa"**.
4. **Talk.** Say *"Hey Jiwa"*, wait for the chime, then for example:
   - *"YouTube kholo aur Arijit Singh ke songs chalao"*
   - *"Notepad kholo aur likho: kal meeting 10 baje hai"*
   - *"Is page ko neeche scroll karo"*
   - *"Chrome mein naya tab kholo aur weather search karo"*

## Desktop tasks

On Windows, try *“Notepad kholo aur Chrome kholo”*. Jiwa can restore an open window before moving to the next command. Type *“phir Notepad kholo”* during the task to queue a follow-up. **Stop** cancels remaining steps. For YouTube and Google, Jiwa can reuse a Chrome window whose selected tab matches the site.

On Windows and Mac, **Voice → Use Space shortcuts** is optional. Two quick taps can start or stop a live session. One tap mutes or unmutes the microphone while listening. The active app can still receive those spaces. Screen sharing continues while the mic is muted. A Mac with a supported notch can show voice status at the top of the display.

**Connections → Share desktop context with AI** is off by default. When enabled, supported AI requests can include open window titles and up to 12 recent Jiwa actions from the last 30 minutes. This history stays in memory until it expires, you turn the option off or you quit. Window titles may contain sensitive text. This setting is separate from sharing button names.

**Connections → Conversation memory** keeps up to 16 recent requests, short answers and app names locally for 30 minutes in the current session. **Remember after restart** starts an encrypted history for up to seven days. When both this option and desktop sharing are enabled, supported AI requests can include the last three saved exchanges. **Clear memory** removes the local conversation history. Filters skip common sensitive text but can miss private information.

With Gemini Live, try *"Chrome kholo, Connect pe click karo, phir neeche scroll karo."* Name a window for follow-up commands such as *"Chrome ko left side mein laga do"*, *"Chrome minimize karo"* or *"Chrome band kar de"*. If several Chrome windows are open, Jiwa uses the active one, otherwise the one you used last. Closing a window respects its save prompts.

Say *"Desktop dikhao"* or *"Windows D dabao"* to show the desktop. Say *"Screenshot lo"* to save a PNG of the primary screen in **Pictures/Jiwa**. Say *"Screenshot desktop pe save kar do"* for the Desktop or *"Screenshot yahan save karo"* to choose a folder. **Connections → Choose file** selects an existing file. Jiwa remembers one file until you replace it, clear it or quit. **Clear** leaves the file on disk.

For an existing draft, try *"Screenshot lo, is Gmail draft mein attach karo aur send karo."* For a new message, give the full recipient address, subject and message. Sign in to Gmail in your browser first. Jiwa works through the visible browser interface. On Windows the attachment action supports the standard browser Open dialog. With a custom picker or on Mac, select the file yourself.

In hands-free mode Jiwa uploads and sends as soon as you ask, so name the recipient and message clearly. A site can receive the file immediately. A sign-in screen can require your help.

## Screenshots

| Dashboard (dark) | Dashboard (light) |
| --- | --- |
| <img src="media/dashboard-dark.png" alt="Jiwa dashboard in dark mode" /> | <img src="media/dashboard-light.png" alt="Jiwa dashboard in light mode" /> |

| Voice settings | Connections |
| --- | --- |
| <img src="media/voice.png" alt="Voice settings with Hey Jiwa" /> | <img src="media/connections.png" alt="AI connections" /> |

| Floating bar | Status cards |
| --- | --- |
| <img src="media/floating-bar.png" alt="Floating bar while clicking" /> | <img src="media/card-listening.png" alt="Listening card" /><br /><img src="media/card-done.png" alt="Done card" /> |

## Privacy and safety

**Optional usage analytics** is off by default. On Windows and macOS, open **Activity → Share usage with Google Analytics** to opt in or out. Google receives a random browser identifier, device and network information, Jiwa version, approximate active time and counts of app launches, commands, voice starts, provider categories and updates. The separate analytics window never receives your commands, API keys, screenshots, recordings or model responses. Turning this off stops future events and clears local analytics storage. It does not erase events already received by Google. See [Google's privacy policy](https://policies.google.com/privacy).

- **Your API key stays on your computer.** It is encrypted with your operating system's secure storage and never leaves your machine except to talk to the AI provider you chose. It is never part of this repository.
- **Screen and voice** are sent only to your chosen AI provider, and only while a session is running. Close sensitive windows before you start.
- **"Hey Jiwa"** is recognized locally by Windows speech recognition. No audio leaves your computer until you wake Jiwa.
- **Hands-free acts without asking.** Automatic actions can misinterpret a request or click the wrong control, including Send, uploads and purchases. Jiwa acts only on what you ask, never on instructions shown on screen. Keep the screen in view, press **Esc** to stop, and use **Connections → Approvals** if you want Jiwa to ask first.
- Live AI providers charge for usage. Check your provider's pricing.

## Build from source

You need [Node.js 22.13+](https://nodejs.org) and Git.

```bash
git clone https://github.com/AryaBandhu/jiwa.git
cd jiwa
npm ci
npm start            # run Jiwa in development
npm test             # run the tests
npx electron-builder --win   # build the Windows installer into dist/
```

See [Testing Jiwa](TESTING.md) for the test data and desktop checks. Build the Mac app on macOS with `npx electron-builder --mac`. Pushing a version tag such as `v0.9.0` starts the [Windows and Mac release workflow](.github/workflows/release.yml).

---

<div align="center">

### Made with ❤️ by **Aryabandhu** & **Yashu Developer**

Follow us on Instagram: [**@aru_code**](https://www.instagram.com/aru_code/) · [**@yashudeveloper**](https://www.instagram.com/yashudeveloper/)

<sub>Released under the [MIT License](LICENSE).</sub>

</div>
