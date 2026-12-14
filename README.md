# Arabic AAC board, browser demo

This is the browser version of an app I am building. It is a board of Egyptian Arabic phrases for someone who cannot speak. They pick a phrase with a mouse, hand, head or eye, and the app says it out loud.

Nothing to install. Open the page and use it.

The ten phrases on the first screen have real recorded Egyptian audio. The categories and the keyboard use whatever Arabic voice your browser or system has, and if there is none the app shows the text and tells you instead of speaking in another language.

Eye control is experimental. A laptop camera is not an eye tracker and it is affected by light, glasses and head movement. Mouse, hand and head are steadier.

If you want to run it locally, serve the folder rather than opening index.html directly, because the camera and the JavaScript modules need a proper context:

    python -m http.server 8000 --bind 127.0.0.1

This is the demo, not the full app. The full source is in a private repo.
