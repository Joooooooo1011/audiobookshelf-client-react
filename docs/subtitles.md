# Subtitles

`public/subtitles/subtitles.js` follows the built-in player and shows the line that is being read. It has no dependencies and is loaded once for signed-in users by `src/components/player/SubtitlePlayer.tsx`.

| Where | What it shows |
| --- | --- |
| Small player | The current line, on a strip above the player |
| Full player | All lines beside the cover. Click a line to jump there |
| Separate window (Alt + P) | The current line or all lines, with player controls. F for full screen |

After you scroll, the list goes back to the current line once it has been still for 2 seconds. While the book is paused, it stays where you left it.

## Subtitle files

No subtitle files are included. Put one file for each book in `public/subtitles`, named after the ID in the address of the book's page: `<library item id>.subs`. Restart the server afterwards. Only signed-in users can open these files.

A file is JSON in UTF-8:

```json
{
  "version": 1,
  "duration": 30.0,
  "zh": ["", "第一句的翻譯"],
  "cues": [
    [0.0, 2.4, "The first line", 1],
    [2.6, 5.1, "A line without a translation", 0]
  ]
}
```

- `cues`: start and end in seconds, the text, and the number of its translation in `zh`. Sorted by start time.
- `zh`: the translations, counted from 0. Use an empty text for lines without one. Lines next to each other can share one translation.
- `duration` (optional): length of the audiobook in seconds. If it differs from the real length by 5 seconds or more, no subtitles are shown.

## Known problem

The chapter row in the separate window often shows "Unavailable", or the wrong chapter number. The book row below it is right.
