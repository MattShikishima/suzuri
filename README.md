# Suzuri

Suzuri (硯, inkstone) is a Discord quiz bot in the style of Kotoba, but for
writing kanji by hand. Everyone in the channel gets the same 漢検-style 書き取り
question on a shared canvas (a Discord Activity), and the bot posts the scores.

## How a game works

1. `/kakitori` posts a 書く button. Options: `deck` (故事成語・諺), `points`
   needed to win (5) and `seconds` to write one kanji (30). Each extra kanji in
   the answer adds 10 seconds.
   If a quiz is already running, other settings end it, provided that you are in it or
   nobody still there has taken part. Otherwise they come next. Without any options,
   the button for the quiz that others have open comes back.
2. Players press 書く to join, and anyone presses Start. Before that, everyone in the
   canvas can choose another deck, goal or time. A mix, such as 1級 mix, asks from
   several decks in turn.
3. Everyone writes the 【reading】 in kanji. Retries are free, and each box says what
   was read in it. Once somebody is right, the others have 15 seconds left. Every
   right answer is worth 1 point. What you haven't submitted when the time runs out
   is submitted for you.
   Press Hint to faintly see the first third of each kanji's strokes, and again
   for two thirds. You still get the point, but the scores mention the hint.
4. The answer stays up for 20 seconds, or until everyone presses Next, next to
   what each player last submitted. If you play alone, it waits for you.
   Space and Enter press Submit or Next, whichever is showing.
   If your answer was refused but you were right, press 合ってるはず. You get the
   point once another player presses 認める, or at once if you play alone.
   Press a kanji of the answer to see it written stroke by stroke.
   If you were right but a stroke seems to be missing, a note says so and the answer
   shows that stroke in orange. It costs no point.
5. The first to reach the points wins, and the bot posts the scores. A game also
   ends when someone presses End quiz, after 3 questions nobody tried, or when
   everyone has been gone for 30 seconds.
6. The canvas then lists every question, starting with those you missed. Open one to
   see everyone's writing. "Play your misses again" asks everyone each of them once.

`/mydata` shows how many of your answers are saved, and lets you download or delete
them, or say that nothing is to be saved. Only you can see the reply.

You can write with a mouse, a pen or a finger. While a pen is around, touches don't
write, so your palm can rest on the screen. The other end of the pen erases whole
strokes. On a phone, one box is large, and you touch a small one to switch to it.

Grading is lenient: it ignores stroke order and direction, and accepts joined strokes
and 々 for a repeated kanji. The number of strokes only counts between two kanji that
the writing could be, such as 范 and 萢, or if a part seems to be missing. 旧字体 and
異体字 count as the same kanji, except in the 旧字体 deck, where writing that is closer to
the 新字体 is wrong. After a hint, copying only the strokes it showed is not enough.

## Files

- `client/`: the canvas page (Vite).
- `server/`: one program that serves the page, runs the games and is the bot.
  - `game.ts`: rules, timers and scores. `discord.ts`: bot and login.
  - `mixes.ts`: which decks make a mix together.
  - `web.ts`: page and connections.
  - `grade.ts`: which answers count. It asks a neural network (`reader.ts`, which
    sees the pictures from `raster.ts`) and compares shapes (`recognise.ts`).
  - `compact.ts`: shrinks writing before players see each other's.
  - `store.ts`: what is saved, encrypted by `seal.ts`. `backups.ts`: daily copies of it.
    `mydata.ts`: the `/mydata` command.
- `shared/protocol.ts`: messages between the two.
- `scripts/`: import questions and stroke data into `data/`, and put the quiz on a server.
- `infra/`: the settings of that server, and the scripts that run there.
- `test/`: run with `npm test`. `npm run test:e2e` also plays whole games in Chrome,
  which it looks for in `/usr/bin/google-chrome-stable` or `$CHROME`.

## Import questions

No questions are included. They come from Anki decks, or you can write a file in
`data/decks` yourself, laid out like `Deck` in `server/questions.ts`.

