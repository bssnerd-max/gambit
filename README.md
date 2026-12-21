# Gambit

Chess in the browser. Play a friend online, play the built-in computer at three levels, or pass and play on one device. Nobody needs to sign in.

## Playing a friend online

1. Type your name, pick a colour and press **Create game**.
2. Send your friend the 6-letter code or the invite link.
3. The game starts as soon as they open it.

Games connect browser to browser using PeerJS's free public matchmaking server. Whoever creates a game hosts it: their browser keeps the game and checks every move, so keep that page open while you play. If either player drops out or reloads, the game picks up again when you're both back. Others who open the link can watch.

Your recent games are listed under **Your games**, saved in your browser.

## Files

Plain HTML and JavaScript, no build step: `index.html`, `app.js` (board, modes and online play) and `engine.js` (rules and the computer player).
