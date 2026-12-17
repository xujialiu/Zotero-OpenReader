# Skip tables in an EPUB, including tables used for layout

*See the [engineering decision](../adr/0033-epub-tables.md).*

With **Skip EPUB tables (beta)** on, you hear “Counts by city” and
then “Only complete responses were counted.” The column headings,
city names and counts in between drop out, along with any note in
a cell. A separate footnote still follows your footnote settings.

The switch starts off and applies to all EPUBs independently of the
[PDF switch](0032-pdf-tables.md). Moving by sentence or paragraph
passes over the table in either direction. Starting or resuming in a
cell takes you to the next readable passage. If there is none, reading
ends. To hear the cells, turn the switch off. Changing it offers to
close the affected EPUB players first.

Some publishers put ordinary passages side by side in a table. Those
passages can disappear from the reading too. Skipping only tables with
marked headings would spare some of those passages but leave every row
of a data table whose publisher left the headings unmarked. The beta
uses the tables Zotero recognizes. Text arranged in columns only by
styling can still play.