With Anki running and AnkiConnect installed (`get-model` downloads the network that
reads handwriting, 2 MB, and is only needed once):

    npm install
    npm run get-model
    npm run import-anki -- "特殊::漢字 Writing::Level 準1-1::B. 漢字逞筆::1 故事成語・諺"

You can name several decks at once. Each becomes a file in `data/decks`, and
`/kakitori` suggests it after the next `npm start`. To remove a deck, delete its
file.

A deck is shown under the last part of its Anki name. To choose another name, put
it first:

    npm run import-anki -- "四字熟語 1級=特殊::四字 Writing::7. Level 1"

Several Anki decks can go into one, with ` + ` between them:

    npm run import-anki -- "書き取り 9〜8級=特殊::漢字 Writing::Level 10-4::1. Level 9 + 特殊::漢字 Writing::Level 10-4::2. Level 8"

This only reads from Anki, and skips notes whose kanji have no stroke data. It
understands these notes:

| Deck | Question | Answers | Meaning |
| --- | --- | --- | --- |
| 故事成語・諺 | 問題, with the reading in 【】 | Kanji, 別答 | 意味 |
| 国字 | Sentence, with the reading in 【】 | Kanji, Alt | glos1 |
| 対類 | 問題, Hint (⇔ or ≒) and the readings in 語群 | Kanji | glos2, glos1 |
| 四字熟語 | FirstHalf or SecondHalf, with ChoicesHideBack or ChoicesHideFront | The other half, and the same half of Variants read the same way | Meaning, Variants, Source, KankenLevel, Synonyms |
| 旧字体 | Shinjitai | Kanji | Notes |
| 書き取り | SentenceFront, with the word underlined in kana, and Disambiguation | The kanji underlined in SentenceBack | Kanji, Kana, Meaning |

For 四字熟語, the half to write is picked at random each time. 旧字体 that differ from
the 新字体 by about one stroke are left out; the list is `TOO_SIMILAR` in
`scripts/parse-note.ts`.

For 書き取り, only the kanji are asked for, and the okurigana stay in the sentence.
Words with kana between their kanji, such as 繰り返す, are left out. If the sentence
repeats the answer, it shows 〇 there. Sentences of more than 100 characters lose their
start or end. Other spellings that are just as right, such as 夕陽 for 夕日, are listed
in `scripts/spellings.ts`.

The mixes in `server/mixes.ts` find their decks by name, and only appear if you have at
least two of them.

`data/decks` is in `.gitignore` because the meanings quote dictionaries. Players
only receive a question's answer and meaning once it is over, apart from the
strokes of a hint.

## Try it without Discord

    npm run dev

Open http://localhost:5174/?name=A and http://localhost:5174/?name=B in two
windows to play against yourself. The scores appear in the terminal. To choose a
deck, run `npm run dev -- 国字`.

## Run it in Discord

1. Create an app at https://discord.com/developers/applications.
2. **Installation**: select both User Install and Guild Install. For Guild
   Install, add the `bot` scope and the Send Messages permission.
3. **OAuth2**: add the redirect `https://127.0.0.1` and save. It is a placeholder.
4. `cp .env.example .env`, then fill in the Client ID and Client Secret (OAuth2
   page), the token (Bot page) and a key of your own for what is saved.
5. Start the quiz:

       npm start

6. In a second terminal, open a tunnel to it:

       cloudflared tunnel --url http://localhost:5173

7. **Activities > URL Mappings**: map the prefix `/` to the tunnel's hostname,
   without `https://`.
8. **Activities > Settings**: turn on Enable Activities, and check your
   platforms under Supported Platforms.
9. Open the install link from the **Installation** page to add the app to your
   server, then run `/kakitori` there.

The tunnel gets a new hostname each time it starts, so repeat step 7 after
restarting it. After changing code or questions, restart `npm start`; the tunnel
can keep running. Ctrl+C ends the running quizzes and posts their scores first, and
open canvases connect again by themselves.

Without the bot in the server, scores are posted as a reply to the last
`/kakitori` or 書く press, which Discord only allows for 15 minutes. `/kakitori` says
so in a private note.

