# Coursera AI Study Assistant

Chrome extension that reads Coursera quiz questions, asks ChatGPT, Claude or Gemini in your own browser tab, and shows suggested answers for you to review. No API key needed.

It fills in the suggestions and then stops. It never ticks the honor pledge and never submits. AI answers can be wrong, so check each one, and follow your course's rules on AI help.

## Install

1. Download this repository (Code, then Download ZIP) and unzip it, or clone it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. Sign in to the AI you want to use: [ChatGPT](https://chatgpt.com/), [Claude](https://claude.ai/) or [Gemini](https://gemini.google.com/).
5. Reload any Coursera tab that was already open.

## Use

1. Click the extension icon and choose the AI. You can also choose a second one to ask if the first fails.
2. Open a quiz and click **Answer this quiz**.
3. Check the suggestions, then submit the quiz yourself.

**Go through all quizzes** opens your unfinished quizzes one at a time. After you review and submit one, click **Next quiz**.

The extension chooses the site, and its thinking mode where the site offers one. The exact model is the one your account uses for new chats there.

## What it does for each quiz

- Reads the full question, with code layout, tables, formulas and pictures.
- Opens a new AI tab in the background and leaves your own chats alone.
- Sends only if the complete questions and every readable picture are in the message box.
- Accepts only the answer that belongs to this quiz.
- Leaves a question blank, with a note, when the answer is missing or unclear.

If something fails, the AI tab stays open so you can see why.

## Privacy

Quiz questions and their pictures go to the AI site you choose, through your own account, and appear in your chat history there. Your settings stay in your browser. There is no other server.

## Files

| File | Job |
|---|---|
| `content.js` | Toolbar, quiz queue, filling in answers |
| `extract.js` | Reads questions and checks answers |
| `ai_bridge.js` | Works the ChatGPT, Claude and Gemini pages |
| `background.js` | Opens the AI tab and passes the task and answer |
| `settings.js`, `popup.*`, `options.*` | Your choice of AI |
| `tests/e2e.mjs` | Runs the real extension on stand-in pages |

Run the test with `node tests/e2e.mjs`. It needs Node 22 or later and Google Chrome.

## Credit

Based on [Coursera Quiz AI Solver](https://github.com/aburahatsabir/coursera-quiz-ai-solver) by Abu Rahat Sabir.
