# Study Assistant website

The website for [Coursera AI Study Assistant](https://github.com/arpitsingh6055/coursera-ai-study-assistant/tree/dev), a Chrome and Edge extension that reads a Coursera quiz or assignment, asks ChatGPT, Claude or Gemini in your own tab, and shows suggestions for you to check.

| Branch | What it holds |
|---|---|
| `main` | This website |
| [`dev`](https://github.com/arpitsingh6055/coursera-ai-study-assistant/tree/dev) | The extension, its tests and its guide |

**To install the extension**, [download the `dev` branch](https://github.com/arpitsingh6055/coursera-ai-study-assistant/archive/refs/heads/dev.zip), unzip it, open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and choose the folder.

Coursera warns that submitting work created with AI tools may result in course failure or account deactivation. Use the suggestions to study and check yourself.

## Work on the site

Plain HTML, CSS and JavaScript, with no build step. Run `python -m http.server` here and open `http://localhost:8000`. Any static host can serve the folder as it is.

| File | Job |
|---|---|
| `index.html`, `privacy.html` | The two pages |
| `assets/site.css`, `assets/site.js` | The look, and the animated demo |
| `assets/screens/` | Real screens of version 8.1.0 on sample pages |
| `assets/fonts/` | Inter and Instrument Serif, with their licenses |