Discord requires a privacy policy. `client/public/privacy.html` is one for a quiz among
friends, on a server in Germany. Check that it is true for yours. Then enter its
address, `https://quiz.example.org/privacy.html`, as the Privacy Policy URL on the **General
Information** page. `/mydata` links to it.

The environment variables `HOST` and `PORT` change where the quiz listens. `/healthz`
shows its version, how many quizzes are running and whether the bot is connected.

Until Discord verifies the app, the canvas only opens in DMs and servers with
fewer than 25 members, for you, your developer team and your app testers.

## Run it on a server

This needs a new server with Debian 13 (x86-64, 2 GB of memory) where your SSH key
works for root, and a hostname whose DNS records point to it.

1. In this folder, set up the server. This installs Node and
   [Caddy](https://caddyserver.com) for HTTPS, a firewall and automatic updates. It
   also turns off SSH with a password or as root, so from now on you log in as `admin`:

       git archive HEAD infra | ssh root@quiz.example.org 'tar x && infra/setup.sh quiz.example.org'

   If it stops with an error, for example because the new server is still busy with
   updates of its own, run it again.

2. Add the server to `~/.ssh/config`. `ssh suzuri doas true` should print nothing:

       Host suzuri
           HostName quiz.example.org
           User admin

3. Stop the quiz on your PC, because an app can only run in one place. Then send its
   credentials:

       npm run set-credentials -- .env

4. Test and build the last commit, and start it there with your questions:

       npm run deploy

5. **Activities > URL Mappings**: map the prefix `/` to the server's hostname.

Later on:

- **New code or questions:** `npm run deploy` again. It waits up to 10 minutes for a
  running quiz to end; `npm run deploy -- --now` ends it and posts the scores. Open
  canvases then lose the list of questions of their last quiz. If the new release
  doesn't work, the one before comes back.
- **Go back:** `ssh suzuri /srv/suzuri/current/infra/switch.sh` lists the last 5
  releases. Add the name of one to start it.
- **Logs:** `ssh suzuri doas journalctl -u suzuri`, with `-f` to follow them. `-u caddy`
  shows problems with HTTPS.
- **Updates** install themselves. If one needs a restart, it happens at 5:00 server
  time, unless someone is playing.
- **After changing `infra/`:** commit, set up the server again and deploy:

      git archive HEAD infra | ssh suzuri 'tar x && doas infra/setup.sh quiz.example.org'

### What is saved

`/var/lib/suzuri/suzuri.db` has how everyone who plays did on each question, what was last
chosen in each channel of a server, and what each player lets it save. It is an SQLite file.
Everything that would say who somebody is, and handwriting, is encrypted with the `STORE_KEY`
from `.env`.

Every day the quiz puts a copy into `/var/lib/suzuri/backups`, and it keeps the last 30.
What a player deletes is deleted from all of them. To have the newest one on your PC as
well, run `npm run get-backup`, or let `crontab -e` do it every hour while the PC is on:

    17 * * * * cd ~/suzuri && npm run -s get-backup

It goes to `data/backup.db`, unless it is damaged or the server has started a new file. It
complains if the server has made no backup for two days.

To go back to one of the copies on the server, choose it from
`ssh suzuri doas ls /var/lib/suzuri/backups` and put it next to the file in use:

    ssh suzuri doas install -o suzuri -g suzuri -m 600 /var/lib/suzuri/backups/2027-01-01.db /var/lib/suzuri/restored

If the server is lost, set up a new one, send the credentials with the same `STORE_KEY`,
deploy, and send it the copy from your PC instead:

    ssh suzuri doas install -o suzuri -g suzuri -m 600 /dev/stdin /var/lib/suzuri/restored < data/backup.db

Once that has worked, swap them:

    ssh suzuri 'doas systemctl stop suzuri && doas sh -c "cd /var/lib/suzuri && mv restored suzuri.db && rm -f suzuri.db-*" && doas systemctl start suzuri'

The copy on your PC doesn't know what players have deleted or chosen in `/mydata` since it
was fetched, so ask them to do that again.

### Test with a second app

To try changes on your PC while others play on the server, create a second app with
steps 1 to 4 of [Run it in Discord](#run-it-in-discord), but put its credentials in
`.env.dev`, with the same `STORE_KEY`. Then continue there with `npm run start:dev` instead
of `npm start`.

You can also try out the server itself with the second app before you move the first
one: use `.env.dev` in step 3, and change the URL mapping of the second app.

## License

[MIT](LICENSE), except for the files in `data`, which keep the licenses of their
sources:

- `kanji.json` is a simplified copy of [KanjiVG](http://kanjivg.tagaini.net),
  © Ulrich Apel, under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
  The kanji that KanjiVG lacks were put together from its strokes, moved and scaled to
  follow the layouts of [GlyphWiki](https://glyphwiki.org). A few parts are drawings from
  GlyphWiki or our own. `rare-kanji.txt` says how. Neither project has checked them.
  That file is under the same license, and so is `classes.json`, which is made from these
  strokes and from DaKanji (MIT, © 2021 CaptainDario, see below).
- `variants.json` is an edited extract of
  [KANJIDIC2](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project), the property
  of the [Electronic Dictionary Research and Development Group](https://www.edrdg.org),
  under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

Neither the network nor the recordings for the benchmark are part of this project.
`npm run get-model` downloads the network:

- Character recognition powered by machine learning from CaptainDario (DaAppLab):
  [DaKanji v2.0](https://github.com/dariyooo/DaKanji-Single-Kanji-Recognition), MIT,
  trained on the [ETL Character Database](http://etlcdb.db.aist.go.jp) and KanjiVG.
  ETL's terms may only allow non-commercial use, so ask before charging money.

## Handwriting recognition

An answer counts if the network finds it about as likely as its best guess, and if
no other likely kanji has a shape that is much closer to the writing, or a number of
strokes that fits it much better.

The network knows the 6,355 kanji of JIS X 0208. `data/classes.json` adds the others in
`data/kanji.json`, and 々: `npm run build-classes` works out from their strokes what the
network would have learnt for them. Run it after changing `kanji.json`.

A stroke seems to be missing if no line can be read as it, not even as part of joined
strokes, and hardly any ink is near it. With real writing this finds about 85% of single
missing strokes, and is wrong about fewer than 1% of complete kanji. Some strokes may be
left out, such as one dot of the 辶 in 遜: see `SHORTER` in `scripts/build-kanji.ts`.

`npm run benchmark` measures all this with real handwriting, from the
[Tegaki project](https://github.com/tegaki/tegaki) and from you, also with strokes
joined, added or left out. Run it before and after changing the grading. To add your
own writing, run `npm run samples` and copy the kanji it shows. They are saved in
`data/samples`, which git ignores.

Answers that got the point through 合ってるはず are test cases too, and the benchmark
counts how many of them are accepted now. `npm run dev` always saves them. In Discord, only
those of players who choose so in `/mydata` are saved, and the benchmark finds them in
`data/backup.db`, without whose they are.

## Stroke data

`data/kanji.json` was built from KanjiVG's source at commit
[9b39713](https://github.com/KanjiVG/kanjivg/tree/9b39713b8901dbd8ac7fc69d27935168e3e44553).
To rebuild it from the newest source:

    git clone --depth 1 https://github.com/KanjiVG/kanjivg
    npm run build-kanji -- kanjivg/kanji

This also adds the kanji in `data/rare-kanji.txt`, which KanjiVG lacks. Each line names
the parts of a kanji, the strokes of other kanji to use for them, and where they go. If
an import skips questions with no stroke data, add lines for those kanji. Then run
`build-kanji`, `build-variants` and `build-classes`, in that order, and import the deck
again. The quiz draws its answers from these strokes, so check there that they look right.

## Variants

`data/variants.json` lists the kanji that are accepted for each other, such as 国
and 國. To correct it, edit `DIFFERENT` and `EXTRA` in `scripts/build-variants.ts`,
unpack [kanjidic2.xml.gz](http://www.edrdg.org/kanjidic/kanjidic2.xml.gz) and run:

    npm run build-variants -- path/to/kanjidic2.xml
