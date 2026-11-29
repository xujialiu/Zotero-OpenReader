# EPUB footnote markers and note text have separate switches

*The engineering decision is in [ADR 0027](../adr/0027-epub-footnote-markers-and-text.md).*

A reader may want to hear what a note says without hearing its number in
the middle of a sentence. Another reader may want to hear that a note
exists and carry on with the main text when the book reaches the note.
The two EPUB switches give each listener that choice. Both start off.

Footnotes and endnotes often look alike in an EPUB. A book may open either
one in a popup. Both switches include both kinds. The marker switch also
respects a Replacement that gives a marker an explicit spoken label.

Skipping the note text carries through to navigation. Starting inside a
skipped note moves to the next passage. If there is no passage after it,
the reading ends. A listener who wants to hear the note can turn the
switch off. Changing either setting offers to close the affected EPUB
players before applying the change. Cancel lets the reading continue
under its current settings.

Separate switches for footnotes and endnotes would make the reader choose
by where the publisher collected the notes. They would leave the spoken
marker tied to the note text. Guessing from superscripts or brackets
would also silence ordinary numbers and mathematics.
