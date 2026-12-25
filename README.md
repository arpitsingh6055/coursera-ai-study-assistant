# Coursera AI Study Assistant

Chrome extension that reads a Coursera quiz or assignment, asks ChatGPT, Claude or Gemini in your own browser tab, and shows suggestions for you to review. No API key needed.

Coursera's honor code box warns that submitting work made with AI may lead to course failure or a closed account. Use the suggestions to study and check yourself.

It fills in the suggestions and then stops. It never ticks the honor pledge, never uploads a file and never submits. AI answers can be wrong, so check each one, and follow your course's rules on AI help.

## Install

1. Download this repository (Code, then Download ZIP) and unzip it, or clone it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. Sign in to the AI you want to use: [ChatGPT](https://chatgpt.com/), [Claude](https://claude.ai/) or [Gemini](https://gemini.google.com/).
5. Reload any Coursera tab that was already open.

When the files in the folder are updated, the extension reloads itself the next time you open or refresh a Coursera page. Keep Developer mode on for this.

## Use

A panel appears on Coursera course pages.

**What is left:** on your Grades page the panel lists unfinished graded work by due date, in your own time zone. Click an item to open it. On lessons it stays small and shows the next due date.

**Quiz:** choose the AI and click **Suggest answers**. Yellow boxes in the panel are filled in, dashed ones need you. Click a number to go to that question. Check everything, then submit the quiz yourself.

**All graded work:** on a course page, open **Draft with AI** in the panel and click **Go through graded work**. It opens each unfinished quiz, assignment and classmate review from your Grades page, one at a time. For an assignment it also writes the draft into the empty boxes. You finish and submit each one yourself.

**Classmate reviews:** the panel lists the criteria and comments you still have to fill in and jumps to each one. You read the work, choose the scores and write the comments. Your classmate's work is not sent to an AI.

**Assignment:** open the instructions tab first, then the tab where you hand in your work. Add your own notes and click **Write a draft**.

- Text parts are filled in. Anything you already wrote is left alone. Coursera may show a notice that the text was pasted.
- A part that wants a text-type file (txt, md, csv, code and similar) gets a draft you can download, check and upload.
- A part that wants a PDF, Word file or similar gets a plain text draft to finish in an editor.
- Photos, screenshots, recordings and links are left to you.
- The AI marks what only you can know as `[YOUR ...]`.

Click the extension icon to choose a second AI to ask if the first fails, or longer thinking where the site offers it. The exact model is the one your account uses for new chats.

## Pictures

Every picture in a question or option is attached and named, so the AI knows where it belongs. More than ten pictures are split over several messages. If a picture cannot be read, the question gets a warning.

## Audio and video

If a recording has captions, its words are sent as text to any AI. An audio file without captions (mp3, wav or m4a, up to 5 MB) is attached only when you choose Gemini. A video without captions gets a warning.

## How it stays reliable

- Opens a new AI tab in the background and leaves your own chats alone.
- Sends only if the complete text and every readable picture are in the message box.
- Accepts only the answer that belongs to this quiz.
- Leaves a question blank, with a note, when the answer is missing or unclear.

If something fails, the AI tab stays open so you can see why.

## Privacy

Questions, assignment text, your notes and pictures go to the AI site you choose, through your own account, and appear in your chat history there. Your settings stay in your browser. There is no other server.

## Files

| File | Job |
|---|---|
| `content.js` | Quiz and assignment steps, quiz list, filling in |
| `extract.js` | Finds and reads questions, checks answers |
| `panel.js`, `ui.css`, `page.css` | The panel and its look |
| `today.js` | Reads the Grades page for what is left and when it is due |
| `ai_bridge.js` | Works the ChatGPT, Claude and Gemini pages |
| `background.js` | Opens the AI tab and passes the task and answer |
| `settings.js`, `popup.*`, `options.*` | Your choice of AI |
| `tests/e2e.mjs` | Runs the real extension on stand-in pages |

Run the test with `node tests/e2e.mjs`. It needs Node 22 or later and Google Chrome.
