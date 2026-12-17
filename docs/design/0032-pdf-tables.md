# Skip the parts of a PDF that Zotero recognizes as tables

*See the [engineering decision](../adr/0032-pdf-tables.md).*

Suppose a paper says “Table 2 shows the results.” The caption reads
“Table 2. Accuracy by model.” After ten rows of scores comes the note
“Higher scores are better.” With **Skip PDF tables (beta)** on, you hear
the sentence, the caption and the note. The column headings and scores
drop out of the reading without an announcement or an extra pause.

The switch starts off and applies to every PDF. Going forward or back by
sentence or paragraph passes over the table. Selecting a cell to start
reading or resuming inside the table takes you to the next readable
passage. If nothing follows, reading ends. To hear the table, turn the
switch off. Changing it during a reading offers to close the affected
PDF players first. Cancel keeps the current setting and reading.

## Where the table ends

Zotero can recognize the repeated headings and rows on a second page
while leaving “Table 2 continued” separate. You will hear that caption.
If the publisher places a caption or a note inside the area Zotero
recognizes as a table, you can miss it along with the rows. A table
that Zotero treats as ordinary prose still plays.

Guessing from a line that starts with “Table” could save a caption,
but could also read a row heading. Guessing from numbers and spacing
could silence a sentence reporting the results. The beta accepts
Zotero's boundaries, including those mistakes.
